import type { PostFields } from './postFields.ts';

export interface AutoSaveData extends PostFields {
    tags: string[];
    seriesUrl?: string;
    imageFile?: File | null;
    imageDeleted?: boolean;
    coverImageUrl?: string;
}

export const buildDraftPayload = (
    data: AutoSaveData,
    useFormData: boolean,
    untitledLabel: string,
    expectedUpdatedDate?: string,
    forceDraftRevision = false
) => {
    if (useFormData) {
        const formData = new FormData();
        formData.append('title', data.title || untitledLabel);
        formData.append('content', data.content);
        formData.append('tags', data.tags.join(','));
        if (data.subtitle) formData.append('subtitle', data.subtitle);
        if (data.metaDescription) formData.append('description', data.metaDescription);
        if (data.seriesUrl !== undefined) formData.append('seriesUrl', data.seriesUrl);
        if (data.url) formData.append('customUrl', data.url);
        if (data.coverLayout) formData.append('coverLayout', data.coverLayout);
        if (data.coverImagePosition) formData.append('coverImagePosition', data.coverImagePosition);
        if (data.coverImageRatio) formData.append('coverImageRatio', data.coverImageRatio);
        formData.append('isHide', String(data.hide));
        formData.append('isAdvertise', String(data.advertise));
        formData.append('blockComment', String(!data.allowComments));
        formData.append('reservedDate', data.reservedDate);
        if (data.imageFile) formData.append('image', data.imageFile);
        if (data.imageDeleted) formData.append('imageDelete', 'true');
        if (data.coverImageUrl) formData.append('coverImageUrl', data.coverImageUrl);
        if (expectedUpdatedDate) formData.append('expectedUpdatedDate', expectedUpdatedDate);
        if (forceDraftRevision) formData.append('forceDraftRevision', 'true');
        return formData;
    }

    return {
        title: data.title || untitledLabel,
        content: data.content,
        tags: data.tags.join(','),
        subtitle: data.subtitle,
        description: data.metaDescription,
        seriesUrl: data.seriesUrl,
        customUrl: data.url || undefined,
        coverLayout: data.coverLayout,
        coverImagePosition: data.coverImagePosition,
        coverImageRatio: data.coverImageRatio,
        isHide: data.hide,
        isAdvertise: data.advertise,
        blockComment: !data.allowComments,
        reservedDate: data.reservedDate,
        coverImageUrl: data.coverImageUrl,
        ...(expectedUpdatedDate ? { expectedUpdatedDate } : {}),
        ...(forceDraftRevision ? { forceDraftRevision: true } : {})
    };
};
