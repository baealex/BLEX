import type { PageProps } from '@blex/contracts/pages';
import { publicBrand } from './discovery-page-data';

export interface StaticPageData {
    page: 'static';
    brand?: ReturnType<typeof publicBrand>;
    copyrightYear: number;
}

export type ErrorPageData = { page: 'not-found' } | ForbiddenPageData;

export interface ForbiddenPageData {
    page: 'forbidden';
    signedIn: boolean;
}

export function createStaticPageData({ meta }: PageProps['static/$slug']): StaticPageData {
    return {
        page: 'static',
        brand: publicBrand(meta),
        copyrightYear: new Date().getFullYear()
    };
}
