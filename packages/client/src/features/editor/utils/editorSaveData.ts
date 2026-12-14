import type { PostForEdit } from '~/lib/api/posts';
import { editorConflictSnapshot, type VersionedEditorCopy } from './saveConflict';

export const versionedPostCopy = (post: PostForEdit): VersionedEditorCopy => ({
    url: post.url,
    updatedDate: post.updatedDate,
    publishedDate: post.publishedDate,
    image: post.image,
    snapshot: editorConflictSnapshot({
        title: post.title,
        subtitle: post.subtitle,
        url: post.url,
        content: post.contentHtml,
        metaDescription: post.description,
        hide: post.isHide,
        advertise: post.isAdvertise,
        allowComments: !post.blockComment,
        coverLayout: post.coverLayout,
        coverImagePosition: post.coverImagePosition,
        coverImageRatio: post.coverImageRatio,
        reservedDate: post.reservedDate,
        coverImage: post.image,
        tags: post.tags,
        seriesUrl: post.series?.url ?? ''
    })
});

export const cloneFormData = (source: FormData) => {
    const copy = new FormData();
    source.forEach((value, key) => {
        copy.append(key, value);
    });
    return copy;
};
