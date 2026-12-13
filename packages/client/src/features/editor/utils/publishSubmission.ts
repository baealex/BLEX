import { toReservedDateValue } from './scheduleDate.ts';
import { EditorRequestError, readEditorRequestError } from './requestError.ts';
import {
    clearUnknownSaveAttempts,
    isConflictError,
    sendEditorSave,
    type EditorConflictSnapshot,
    type EditorSaveHistory
} from './saveConflict.ts';

export interface PublishFields {
    title: string;
    subtitle: string;
    url: string;
    content: string;
    metaDescription: string;
    hide: boolean;
    advertise: boolean;
    allowComments: boolean;
    tags: string[];
    seriesId?: string;
    coverLayout: string;
    coverImagePosition: string;
    coverImageRatio: string;
    imageDeleted?: boolean;
    imageFile?: File | null;
    coverImageUrl?: string;
    reservedDate?: string;
    expectedUpdatedDate?: string;
    forceDraftRevision?: boolean;
}

type PublishResponse =
    | { status: 'DONE'; body: { url: string; updatedDate?: string; image?: string | null } }
    | { status: 'ERROR'; errorCode?: string; errorMessage?: string };

interface PublishSubmission {
    readForm: () => FormData;
    fields: PublishFields;
    settleDraft: () => Promise<string | undefined>;
    send: (payload: FormData) => Promise<{ data: PublishResponse }>;
    fallbackError: string;
    onPublished: (postUrl: string, updatedDate?: string, image?: string | null) => void;
    onRejected: (message: string) => void;
    onAborted?: () => void;
    getExpectedUpdatedDate?: () => string | undefined;
    canContinue?: (fields: PublishFields) => boolean;
    onConflict?: (input: {
        error: unknown;
        fields: PublishFields;
        draftUrl?: string;
        payload: FormData;
    }) => Promise<boolean>;
    onConflictFailure?: (message: string) => void;
    readError?: (error: unknown, fallback: string) => string;
    saveHistory?: EditorSaveHistory;
    getConflictSnapshot?: (fields: PublishFields, draftUrl?: string) => EditorConflictSnapshot;
}

export const buildPublishPayload = (
    source: FormData,
    fields: PublishFields,
    draftUrl?: string,
    expectedUpdatedDate?: string
) => {
    const payload = source;
    payload.set('title', fields.title);
    payload.set('subtitle', fields.subtitle);
    payload.set('url', fields.url);
    payload.set('contentHtml', fields.content);
    payload.set('metaDescription', fields.metaDescription);
    payload.set('hide', String(fields.hide));
    payload.set('advertise', String(fields.advertise));
    payload.set('blockComment', String(!fields.allowComments));
    payload.set('tag', fields.tags.join(','));
    if (fields.seriesId === undefined) {
        payload.delete('series');
    } else {
        payload.set('series', fields.seriesId);
    }
    payload.set('coverLayout', fields.coverLayout);
    payload.set('coverImagePosition', fields.coverImagePosition);
    payload.set('coverImageRatio', fields.coverImageRatio);

    if (fields.reservedDate) {
        payload.set('reservedDate', toReservedDateValue(fields.reservedDate));
    } else {
        payload.delete('reservedDate');
    }

    if (fields.imageDeleted) {
        payload.delete('image');
        payload.delete('coverImageUrl');
        payload.set('imageDelete', 'true');
    } else {
        payload.delete('imageDelete');
        if (fields.imageFile) payload.set('image', fields.imageFile);
        else if (fields.coverImageUrl) {
            payload.delete('image');
            payload.set('coverImageUrl', fields.coverImageUrl);
        }
    }

    if (draftUrl) {
        payload.set('draftUrl', draftUrl);
        const expected = expectedUpdatedDate ?? fields.expectedUpdatedDate;
        if (expected) payload.set('expectedUpdatedDate', expected);
        else payload.delete('expectedUpdatedDate');
        if (fields.forceDraftRevision) payload.set('forceDraftRevision', 'true');
        else payload.delete('forceDraftRevision');
    } else {
        payload.delete('draftUrl');
        payload.delete('expectedUpdatedDate');
        payload.delete('forceDraftRevision');
    }

    return payload;
};

export const submitPublish = async ({
    readForm,
    fields,
    settleDraft,
    send,
    fallbackError,
    onPublished,
    onRejected,
    onAborted,
    getExpectedUpdatedDate,
    canContinue,
    onConflict,
    onConflictFailure,
    saveHistory,
    getConflictSnapshot,
    readError = (error, fallback) => readEditorRequestError(error).message || fallback
}: PublishSubmission) => {
    let response: PublishResponse;
    let draftUrl: string | undefined;
    let payload: FormData | undefined;
    try {
        draftUrl = await settleDraft();
        if (canContinue && !canContinue(fields)) {
            onAborted?.();
            return;
        }
        const publishPayload = buildPublishPayload(readForm(), fields, draftUrl, getExpectedUpdatedDate?.());
        payload = publishPayload;
        if (fields.forceDraftRevision) clearUnknownSaveAttempts(saveHistory);
        const attempted = getConflictSnapshot?.(fields, draftUrl);
        ({ data: response } = await sendEditorSave(saveHistory, attempted, async () => {
            const result = await send(publishPayload);
            if (result.data.status === 'ERROR') throw new EditorRequestError(result.data);
            return result;
        }));
    } catch (error) {
        if (isConflictError(error) && onConflict && payload) {
            try {
                if (await onConflict({ error, fields, draftUrl, payload })) {
                    onAborted?.();
                    return;
                }
            } catch (conflictError) {
                onConflictFailure?.(readError(conflictError, fallbackError));
                onAborted?.();
                return;
            }
        }
        onRejected(readError(error, fallbackError));
        return;
    }

    if (response.status === 'DONE') {
        onPublished(response.body.url, response.body.updatedDate, response.body.image);
        return;
    }
    onRejected(readError(new EditorRequestError(response), fallbackError));
};
