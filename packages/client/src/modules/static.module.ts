import { defaultAvatarUrl } from '../lib/avatar';

const mediaRoot = '/resources/media/';

export const getMediaPath = (resource: string) => {
    if (resource.startsWith(mediaRoot)) return resource;
    return mediaRoot + resource;
};

export const userResource = (assets: string | undefined, username: string) => {
    if (!assets) return defaultAvatarUrl(username);
    return getMediaPath(assets);
};
