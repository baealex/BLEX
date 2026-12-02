import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';

export type BannerType = 'horizontal' | 'sidebar';
export type BannerPosition = 'top' | 'bottom' | 'left' | 'right';

export const bannerPositionOptions: BannerPosition[] = ['top', 'bottom', 'left', 'right'];

export const bannerTypeOf = (position: BannerPosition): BannerType =>
    position === 'top' || position === 'bottom' ? 'horizontal' : 'sidebar';

export const bannerImageSizes: Record<BannerType, { width: number; height: number; ratioLabel: string }> = {
    horizontal: { width: 1920, height: 480, ratioLabel: '4:1' },
    sidebar: { width: 512, height: 640, ratioLabel: '4:5' }
};

export const SIDEBAR_BANNER_MIN_VIEWPORT = 1280;

export const bannerTypeMessages: Record<BannerType, MessageDescriptor> = {
    horizontal: msg({
        id: 'settings.banners.type.horizontal',
        message: 'Horizontal banner'
    }),
    sidebar: msg({
        id: 'settings.banners.type.sidebar',
        message: 'Sidebar banner'
    })
};

export const bannerPositionMessages: Record<BannerPosition, MessageDescriptor> = {
    top: msg({
        id: 'settings.banners.position.top',
        message: 'Top'
    }),
    bottom: msg({
        id: 'settings.banners.position.bottom',
        message: 'Bottom'
    }),
    left: msg({
        id: 'settings.banners.position.left',
        message: 'Left'
    }),
    right: msg({
        id: 'settings.banners.position.right',
        message: 'Right'
    })
};

export const bannerPositionPlacementMessages: Record<BannerPosition, MessageDescriptor> = {
    top: msg({
        id: 'settings.banners.position.top_placement',
        message: 'Above the post'
    }),
    bottom: msg({
        id: 'settings.banners.position.bottom_placement',
        message: 'Below the post'
    }),
    left: msg({
        id: 'settings.banners.position.left_placement',
        message: 'Left sidebar'
    }),
    right: msg({
        id: 'settings.banners.position.right_placement',
        message: 'Right sidebar'
    })
};
