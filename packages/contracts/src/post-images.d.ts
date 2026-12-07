export interface PostImage {
    url: string;
    title: string;
    lastUsedAt: string;
}

export interface PostImageLibrary {
    items: PostImage[];
    page: number;
    hasNext: boolean;
}
