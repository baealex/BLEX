import { http, type Response } from '../http.module';
import type { ManagedUsersPagination } from './settings';

export type MediaLibraryFilter = 'all' | 'used' | 'unused';

export type MediaUsageType =
    | 'post'
    | 'postHistory'
    | 'comment'
    | 'profile'
    | 'series'
    | 'staticPage'
    | 'formTemplate'
    | 'notice'
    | 'banner'
    | 'workLog'
    | 'siteScript';

export interface MediaUsage {
    type: MediaUsageType;
    label: string;
    url: string | null;
    state: 'draft' | 'scheduled' | 'hidden' | 'trash' | null;
}

export interface MediaLibraryItem {
    path: string;
    name: string;
    url: string;
    kind: 'image' | 'video' | 'file';
    size: number;
    uploader: string | null;
    uploadedDate: string | null;
    isUsed: boolean;
    isRecent: boolean;
    usageCount: number;
    usages: MediaUsage[];
}

export interface MediaLibrary {
    items: MediaLibraryItem[];
    pagination: ManagedUsersPagination;
    summary: { total: number; totalSize: number; used: number; unused: number; unusedSize: number };
    checkedDate: string;
    protectionHours: number;
}

export interface MediaDeletion {
    deleted: string[];
    deletedSize: number;
    kept: Array<{ path: string; reason: 'inUse' | 'recent' | 'missing' }>;
}

export const getMediaLibrary = async (filter: MediaLibraryFilter, page: number, refresh = false) => {
    const params = new URLSearchParams({ page: String(page) });
    if (filter !== 'all') params.set('filter', filter);
    if (refresh) params.set('refresh', '1');
    return http.get<Response<MediaLibrary>>(`v1/admin/media?${params.toString()}`);
};

export const deleteMediaFiles = async (paths: string[]) => {
    return http.post<Response<MediaDeletion>>('v1/admin/media/delete', { paths });
};
