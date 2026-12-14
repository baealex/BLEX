import type { Pagination } from './admin.js';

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

export type MediaUsageState = 'draft' | 'scheduled' | 'hidden' | 'trash' | null;

export interface MediaUsage {
    type: MediaUsageType;
    label: string;
    url: string | null;
    state: MediaUsageState;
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
    pagination: Pagination;
    summary: { total: number; totalSize: number; used: number; unused: number; unusedSize: number };
    checkedDate: string;
    protectionHours: number;
}

export type MediaDeletionReason = 'inUse' | 'recent' | 'missing';

export interface MediaDeletion {
    deleted: string[];
    deletedSize: number;
    kept: Array<{ path: string; reason: MediaDeletionReason }>;
}
