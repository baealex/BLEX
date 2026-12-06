export interface CoverImage {
    url: string;
    title: string;
    lastUsedAt: string;
}

export interface CoverImageLibrary {
    items: CoverImage[];
    page: number;
    hasNext: boolean;
}
