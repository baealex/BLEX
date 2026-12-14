import { http, type Response } from '../http.module';
import type { MediaDeletion, MediaLibrary } from '@blex/contracts/media-library';

export type MediaLibraryFilter = 'all' | 'used' | 'unused';

export const getMediaLibrary = async (filter: MediaLibraryFilter, page: number, refresh = false) => {
    const params = new URLSearchParams({ page: String(page) });
    if (filter !== 'all') params.set('filter', filter);
    if (refresh) params.set('refresh', '1');
    return http.get<Response<MediaLibrary>>(`v1/admin/media?${params.toString()}`);
};

export const deleteMediaFiles = async (paths: string[]) => {
    return http.post<Response<MediaDeletion>>('v1/admin/media/delete', { paths });
};
