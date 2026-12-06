import { toReservedDateValue } from './scheduleDate.ts';
import { EditorRequestError, readEditorRequestError } from './requestError.ts';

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
}

type PublishResponse = { status: 'DONE'; body: { url: string } } | { status: 'ERROR'; errorMessage?: string };

interface PublishSubmission {
    readForm: () => FormData;
    fields: PublishFields;
    settleDraft: () => Promise<string | undefined>;
    send: (payload: FormData) => Promise<{ data: PublishResponse }>;
    fallbackError: string;
    onPublished: (postUrl: string) => void;
    onRejected: (message: string) => void;
    readError?: (error: unknown, fallback: string) => string;
}

export const buildPublishPayload = (source: FormData, fields: PublishFields, draftUrl?: string) => {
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
    } else {
        payload.delete('draftUrl');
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
    readError = (error, fallback) => readEditorRequestError(error).message || fallback
}: PublishSubmission) => {
    let response: PublishResponse;
    try {
        const draftUrl = await settleDraft();
        ({ data: response } = await send(buildPublishPayload(readForm(), fields, draftUrl)));
    } catch (error) {
        onRejected(readError(error, fallbackError));
        return;
    }

    if (response.status === 'DONE') {
        onPublished(response.body.url);
        return;
    }
    onRejected(readError(new EditorRequestError(response), fallbackError));
};
