import { defaultAvatarUrl } from '../lib/avatar';

const staticRoot = '/resources/';
const mediaRoot = '/resources/media/';

export const getStaticPath = (resource: string) => {
    if (resource.startsWith(staticRoot)) return resource;
    return staticRoot + resource;
};

export const getMediaPath = (resource: string) => {
    if (resource.startsWith(mediaRoot)) return resource;
    return mediaRoot + resource;
};

export const userResource = (assets: string | undefined, username: string) => {
    if (!assets) return defaultAvatarUrl(username);
    return getMediaPath(assets);
};
