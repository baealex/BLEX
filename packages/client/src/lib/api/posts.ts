import type { AuthorVisitStats, VisitPeriod, VisitStats } from '@blex/contracts/visits';
import { http, type Response } from '../http.module';

export interface Post {
    url: string;
    title: string;
    image: string | null;
    description: string;
    createdDate: string;
    updatedDate: string;
    totalLiked: number;
    author: string;
    authorImage: string;
    readTime: number;
    hide: boolean;
    isHide: boolean;
    tag: string;
    series: string | null;
    countLikes: number;
    countComments: number;
    countViews: number;
}

interface PostsResponseBody {
    posts: Post[];
    username: string;
    lastPage: number;
    totalCount: number;
}

export type PostsResponse = Response<PostsResponseBody>;

export interface PostsFilters {
    search?: string;
    tag?: string;
    series?: string;
    hide?: string;
    visibility?: string;
    sort?: string;
    order?: string;
    page?: string | number;
}

export const getPosts = async (filters: PostsFilters = {}, options: { signal?: AbortSignal } = {}) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
            params.append(key, value.toString());
        }
    });

    const queryString = params.toString();
    return http.get<PostsResponse>(`v1/setting/posts${queryString ? `?${queryString}` : ''}`, {
        signal: options.signal
    });
};

export const getReservedPosts = async (filters: PostsFilters = {}) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
            params.append(key, value.toString());
        }
    });

    const queryString = params.toString();
    return http.get<PostsResponse>(`v1/setting/reserved-posts${queryString ? `?${queryString}` : ''}`);
};

export interface PostShareLink {
    id: number;
    label: string;
    url: string;
    isPaused: boolean;
    recentClicks: number;
    totalClicks: number;
    visits: VisitStats;
}

interface PostShareLinksResponse {
    links: PostShareLink[];
    canCreate: boolean;
}

const postShareLinksPath = (username: string, postUrl: string) =>
    `v1/users/@${encodeURIComponent(username)}/posts/${encodeURIComponent(postUrl)}/share-links`;

export const getPostShareLinks = (username: string, postUrl: string, signal?: AbortSignal) =>
    http.get<Response<PostShareLinksResponse>>(postShareLinksPath(username, postUrl), { signal });

export const createPostShareLink = (username: string, postUrl: string, label: string) =>
    http.post<Response<{ id: number }>>(postShareLinksPath(username, postUrl), { label });

export const updatePostShareLink = (
    username: string,
    postUrl: string,
    linkId: number,
    changes: { label: string } | { isPaused: boolean }
) => http.patch<Response<Record<string, never>>>(`${postShareLinksPath(username, postUrl)}/${linkId}`, changes);

export const getPostViews = (username: string, postUrl: string, signal?: AbortSignal) =>
    http.get<Response<{ visits: VisitStats }>>(
        `v1/users/@${encodeURIComponent(username)}/posts/${encodeURIComponent(postUrl)}/views`,
        { signal }
    );

export const getAuthorViews = (period: VisitPeriod, signal?: AbortSignal) =>
    http.get<Response<{ username: string; visits: AuthorVisitStats }>>(`v1/setting/views?period=${period}`, { signal });

export const togglePostVisibility = async (username: string, postUrl: string) => {
    return http.put<Response<{ isHide: boolean }>>(`v1/users/@${username}/posts/${postUrl}?hide=hide`);
};

export const deletePost = async (username: string, postUrl: string) => {
    return http.delete<Response<{ trashed: boolean; deletedDate: string }>>(`v1/users/@${username}/posts/${postUrl}`);
};

export const updatePostTags = async (username: string, postUrl: string, tags: string) => {
    const formData = new URLSearchParams();
    formData.append('tag', tags);

    return http.put<Response<{ tag: string }>>(`v1/users/@${username}/posts/${postUrl}?tag=tag`, formData, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
};

export const updatePostSeries = async (username: string, postUrl: string, series: string) => {
    const formData = new URLSearchParams();
    formData.append('series', series);

    return http.put<Response<{ series: string }>>(`v1/users/@${username}/posts/${postUrl}?series=series`, formData, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
};

export interface RelatedPost {
    title: string;
    url: string;
    authorUsername: string;
    authorName: string;
    authorImage?: string;
    metaDescription: string;
    image?: string;
    publishedDate: string;
    publishedDateIso?: string;
    publishedAt?: string;
    readTime: number;
}

export const getRelatedPosts = async (username: string, postUrl: string) => {
    return http.get<Response<{ posts: RelatedPost[] }>>(`v1/users/@${username}/posts/${postUrl}/related`);
};

export interface DraftDetail {
    url: string;
    title: string;
    subtitle: string;
    contentHtml: string;
    textMd: string;
    rawContent: string;
    tags: string;
    description: string;
    image: string | null;
    coverLayout: 'default' | 'split' | 'overlay' | 'none';
    coverImagePosition: 'left' | 'right';
    coverImageRatio: 'auto' | '16:9' | '4:3' | '1:1' | '3:4';
    isHide: boolean;
    isAdvertise: boolean;
    blockComment: boolean;
    reservedDate: string;
    series: {
        url: string;
        name: string;
    } | null;
    createdDate: string;
}

export interface DraftSummary {
    url: string;
    title: string;
    createdDate: string;
    updatedDate: string;
}

export const createDraft = async (
    data:
        | {
              title: string;
              content: string;
              tags: string;
              subtitle?: string;
              description?: string;
              seriesUrl?: string;
              coverLayout?: string;
              coverImagePosition?: string;
              coverImageRatio?: string;
              isHide?: boolean;
              isAdvertise?: boolean;
              blockComment?: boolean;
              reservedDate?: string;
          }
        | FormData
) => {
    if (data instanceof FormData) {
        return http.post<Response<{ url: string }>>('v1/drafts', data, {
            headers: { 'Content-Type': 'multipart/form-data' }
        });
    }
    return http.post<Response<{ url: string }>>('v1/drafts', data, { headers: { 'Content-Type': 'application/json' } });
};

export const updateDraft = async (
    url: string,
    data:
        | {
              title?: string;
              content?: string;
              tags?: string;
              subtitle?: string;
              description?: string;
              seriesUrl?: string;
              coverLayout?: string;
              coverImagePosition?: string;
              coverImageRatio?: string;
              isHide?: boolean;
              isAdvertise?: boolean;
              blockComment?: boolean;
              reservedDate?: string;
          }
        | FormData
) => {
    if (data instanceof FormData) {
        return http.put<Response<{ url: string }>>(`v1/drafts/${url}`, data, {
            headers: { 'Content-Type': 'multipart/form-data' }
        });
    }
    return http.put<Response<{ url: string }>>(`v1/drafts/${url}`, data, {
        headers: { 'Content-Type': 'application/json' }
    });
};

export const getDraft = async (url: string) => {
    return http.get<Response<DraftDetail>>(`v1/drafts/${url}`);
};

export const getDrafts = async () => {
    return http.get<Response<{ drafts: DraftSummary[] }>>('v1/drafts');
};

export const deleteDraft = async (url: string) => {
    return http.delete<Response<{ trashed: boolean; deletedDate: string }>>(`v1/drafts/${url}`);
};

export type TrashedPostSourceStatus = 'draft' | 'scheduled' | 'published';

export interface TrashedPost {
    url: string;
    title: string;
    image: string | null;
    sourceStatus: TrashedPostSourceStatus;
    publishedDate: string | null;
    updatedDate: string;
    deletedDate: string;
    scheduleElapsed: boolean;
    isHide: boolean;
}

interface TrashedPostsBody {
    posts: TrashedPost[];
    pagination: {
        page: number;
        totalCount: number;
        lastPage: number;
    };
    retention: {
        mode: 'manual';
    };
}

export const getTrashedPosts = async (page = 1) => {
    return http.get<Response<TrashedPostsBody>>(`v1/setting/trash-posts?page=${page}`);
};

export const restoreTrashedPost = async (postUrl: string, expectedDeletedDate: string) => {
    return http.post<
        Response<{
            url: string;
            status: TrashedPostSourceStatus;
            restored: boolean;
        }>
    >(`v1/setting/trash-posts/${postUrl}/restore`, { expectedDeletedDate });
};

export const permanentlyDeleteTrashedPost = async (postUrl: string, expectedDeletedDate: string) => {
    const params = new URLSearchParams({ expectedDeletedDate });
    return http.delete<Response<{ deleted: boolean; id: number }>>(
        `v1/setting/trash-posts/${postUrl}?${params.toString()}`
    );
};

export interface PostForEdit {
    title: string;
    subtitle: string;
    url: string;
    contentHtml: string;
    textHtml: string;
    image: string | null;
    coverLayout: 'default' | 'split' | 'overlay' | 'none';
    coverImagePosition: 'left' | 'right';
    coverImageRatio: 'auto' | '16:9' | '4:3' | '1:1' | '3:4';
    description: string;
    publishedDate: string | null;
    updatedDate?: string;
    isScheduled: boolean;
    tags: string[];
    series: {
        id: string;
        name: string;
        url: string;
    } | null;
    isHide: boolean;
    isAdvertise: boolean;
    blockComment: boolean;
}

export const getPostForEdit = async (username: string, postUrl: string) => {
    return http.get<Response<PostForEdit>>(`v1/users/@${username}/posts/${postUrl}?mode=edit`);
};

export const submitPostEdit = async (username: string, postUrl: string, data: FormData) => {
    return http.post<Response<Record<string, never>>>(`v1/users/@${username}/posts/${postUrl}`, data, {
        headers: { 'Content-Type': 'multipart/form-data' }
    });
};

export const publishPost = async (data: FormData) => {
    return http.post<Response<{ url: string }>>('v1/posts', data, {
        headers: { 'Content-Type': 'multipart/form-data' }
    });
};

interface ScheduledPostActionResult {
    url: string;
    status: 'draft' | 'published';
    publishedDate?: string;
}

export const cancelPostSchedule = async (username: string, postUrl: string) => {
    return http.post<Response<ScheduledPostActionResult>>(`v1/users/@${username}/posts/${postUrl}/schedule/cancel`);
};

export const publishScheduledPostNow = async (username: string, postUrl: string) => {
    return http.post<Response<ScheduledPostActionResult>>(
        `v1/users/@${username}/posts/${postUrl}/schedule/publish-now`
    );
};

export type PostRevisionChangeType = 'edit' | 'restore' | 'legacy';

export interface PostRevisionSummary {
    id: number;
    title: string;
    subtitle: string;
    contentExcerpt: string;
    tags: string[];
    changeType: PostRevisionChangeType;
    canRestore: boolean;
    actor: string | null;
    restoredFromId: number | null;
    sourceUpdatedDate: string | null;
    createdDate: string;
}

export interface PostRevisionDetail extends PostRevisionSummary {
    contentHtml: string;
    contentText: string;
    description: string;
}

interface PostRevisionListBody {
    revisions: PostRevisionSummary[];
    pagination: {
        page: number;
        limit: number;
        totalCount: number;
        lastPage: number;
    };
    currentUpdatedDate: string;
    retention: {
        mode: 'unlimited';
    };
}

export const getPostRevisions = async (username: string, postUrl: string, page = 1) => {
    return http.get<Response<PostRevisionListBody>>(`v1/users/@${username}/posts/${postUrl}/revisions?page=${page}`);
};

export const getPostRevision = async (username: string, postUrl: string, revisionId: number) => {
    return http.get<Response<{ revision: PostRevisionDetail }>>(
        `v1/users/@${username}/posts/${postUrl}/revisions/${revisionId}`
    );
};

export const deletePostRevision = async (username: string, postUrl: string, revisionId: number) => {
    return http.delete<
        Response<{
            revisionId: number;
            deleted: boolean;
        }>
    >(`v1/users/@${username}/posts/${postUrl}/revisions/${revisionId}`);
};

export const restorePostRevision = async (
    username: string,
    postUrl: string,
    revisionId: number,
    expectedUpdatedDate: string
) => {
    return http.post<
        Response<{
            url: string;
            updatedDate: string;
            restored: boolean;
        }>
    >(`v1/users/@${username}/posts/${postUrl}/revisions/${revisionId}/restore`, { expectedUpdatedDate });
};

export type PostTimelapseStage = 'draft' | 'published';

export interface PostTimelapseFrame {
    title: string;
    contentHtml: string;
    savedAt: string;
    stage: PostTimelapseStage;
}

export interface PostTimelapse {
    frames: PostTimelapseFrame[];
    totalCount: number;
    publishedAt: string | null;
}

export const getPostTimelapse = async (username: string, postUrl: string) => {
    return http.get<Response<PostTimelapse>>(`v1/users/@${username}/posts/${postUrl}/timelapse`);
};

export const uploadImage = async (file: File) => {
    const formData = new FormData();
    formData.append('image', file);

    return http.post<Response<{ url: string }>>('v1/image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
    });
};
