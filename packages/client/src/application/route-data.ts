export const postPageDataId = 'blex-post-page-data';
export const discoveryPageDataId = 'blex-discovery-page-data';

const pageDataSelector = (id: string) => `body > script[type="application/json"]#${id}`;

export const postPageDataSelector = pageDataSelector(postPageDataId);
export const discoveryPageDataSelector = pageDataSelector(discoveryPageDataId);
export const authorPageDataId = 'blex-author-page-data';
export const authorPageDataSelector = pageDataSelector(authorPageDataId);
export const workLogPageDataId = 'blex-work-log-page-data';
export const workLogPageDataSelector = pageDataSelector(workLogPageDataId);
export const contentPageDataId = 'blex-content-page-data';
export const contentPageDataSelector = pageDataSelector(contentPageDataId);
export const loginPageDataId = 'blex-login-page-data';
export const loginPageDataSelector = pageDataSelector(loginPageDataId);
export const authFormPageDataId = 'blex-auth-form-page-data';
export const authFormPageDataSelector = pageDataSelector(authFormPageDataId);
export const postManagementPageDataId = 'blex-post-management-page-data';
export const postManagementPageDataSelector = pageDataSelector(postManagementPageDataId);

export const screenPageDataId = 'blex-screen-page-data';
export const screenPageDataSelector = pageDataSelector(screenPageDataId);

export const postBodySelector = '.post-detail-main > article > [itemprop="articleBody"]';

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
