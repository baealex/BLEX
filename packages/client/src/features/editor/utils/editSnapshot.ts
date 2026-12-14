import type { Series } from '../types';
import type { PostEditRecoverySnapshot } from './postEditRecovery';
import { type PostFields, pickPostFields } from './postFields';
import { type EditorConflictSnapshot, editorConflictSnapshot } from './saveConflict';

export interface EditSnapshot extends PostFields {
    tags: string[];
    seriesUrl: string;
    imagePreview: string | null;
    imageDeleted: boolean;
    imageFilePending: boolean;
}

export interface SavedPost {
    updatedDate: string;
    isDraft: boolean;
    series: Series;
    snapshot: EditSnapshot;
    synced: EditorConflictSnapshot;
}

export const toConflictSnapshot = (snapshot: EditSnapshot): EditorConflictSnapshot =>
    editorConflictSnapshot({
        ...snapshot,
        coverImage: snapshot.imagePreview,
        pendingCover: snapshot.imageFilePending ? 'pending' : ''
    });

export const fromConflictSnapshot = (snapshot: EditorConflictSnapshot, image: string | null): EditSnapshot => ({
    ...pickPostFields(snapshot),
    tags: snapshot.tags,
    seriesUrl: snapshot.seriesUrl,
    imagePreview: image,
    imageDeleted: false,
    imageFilePending: false
});

export const toRecoverySnapshot = (snapshot: EditSnapshot): PostEditRecoverySnapshot => {
    const { url, ...fields } = pickPostFields(snapshot);
    const { tags, seriesUrl, imagePreview, imageDeleted, imageFilePending } = snapshot;
    return {
        ...fields,
        tags,
        seriesUrl,
        imageDeleted,
        coverFilePending: imageFilePending ? true : undefined,
        coverImageUrl:
            !imageDeleted && !imageFilePending && imagePreview?.startsWith('/resources/media/')
                ? imagePreview
                : undefined
    };
};
