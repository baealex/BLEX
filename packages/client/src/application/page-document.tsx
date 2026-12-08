import type { ReactNode } from 'react';
import { normalizeLocale } from '../i18n';
import { bodyAttributes, collectHead, type PageHead } from './page-head.js';
import type { ApplicationView } from './frame.js';
import { isRecord } from './route-data.js';
import {
    authFormPageDataSelector,
    authorPageDataSelector,
    contentPageDataSelector,
    discoveryPageDataSelector,
    loginPageDataSelector,
    postBodySelector,
    postManagementPageDataSelector,
    postPageDataSelector,
    screenPageDataSelector,
    workLogPageDataSelector
} from './route-data.js';
import type { SiteHeaderProps } from '../appearance/shell.js';
import { showAboutLoadError } from '../features/authors/about-load-error';
import type { AuthFormPageData } from '../features/auth/ui/form-page-data';
import type { AuthorMountContext, AuthorPageData } from '../features/authors/author-page-data';
import type { DeveloperQuickstartData } from '../features/developer-api/quickstart-data';
import type { ErrorPageData, StaticPageData } from '../features/discovery/content-page-data';
import type { DiscoveryPageData, SearchPageData } from '../features/discovery/discovery-page-data';
import { listAllNotices } from '../features/discovery/notice-fallback';
import type { PostManagementPageData } from '../features/posts/management-page-data';
import type { PostPageData } from '../features/posts/post-page-data';
import type { WorkLogPageData } from '../features/work-logs/page-data';
import type { ViewTicket } from '@blex/contracts/visits';

export interface ApplicationDocument {
    view: ApplicationView;
    url: string;
    head: PageHead;
    bodyAttributes: Array<[string, string]>;
    screen: boolean;
    treePage: TreePage | null;
}

interface AuthorPageModule {
    mountPage(data: never, content: Element, context: AuthorMountContext): ReactNode | Promise<ReactNode>;
}

type ContentPageData = StaticPageData | ErrorPageData | DeveloperQuickstartData;

interface ContentPageModule {
    mountPage(data: never, content: Element): ReactNode | Promise<ReactNode>;
}

interface AuthFormPageModule {
    mountPage(value: unknown, content: Element): ReactNode;
}

export interface TreePage {
    key: string;
    load: () => Promise<ReactNode>;
    keepsServerMarkup: boolean;
    onLoadFailed?: () => void;
    rendersOnClient: boolean;
    beforeShow?: () => Promise<void>;
    viewTicket?: ViewTicket | null;
}

let postRevision = 0;
let authorRevision = 0;
let workLogRevision = 0;
let authFormRevision = 0;
let postManagementRevision = 0;
let screenRevision = 0;

const treePageWaitMs = 3000;

function isOptionalString(value: unknown): value is string | null | undefined {
    return value === undefined || value === null || typeof value === 'string';
}

function parseHeader(serialized: string | undefined): SiteHeaderProps | null | undefined {
    if (serialized === undefined) return undefined;
    let value: unknown;
    try {
        value = JSON.parse(serialized);
    } catch {
        return undefined;
    }
    if (value === null) return null;
    if (!isRecord(value)) return undefined;

    if (value.brand !== undefined && value.brand !== null) {
        if (
            !isRecord(value.brand) ||
            typeof value.brand.siteName !== 'string' ||
            !isOptionalString(value.brand.logoUrl) ||
            !isOptionalString(value.brand.darkLogoUrl)
        )
            return undefined;
    }
    if (value.viewer !== undefined && value.viewer !== null) {
        if (
            !isRecord(value.viewer) ||
            !isOptionalString(value.viewer.username) ||
            !isOptionalString(value.viewer.csrfToken) ||
            ![value.viewer.hasEditorRole, value.viewer.isStaff].every(
                (entry) => entry === undefined || typeof entry === 'boolean'
            ) ||
            !(
                value.viewer.unreadCount === undefined ||
                (typeof value.viewer.unreadCount === 'number' && Number.isFinite(value.viewer.unreadCount))
            )
        )
            return undefined;
    }
    if (
        ![value.searchPage, value.editorPage, value.hideAuthLinks].every(
            (entry) => entry === undefined || typeof entry === 'boolean'
        ) ||
        !isOptionalString(value.returnPath)
    )
        return undefined;
    return value as SiteHeaderProps;
}

function parseElementJson(element: Element | null): unknown {
    const text = element?.textContent;
    if (!text) return undefined;
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

function createTreePage(
    key: string,
    load: TreePage['load'],
    {
        keepsServerMarkup = false,
        onLoadFailed,
        rendersOnClient = false,
        beforeShow,
        viewTicket = null
    }: Partial<Omit<TreePage, 'key' | 'load'>> = {}
): TreePage {
    let loading: Promise<ReactNode> | undefined;
    return {
        key,
        load: () => (loading ??= load()),
        keepsServerMarkup,
        onLoadFailed,
        rendersOnClient,
        beforeShow,
        viewTicket
    };
}

const loadScreenRuntime = () =>
    import('../screen-runtime').catch((error: unknown) => {
        document.dispatchEvent(new Event('blex:catalog-failed'));
        throw error;
    });

function readScreenPage(source: Document, pageUrl: URL): TreePage | null {
    const element = source.querySelector(screenPageDataSelector);
    if (!element) return null;
    const value = parseElementJson(element);
    const locale = normalizeLocale(source.documentElement.lang);
    screenRevision += 1;
    return createTreePage(
        `screen:${pageRequestKey(pageUrl)}:${screenRevision}`,
        () => loadScreenRuntime().then(({ loadScreen }) => loadScreen(value, locale)),
        {
            rendersOnClient: true,
            beforeShow: () => loadScreenRuntime().then(({ prepareScreen }) => prepareScreen(value, locale))
        }
    );
}

function readPostPage(source: Document, content: Element): TreePage | null {
    const value = parseElementJson(source.querySelector(postPageDataSelector));
    const body = content.querySelector(postBodySelector);
    if (!isRecord(value) || typeof value.postPath !== 'string' || !body) return null;
    const data = value as unknown as PostPageData;
    const bodyHtml = body.innerHTML;
    postRevision += 1;
    const revision = postRevision;
    return createTreePage(
        `post:${data.postPath}`,
        () =>
            import('../features/posts/post-page').then(({ PostPage }) => (
                <PostPage data={data} bodyHtml={bodyHtml} revision={revision} />
            )),
        { keepsServerMarkup: true, viewTicket: data.viewTicket }
    );
}

function readDiscoveryPage(source: Document, pageUrl: URL): TreePage | null {
    const value = parseElementJson(source.querySelector(discoveryPageDataSelector));
    if (!isRecord(value)) return null;
    const key = `discovery:${pageRequestKey(pageUrl)}`;
    if (value.page === 'search') {
        const data = value as unknown as SearchPageData;
        return createTreePage(key, () =>
            import('../features/discovery/search-page').then(({ SearchPage }) => <SearchPage data={data} />)
        );
    }
    if (!['home', 'tags', 'tag', 'interests'].includes(String(value.page))) return null;
    const data = value as unknown as DiscoveryPageData;
    return createTreePage(
        key,
        () => import('../features/discovery/discovery-page').then(({ DiscoveryPage }) => <DiscoveryPage data={data} />),
        { keepsServerMarkup: true, onLoadFailed: listAllNotices }
    );
}

const authorPageModules: Record<AuthorPageData['page'], () => Promise<AuthorPageModule>> = {
    overview: () => import('../features/authors/author-overview-page'),
    posts: () => import('../features/authors/author-posts-page'),
    series: () => import('../features/authors/author-series-page'),
    'series-detail': () => import('../features/authors/author-series-detail-page'),
    'about-edit': () => import('../features/authors/author-about-edit-page')
};

function readAuthorPage(
    source: Document,
    content: Element,
    pageUrl: URL,
    shellHydrated: Promise<void>
): TreePage | null {
    const value = parseElementJson(source.querySelector(authorPageDataSelector));
    if (!isRecord(value) || !Object.keys(authorPageModules).includes(String(value.page))) return null;
    const data = value as unknown as AuthorPageData;
    const hydrating = source === document;
    const editsAbout = data.page === 'about-edit';
    authorRevision += 1;
    return createTreePage(
        `author:${pageRequestKey(pageUrl)}:${authorRevision}`,
        () => {
            const ready = async () => {
                if (hydrating) await shellHydrated;
            };
            return authorPageModules[data.page]().then(({ mountPage }) =>
                mountPage(data as never, content, { hydrating, ready })
            );
        },
        {
            keepsServerMarkup: true,
            onLoadFailed: editsAbout ? showAboutLoadError : undefined
        }
    );
}

const workLogPageModules: Record<WorkLogPageData['page'], () => Promise<ContentPageModule>> = {
    index: () => import('../features/work-logs/index-page'),
    detail: () => import('../features/work-logs/detail-page'),
    delete: () => import('../features/work-logs/delete-page'),
    shared: () => import('../features/work-logs/shared-page')
};

function readWorkLogPage(source: Document, content: Element, pageUrl: URL): TreePage | null {
    const value = parseElementJson(source.querySelector(workLogPageDataSelector));
    if (!isRecord(value) || !Object.keys(workLogPageModules).includes(String(value.page))) return null;
    const data = value as unknown as WorkLogPageData;
    workLogRevision += 1;
    return createTreePage(
        `work-log:${pageRequestKey(pageUrl)}:${workLogRevision}`,
        () => workLogPageModules[data.page]().then(({ mountPage }) => mountPage(data as never, content)),
        { keepsServerMarkup: true, viewTicket: data.page === 'shared' ? data.viewTicket : null }
    );
}

const contentPageModules: Record<ContentPageData['page'], () => Promise<ContentPageModule>> = {
    static: () => import('../features/discovery/static-page'),
    'not-found': () => import('../features/discovery/not-found-page'),
    forbidden: () => import('../features/discovery/forbidden-page'),
    'developer-quickstart': () => import('../features/developer-api/quickstart')
};

function readContentPage(source: Document, content: Element, pageUrl: URL): TreePage | null {
    const value = parseElementJson(source.querySelector(contentPageDataSelector));
    if (!isRecord(value) || !Object.keys(contentPageModules).includes(String(value.page))) return null;
    const data = value as unknown as ContentPageData;
    return createTreePage(`content:${pageRequestKey(pageUrl)}`, () =>
        contentPageModules[data.page]().then(({ mountPage }) => mountPage(data as never, content))
    );
}

function readLoginPage(source: Document, content: Element, pageUrl: URL): TreePage | null {
    const value = parseElementJson(source.querySelector(loginPageDataSelector));
    if (!isRecord(value)) return null;
    return createTreePage(
        `login:${pageRequestKey(pageUrl)}`,
        () => import('../features/auth/ui/login-page').then(({ mountPage }) => mountPage(value, content)),
        { keepsServerMarkup: true }
    );
}

const authFormPageModules: Record<AuthFormPageData['page'], () => Promise<AuthFormPageModule>> = {
    sign: () => import('../features/auth/ui/signup-page'),
    setup: () => import('../features/auth/ui/setup-page'),
    reauthenticate: () => import('../features/auth/ui/reauthenticate-page'),
    'password-reset': () => import('../features/auth/ui/password-reset-page')
};

function readAuthFormPage(source: Document, content: Element, pageUrl: URL): TreePage | null {
    const value = parseElementJson(source.querySelector(authFormPageDataSelector));
    if (!isRecord(value) || !Object.keys(authFormPageModules).includes(String(value.page))) return null;
    const page = value.page as AuthFormPageData['page'];
    authFormRevision += 1;
    return createTreePage(
        `auth-form:${pageRequestKey(pageUrl)}:${authFormRevision}`,
        () => authFormPageModules[page]().then(({ mountPage }) => mountPage(value, content)),
        { keepsServerMarkup: true }
    );
}

const postManagementPageModules: Record<PostManagementPageData['page'], () => Promise<ContentPageModule>> = {
    revisions: () => import('../features/posts/revisions-page'),
    timelapse: () => import('../features/posts/timelapse-page'),
    'share-links': () => import('../features/posts/share-links-page')
};

function readPostManagementPage(source: Document, content: Element, pageUrl: URL): TreePage | null {
    const value = parseElementJson(source.querySelector(postManagementPageDataSelector));
    if (!isRecord(value) || !Object.keys(postManagementPageModules).includes(String(value.page))) return null;
    const data = value as unknown as PostManagementPageData;
    postManagementRevision += 1;
    return createTreePage(
        `post-management:${pageRequestKey(pageUrl)}:${postManagementRevision}`,
        () => postManagementPageModules[data.page]().then(({ mountPage }) => mountPage(data as never, content)),
        { keepsServerMarkup: true }
    );
}

export async function prepareTreeContent(page: ApplicationDocument): Promise<void> {
    const { treePage } = page;
    if (!treePage || page.view.content !== undefined) return;
    let timer: number | undefined;
    const content = await Promise.race([
        treePage.load().catch((error: unknown) => {
            if (!treePage.rendersOnClient) console.error('The page could not be loaded.', error);
            return null;
        }),
        new Promise<null>((resolve) => {
            timer = window.setTimeout(() => resolve(null), treePageWaitMs);
        })
    ]);
    window.clearTimeout(timer);
    if (content === null) return;
    page.view = {
        ...page.view,
        html: '',
        content
    };
}

export function readApplicationDocument(
    source: Document,
    url: string,
    shellHydrated: Promise<void>
): ApplicationDocument | null {
    if (!source.head.querySelector('meta[name="blex-application"][content="1"]')) return null;
    const root = source.getElementById('blex-application');
    const content = source.getElementById('blex-route-content');
    const header = parseHeader(root?.dataset.header);
    if (!root || !content || header === undefined) return null;

    let pageUrl: URL;
    try {
        pageUrl = new URL(url, window.location.href);
    } catch {
        return null;
    }
    const screenPage = readScreenPage(source, pageUrl);
    const treePage =
        screenPage ??
        readPostPage(source, content) ??
        readDiscoveryPage(source, pageUrl) ??
        readAuthorPage(source, content, pageUrl, shellHydrated) ??
        readWorkLogPage(source, content, pageUrl) ??
        readContentPage(source, content, pageUrl) ??
        readLoginPage(source, content, pageUrl) ??
        readAuthFormPage(source, content, pageUrl) ??
        readPostManagementPage(source, content, pageUrl);
    return {
        view: {
            header,
            html: content.innerHTML,
            contentKey: treePage?.key
        },
        url: pageUrl.href,
        head: collectHead(source, pageUrl),
        bodyAttributes: bodyAttributes(source),
        screen: screenPage !== null,
        treePage
    };
}

export function pageRequestKey(url: URL): string {
    const key = new URL(url.href);
    key.hash = '';
    return key.href;
}
