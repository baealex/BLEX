export interface PostFields {
    title: string;
    subtitle: string;
    url: string;
    content: string;
    metaDescription: string;
    hide: boolean;
    advertise: boolean;
    allowComments: boolean;
    coverLayout: string;
    coverImagePosition: string;
    coverImageRatio: string;
    reservedDate: string;
}

export const pickPostFields = (source: PostFields): PostFields => ({
    title: source.title,
    subtitle: source.subtitle,
    url: source.url,
    content: source.content,
    metaDescription: source.metaDescription,
    hide: source.hide,
    advertise: source.advertise,
    allowComments: source.allowComments,
    coverLayout: source.coverLayout,
    coverImagePosition: source.coverImagePosition,
    coverImageRatio: source.coverImageRatio,
    reservedDate: source.reservedDate
});

export const DEFAULT_POST_FIELDS: PostFields = {
    title: '',
    subtitle: '',
    url: '',
    content: '',
    metaDescription: '',
    hide: false,
    advertise: false,
    allowComments: true,
    coverLayout: 'default',
    coverImagePosition: 'right',
    coverImageRatio: 'auto',
    reservedDate: ''
};
