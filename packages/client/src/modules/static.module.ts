import { defaultAvatarUrl } from '../lib/avatar';
import { coverThumbnail } from '../lib/cover-thumbnail';

const mediaRoot = '/resources/media/';

export const getMediaPath = (resource: string) => {
    if (resource.startsWith(mediaRoot)) return resource;
    return mediaRoot + resource;
};

export const getCoverThumbnail = (resource: string) => coverThumbnail(getMediaPath(resource));

export const userResource = (assets: string | undefined, username: string) => {
    if (!assets) return defaultAvatarUrl(username);
    return getMediaPath(assets);
};
