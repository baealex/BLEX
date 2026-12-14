import { ui } from '../i18n/public-ui.js';
import { activateDocumentLocale, activateLocale, normalizeLocale } from '../i18n';
import { flushSync } from 'react-dom';
import { hydrateRoot } from 'react-dom/client';
import { createRootRoute, createRoute, createRouter, type HistoryLocation } from '@tanstack/react-router';
import { type ReactNode, use, useEffect, useLayoutEffect, useState } from 'react';
import { ApplicationFrame, type ApplicationView } from './frame.js';
import { applicationHistory } from './history.js';
import {
    clickedLink,
    isInternalApplicationUrl,
    opensOutsideApplication,
    sameRoute,
    shouldLeaveLinkNative,
    type BlexNavigateDetail
} from './navigation.js';
import {
    ApplicationPrompts,
    offerSubscriptionConfirmation,
    offerTelegramHint,
    openLoginPromptFrom
} from './prompts.js';
import { submitPendingEngagementFormForPage } from '../features/engagement/ui/pending-engagement.js';
import { countView } from './view-count.js';
import { applyDocumentState, loadPageStylesheets } from './page-head.js';
import {
    pageRequestKey,
    prepareTreeContent,
    readApplicationDocument,
    type ApplicationDocument,
    type TreePage
} from './page-document.js';
import {
    browserHistoryKey,
    focusPageHeading,
    installPositionTracking,
    restorePagePosition,
    savePosition,
    type PageChangeDetail
} from './page-position.js';
import { loadHcaptcha } from '../features/auth/ui/hcaptcha';

let currentDocument: ApplicationDocument | null = null;
let currentPageCleanup: (() => void) | null = null;
let routeFeatureGeneration = 0;
let currentHistoryKey = 'default';
let hasCommittedInitialDocument = false;
let router: ApplicationRouter | null = null;
let navigationType: PageChangeDetail['navigationType'] = 'PUSH';
let showApplicationPage: ((view: ApplicationView) => void) | null = null;
let visitingFromApplication = false;
let committedApplicationPageVersion = 0;
let pendingAutomaticSubscribeConfirmation: {
    username: string;
    returnTo: string;
    submittedAtPageVersion: number;
} | null = null;
let markShellHydrated = () => {};
let failShellHydration: (error: unknown) => void = () => {};
const shellHydrated = new Promise<void>((resolve, reject) => {
    markShellHydrated = resolve;
    failShellHydration = reject;
});
shellHydrated.catch(() => undefined);
const stagedDocuments = new Map<string, ApplicationDocument>();
const pendingPostForms = new WeakSet<HTMLFormElement>();
const activePostRequests = new Set<AbortController>();

function LoadingTreeRoute({ loading }: { loading: Promise<ReactNode> }) {
    return use(loading);
}

function hydrateTreePageWhenLoaded(page: ApplicationDocument): void {
    const { treePage } = page;
    if (!treePage) return;
    const request = treePage.load();
    if (treePage.rendersOnClient) {
        request.catch(() => undefined);
        return;
    }
    const loading = request.catch(() => new Promise<ReactNode>(() => {}));
    page.view = {
        ...page.view,
        content: <LoadingTreeRoute loading={loading} />
    };
    request.catch((error: unknown) => {
        console.error('The page could not be loaded.', error);
        if (currentDocument && currentDocument !== page) return;
        if (treePage.keepsServerMarkup) {
            treePage.onLoadFailed?.();
        } else {
            page.view = {
                ...page.view,
                content: undefined
            };
            showApplicationPage?.(page.view);
        }
    });
}

function requiredNavigation(url: string): never {
    throw new NativeNavigationRequired(url);
}

class NativeNavigationRequired extends Error {
    constructor(readonly url: string) {
        super('The response is not a BLEX application document.');
        this.name = 'NativeNavigationRequired';
    }
}

async function loadApplicationDocument({
    abortController
}: {
    abortController: AbortController;
}): Promise<ApplicationDocument> {
    if (!hasCommittedInitialDocument && initialDocument) return initialDocument;
    const { signal } = abortController;
    const href = router?.history.location.href ?? window.location.href;
    let requestUrl: URL;
    try {
        requestUrl = new URL(href, window.location.href);
    } catch {
        return requiredNavigation(href);
    }
    saveCurrentPosition();
    const staged = stagedDocuments.get(pageRequestKey(requestUrl));
    if (staged) {
        stagedDocuments.delete(pageRequestKey(requestUrl));
        await Promise.all([prepareTreeContent(staged), loadPageStylesheets(staged)]);
        if (signal.aborted) throw new DOMException('Navigation was cancelled.', 'AbortError');
        beginPageChange(staged.url);
        return staged;
    }

    let response: Response;
    try {
        response = await fetch(requestUrl.href, {
            method: 'GET',
            credentials: 'same-origin',
            redirect: 'follow',
            signal,
            headers: {
                Accept: 'text/html,application/xhtml+xml',
                'X-Blex-Application-Request': '1'
            }
        });
    } catch (error) {
        if (signal.aborted) throw error;
        return requiredNavigation(requestUrl.href);
    }
    if (signal.aborted) throw new DOMException('Navigation was cancelled.', 'AbortError');

    const finalUrl = new URL(response.url || requestUrl.href, requestUrl);
    if (finalUrl.origin !== window.location.origin) return requiredNavigation(finalUrl.href);
    if (!response.ok && response.status !== 404) return requiredNavigation(finalUrl.href);
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
        return requiredNavigation(finalUrl.href);
    }

    const markup = await response.text();
    if (signal.aborted) throw new DOMException('Navigation was cancelled.', 'AbortError');
    const parsed = new DOMParser().parseFromString(markup, 'text/html');
    const page = readApplicationDocument(parsed, finalUrl.href, shellHydrated);
    if (!page) return requiredNavigation(finalUrl.href);

    if (response.redirected && !sameRoute(finalUrl, requestUrl)) {
        const redirected = new URL(finalUrl.href);
        if (!redirected.hash) redirected.hash = requestUrl.hash;
        stagedDocuments.set(pageRequestKey(redirected), page);
        abortController.abort();
        visit(redirected.pathname + redirected.search + redirected.hash, true, true);
        throw new DOMException('Navigation was redirected.', 'AbortError');
    }

    await Promise.all([prepareTreeContent(page), loadPageStylesheets(page)]);
    if (signal.aborted) throw new DOMException('Navigation was cancelled.', 'AbortError');
    beginPageChange(page.url);
    return page;
}

function beginPageChange(to: string): void {
    dispatchLifecycle('blex:before-page-change', {
        from: currentDocument?.url ?? window.location.href,
        to,
        navigationType
    });
    disposeActivePage();
}

function visit(path: string, replace = false, ignoreBlocker = false): void {
    visitingFromApplication = true;
    try {
        if (replace) router?.history.replace(path, undefined, { ignoreBlocker });
        else router?.history.push(path, undefined, { ignoreBlocker });
    } finally {
        visitingFromApplication = false;
    }
}

function screenScope(pathname: string): string | null {
    if (/^\/(?:settings|admin-settings)(?:\/|$)/.test(pathname)) return 'settings';
    if (/^\/search\/?$/.test(pathname)) return 'search';
    if (/^\/sign\/?$/.test(pathname)) return 'sign';
    if (/^\/write\/?$/.test(pathname) || /^\/@[^/]+\/[^/]+\/edit\/?$/.test(pathname)) return 'editor';
    return null;
}

function staysInActiveScreen({ pathname, state }: HistoryLocation): boolean {
    if (!currentDocument?.screen) return false;
    const scope = screenScope(pathname);
    if (!scope || scope !== screenScope(new URL(currentDocument.url).pathname)) return false;
    if (scope === 'editor') return state.__TSR_key === currentHistoryKey;
    return scope === 'settings' || !visitingFromApplication;
}

function dispatchLifecycle(name: 'blex:before-page-change' | 'blex:page-change', detail: PageChangeDetail): void {
    document.dispatchEvent(
        new CustomEvent<PageChangeDetail>(name, {
            bubbles: true,
            detail
        })
    );
}

function dispatchNavigateEvent(event: Event): void {
    if (event.defaultPrevented) return;
    const detail = (event as CustomEvent<BlexNavigateDetail>).detail;
    if (!detail || typeof detail.to !== 'string') return;
    let target: URL;
    try {
        target = new URL(detail.to, window.location.href);
    } catch {
        return;
    }
    if (!isInternalApplicationUrl(target)) return;
    if (sameRoute(target, new URL(window.location.href)) && target.hash === window.location.hash) return;
    if (!router) return;

    event.preventDefault();
    saveCurrentPosition();
    visit(`${target.pathname}${target.search}${target.hash}`, detail.replace);
}

function handleLoginPromptClick(event: MouseEvent): void {
    const anchor = clickedLink(event);
    if (anchor && openLoginPromptFrom(anchor, event.isTrusted)) event.preventDefault();
}

function handleDocumentClick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('[data-blex-reload]')) {
        window.location.reload();
        return;
    }
    const anchor = clickedLink(event);
    if (!anchor || shouldLeaveLinkNative(anchor)) return;

    let destination: URL;
    try {
        destination = new URL(anchor.href, window.location.href);
    } catch {
        return;
    }
    const current = new URL(window.location.href);
    if (sameRoute(destination, current) && destination.hash !== current.hash) {
        if (!currentDocument || currentDocument.screen) return;
    } else if (!isInternalApplicationUrl(destination)) return;
    if (destination.href === current.href) return;
    if (!router) return;

    event.preventDefault();
    saveCurrentPosition();
    visit(`${destination.pathname}${destination.search}${destination.hash}`);
}

function warnsBeforeLeaving(): boolean {
    return (router?.history._getBlockers() ?? []).some(({ enableBeforeUnload = true }) =>
        typeof enableBeforeUnload === 'function' ? enableBeforeUnload() : enableBeforeUnload
    );
}

function formHasTarget(form: HTMLFormElement, submitter: HTMLElement | null): boolean {
    const target = submitter?.getAttribute('formtarget') ?? form.getAttribute('target');
    return Boolean(target && target.toLowerCase() !== '_self');
}

function handleDocumentSubmit(event: SubmitEvent): void {
    if (event.defaultPrevented) return;
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || formHasTarget(form, event.submitter)) return;
    const submitter = event.submitter;
    if ((submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) && submitter.type === 'image')
        return;
    const method = (submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? 'get').toLowerCase();
    const enctype = (
        submitter?.getAttribute('formenctype') ??
        form.getAttribute('enctype') ??
        'application/x-www-form-urlencoded'
    ).toLowerCase();
    if (method !== 'get' && method !== 'post') return;

    const action = submitter?.getAttribute('formaction') ?? form.getAttribute('action') ?? '';
    let destination: URL;
    try {
        destination = new URL(action || window.location.href, window.location.href);
    } catch {
        return;
    }
    if (!isInternalApplicationUrl(destination)) return;

    if (method === 'post') {
        if (warnsBeforeLeaving()) return;
        if (enctype !== 'application/x-www-form-urlencoded' && enctype !== 'multipart/form-data') return;
        const data = formPostData(form, submitter);
        if (
            enctype === 'application/x-www-form-urlencoded' &&
            Array.from(data.values()).some((value) => typeof value !== 'string')
        )
            return;
        const isFormRedirectEndpoint =
            /^\/v1\/comments(?:\/\d+)?\/?$/.test(destination.pathname) ||
            /^\/v1\/users\/@[^/]+\/subscription\/?$/.test(destination.pathname) ||
            /^\/v1\/setting\/(?:avatar|cover)\/?$/.test(destination.pathname);
        if (
            destination.pathname.startsWith('/v1/') &&
            (!isFormRedirectEndpoint || !isSafeFormReturnTo(data.get('returnTo')))
        )
            return;
        if (destination.pathname.startsWith('/api/')) return;
        if (!router) return;
        if (pendingPostForms.has(form)) {
            event.preventDefault();
            return;
        }
        event.preventDefault();
        pendingPostForms.add(form);
        const controller = new AbortController();
        activePostRequests.add(controller);
        void submitApplicationPost(form, destination, data, enctype, controller).finally(() => {
            pendingPostForms.delete(form);
            activePostRequests.delete(controller);
        });
        return;
    }
    if (method !== 'get') return;

    if (enctype !== 'application/x-www-form-urlencoded') return;
    const data = new FormData(form);
    if (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) {
        if (submitter.name && !submitter.disabled && submitter.type !== 'image')
            data.append(submitter.name, submitter.value);
    }
    const params = new URLSearchParams();
    for (const [name, value] of data.entries()) {
        if (typeof value !== 'string') return;
        params.append(name, value);
    }
    destination.search = params.toString();
    if (!router) return;

    event.preventDefault();
    saveCurrentPosition();
    visit(`${destination.pathname}${destination.search}${destination.hash}`);
}

function isSafeFormReturnTo(value: FormDataEntryValue | null): value is string {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
        return false;
    try {
        const url = new URL(value, window.location.href);
        return (
            url.origin === window.location.origin &&
            !decodeURIComponent(url.pathname).startsWith('//') &&
            !url.pathname.startsWith('/v1/') &&
            !url.pathname.startsWith('/api/') &&
            isInternalApplicationUrl(url)
        );
    } catch {
        return false;
    }
}

function formPostData(form: HTMLFormElement, submitter: HTMLElement | null): FormData {
    const data = new FormData(form);
    if (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) {
        if (submitter.name && !submitter.disabled && submitter.type !== 'image')
            data.append(submitter.name, submitter.value);
    }
    return data;
}

function csrfHeader(data: FormData): Record<string, string> {
    const token = data.get('csrfmiddlewaretoken');
    return typeof token === 'string' && token ? { 'X-CSRFToken': token } : {};
}

function completePendingEngagement(page: ApplicationDocument, content: ParentNode): void {
    const viewerUsername = page.view.header?.viewer?.username;
    if (!viewerUsername) return;
    submitPendingEngagementFormForPage(
        content.querySelectorAll<HTMLFormElement>('form[data-blex-engagement-action]'),
        viewerUsername,
        window.location.href,
        (intent) => {
            if (intent.action === 'subscribe')
                pendingAutomaticSubscribeConfirmation = {
                    username: intent.target.username,
                    returnTo: intent.returnTo,
                    submittedAtPageVersion: committedApplicationPageVersion
                };
        }
    );
}

function completeAutomaticSubscribeConfirmation(
    page: ApplicationDocument,
    content: ParentNode,
    telegramHintShown: boolean
): void {
    const pending = pendingAutomaticSubscribeConfirmation;
    if (!pending || committedApplicationPageVersion <= pending.submittedAtPageVersion) return;
    pendingAutomaticSubscribeConfirmation = null;
    let expected: URL;
    let current: URL;
    try {
        expected = new URL(pending.returnTo, window.location.href);
        current = new URL(page.url, window.location.href);
    } catch {
        return;
    }
    if (expected.pathname !== current.pathname || expected.search !== current.search) return;
    const pressed = Array.from(
        content.querySelectorAll<HTMLFormElement>('form[data-blex-engagement-action="subscribe"]')
    )
        .find((form) => form.dataset.blexEngagementUsername === pending.username)
        ?.querySelector<HTMLButtonElement>('button[aria-pressed]')
        ?.getAttribute('aria-pressed');
    if (pressed !== 'true' || telegramHintShown) return;
    offerSubscriptionConfirmation(pending.username, document.querySelector('.post-action-dock') !== null);
}

function showPostFeedback(form: HTMLFormElement, message: string): void {
    let feedback = form.querySelector<HTMLElement>('[data-blex-post-feedback]');
    if (!feedback) {
        feedback = document.createElement('p');
        feedback.className = 'status error';
        feedback.setAttribute('role', 'alert');
        feedback.setAttribute('aria-live', 'assertive');
        feedback.dataset.blexPostFeedback = '';
        form.prepend(feedback);
    }
    feedback.textContent = message;
}

function formReturnFragment(data: FormData, action: URL, finalUrl: URL): string {
    const returnTo = data.get('returnTo');
    if (isSafeFormReturnTo(returnTo)) {
        const target = new URL(returnTo, window.location.href);
        if (sameRoute(target, finalUrl)) return target.hash;
    }
    return sameRoute(action, finalUrl) ? action.hash : '';
}

async function submitApplicationPost(
    form: HTMLFormElement,
    action: URL,
    data: FormData,
    enctype: string,
    controller: AbortController
): Promise<void> {
    const headers: Record<string, string> = {
        Accept: 'text/html,application/xhtml+xml',
        ...csrfHeader(data)
    };
    let body: FormData | URLSearchParams;
    if (enctype === 'application/x-www-form-urlencoded') {
        const values = new URLSearchParams();
        for (const [name, value] of data.entries()) {
            if (typeof value !== 'string') return;
            values.append(name, value);
        }
        headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
        body = values;
    } else {
        body = data;
    }

    const activeRouter = router;
    if (!activeRouter) return;
    saveCurrentPosition();
    try {
        const response = await fetch(action.href, {
            method: 'POST',
            body,
            headers,
            credentials: 'same-origin',
            mode: 'same-origin',
            redirect: 'follow',
            signal: controller.signal
        });
        const finalUrl = new URL(response.url || action.href, action);
        if (finalUrl.origin !== window.location.origin) {
            showPostFeedback(form, ui('The response page does not belong to this site.'));
            return;
        }
        if (response.status === 204 || response.status === 205) {
            await activeRouter.invalidate();
            await renderLoadedPage(activeRouter);
            return;
        }
        const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
        if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
            showPostFeedback(
                form,
                ui('Could not display the response page. Refresh to check whether your changes were saved.')
            );
            return;
        }
        const markup = await response.text();
        if (controller.signal.aborted) return;
        const parsed = new DOMParser().parseFromString(markup, 'text/html');
        const fragment = formReturnFragment(data, action, finalUrl);
        if (fragment && !finalUrl.hash) finalUrl.hash = fragment;
        const page = readApplicationDocument(parsed, finalUrl.href, shellHydrated);
        if (opensOutsideApplication(response, Boolean(page))) {
            window.location.assign(finalUrl.href);
            return;
        }
        if (!page) {
            showPostFeedback(form, ui('Could not load the response page. Check whether your changes were saved.'));
            return;
        }

        stagedDocuments.set(pageRequestKey(new URL(page.url)), page);
        const currentUrl = new URL(window.location.href);
        if (sameRoute(currentUrl, finalUrl)) {
            if (currentUrl.hash !== finalUrl.hash) visit(finalUrl.pathname + finalUrl.search + finalUrl.hash);
            await activeRouter.invalidate();
            await renderLoadedPage(activeRouter);
        } else {
            visit(finalUrl.pathname + finalUrl.search + finalUrl.hash);
        }
    } catch (error) {
        if (controller.signal.aborted) return;
        console.error('An application form could not be submitted.', error);
        showPostFeedback(
            form,
            ui('Could not confirm the result. Check whether your changes were saved before trying again.')
        );
    }
}

function saveCurrentPosition(): void {
    savePosition(currentHistoryKey);
}

function disposeActivePage(): void {
    routeFeatureGeneration += 1;
    for (const controller of activePostRequests) controller.abort();
    activePostRequests.clear();
    const cleanup = currentPageCleanup;
    currentPageCleanup = null;
    try {
        cleanup?.();
    } catch (error) {
        console.error('A BLEX page feature failed to clean up.', error);
    }
}

const hcaptchaWidgetSelector = '[data-blex-hcaptcha-widget]';

async function mountHcaptcha(
    page: ApplicationDocument,
    content: ParentNode,
    generation: number
): Promise<(() => void) | null> {
    if (!content.querySelector(hcaptchaWidgetSelector)) return null;
    const api = await loadHcaptcha();
    if (generation !== routeFeatureGeneration || currentDocument !== page) return null;
    const mounted: Array<{ element: HTMLElement; widgetId: string }> = [];
    for (const element of content.querySelectorAll<HTMLElement>(hcaptchaWidgetSelector)) {
        if (element.dataset.hcaptchaWidgetId) continue;
        const sitekey = element.dataset.sitekey?.trim();
        if (!sitekey) continue;
        try {
            const widgetId = api.render(element, { sitekey });
            element.dataset.hcaptchaWidgetId = widgetId;
            mounted.push({
                element,
                widgetId
            });
        } catch (error) {
            console.error('The hCaptcha widget could not be rendered.', error);
        }
    }
    if (!mounted.length) return null;
    return () => {
        for (const { element, widgetId } of mounted.reverse()) {
            try {
                api.remove(widgetId);
            } catch {}
            delete element.dataset.hcaptchaWidgetId;
        }
    };
}

async function activateRouteFeatures(
    page: ApplicationDocument,
    content: ParentNode,
    generation: number
): Promise<(() => void) | null> {
    const viewTicket = page.treePage?.viewTicket;
    const stopCounting = viewTicket ? countView(viewTicket) : null;
    let removeCaptcha: (() => void) | null = null;
    try {
        removeCaptcha = await mountHcaptcha(page, content, generation);
    } catch (error) {
        if (generation === routeFeatureGeneration)
            console.error('The hCaptcha widget could not be initialized.', error);
    }
    if (!stopCounting) return removeCaptcha;
    return () => {
        stopCounting();
        removeCaptcha?.();
    };
}

function showWhenLoaded(page: ApplicationDocument, treePage: TreePage): void {
    void treePage
        .load()
        .then(
            async (content) => {
                await treePage.beforeShow?.().catch(() => undefined);
                if (currentDocument !== page || page.view.content !== undefined) return;
                page.view = {
                    ...page.view,
                    html: '',
                    content
                };
                const routeContent = document.getElementById('blex-route-content');
                const hadFocus = routeContent?.contains(document.activeElement) ?? false;
                flushSync(() => showApplicationPage?.(page.view));
                if (hadFocus && !document.getElementById('blex-route-content')?.contains(document.activeElement))
                    focusPageHeading();
            },
            (error: unknown) => {
                if (currentDocument !== page) return;
                console.error('The page could not be loaded.', error);
                const status = document.querySelector('#blex-route-content [data-screen-status="pending"]');
                status?.setAttribute('data-screen-status', 'error');
                status?.setAttribute('data-screen-error', 'bootstrap_error');
            }
        )
        .catch((error: unknown) => {
            if (currentDocument === page) console.error('The page could not be loaded.', error);
        });
}

function commitApplicationPage(page: ApplicationDocument, hash: string): void {
    const initial = !hasCommittedInitialDocument;
    const key = browserHistoryKey();
    const navigated = !initial && key !== currentHistoryKey;
    if (!initial && page === currentDocument) {
        currentHistoryKey = key;
        if (navigated && !(key === 'default' && hash)) restorePagePosition(navigationType, key, hash);
        return;
    }

    const previousUrl = currentDocument?.url ?? page.url;
    const changeType = navigationType;
    committedApplicationPageVersion += 1;
    currentDocument = page;
    currentHistoryKey = key;
    history.scrollRestoration = page.screen ? 'auto' : 'manual';
    applyDocumentState(page, initial);
    const content = document.getElementById('blex-route-content');
    if (content) {
        const { treePage } = page;
        if (treePage && page.view.content === undefined) {
            if (treePage.rendersOnClient) showWhenLoaded(page, treePage);
            else treePage.onLoadFailed?.();
        }
        if (navigated) restorePagePosition(changeType, key, hash);
        const generation = ++routeFeatureGeneration;
        void activateRouteFeatures(page, content, generation).then((cleanup) => {
            if (generation !== routeFeatureGeneration || currentDocument !== page) {
                cleanup?.();
                return;
            }
            currentPageCleanup = cleanup;
            dispatchLifecycle('blex:page-change', {
                from: previousUrl,
                to: page.url,
                navigationType: changeType
            });
            completePendingEngagement(page, content);
            const pageVersion = committedApplicationPageVersion;
            void offerTelegramHint().then((shown) => {
                if (pageVersion === committedApplicationPageVersion && currentDocument === page)
                    completeAutomaticSubscribeConfirmation(page, content, shown);
            });
        });
    }
    hasCommittedInitialDocument = true;
}

async function renderLoadedPage(activeRouter: ApplicationRouter): Promise<void> {
    const { matches } = activeRouter.state;
    const match = matches[matches.length - 1];
    if (match?.status === 'error') {
        window.location.replace(
            match.error instanceof NativeNavigationRequired ? match.error.url : window.location.href
        );
        return;
    }
    const page = match?.status === 'success' ? (match.loaderData as ApplicationDocument | undefined) : undefined;
    if (!page) return;
    const isCurrentPage = () => activeRouter.state.matches[activeRouter.state.matches.length - 1]?.loaderData === page;
    try {
        await activateLocale(normalizeLocale(page.head.lang));
        if (page.view.content !== undefined) await page.treePage?.beforeShow?.();
    } catch {
        if (isCurrentPage()) window.location.assign(page.url);
        return;
    }
    if (!isCurrentPage()) return;
    if (page.head.lang) document.documentElement.lang = page.head.lang;
    flushSync(() => showApplicationPage?.(page.view));
    commitApplicationPage(page, window.location.hash);
}

function ApplicationRoute({ initialPage }: { initialPage: ApplicationDocument }) {
    const [view, setView] = useState(initialPage.view);

    useLayoutEffect(() => {
        showApplicationPage = setView;
        markShellHydrated();
        setView(initialPage.view);
        if (!hasCommittedInitialDocument) commitApplicationPage(initialPage, window.location.hash);
    }, [initialPage]);

    useEffect(() => {
        const updateUnreadCount = (event: Event) => {
            const { unreadCount } = (event as CustomEvent<{ unreadCount: number }>).detail;
            setView((current) =>
                current.header?.viewer
                    ? {
                          ...current,
                          header: { ...current.header, viewer: { ...current.header.viewer, unreadCount } }
                      }
                    : current
            );
        };
        window.addEventListener('blex:notification-read', updateUnreadCount);
        return () => window.removeEventListener('blex:notification-read', updateUnreadCount);
    }, []);

    return (
        <>
            <ApplicationFrame view={view} />
            <ApplicationPrompts />
        </>
    );
}

const rootRoute = createRootRoute();
const applicationRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    loaderDeps: ({ search }) => search,
    shouldReload: ({ cause }) => cause !== 'stay',
    loader: loadApplicationDocument
});

const createApplicationRouter = () =>
    createRouter({
        routeTree: rootRoute.addChildren([applicationRoute]),
        history: applicationHistory(),
        trailingSlash: 'preserve',
        parseSearch: (search) => ({ raw: search }),
        stringifySearch: (search) => (typeof search.raw === 'string' ? search.raw : ''),
        defaultStaleReloadMode: 'blocking',
        defaultGcTime: 0
    });
type ApplicationRouter = ReturnType<typeof createApplicationRouter>;

const appRoot = document.getElementById('blex-application');
const initialDocument = readApplicationDocument(document, window.location.href, shellHydrated);

if (appRoot && initialDocument) {
    history.scrollRestoration = initialDocument.screen ? 'auto' : 'manual';
    const appRouter = createApplicationRouter();
    router = appRouter;
    document.addEventListener('blex:before-reload', (event) => {
        if (warnsBeforeLeaving()) event.preventDefault();
    });
    hydrateTreePageWhenLoaded(initialDocument);
    void activateDocumentLocale()
        .then(() => appRouter.load())
        .then(() => {
            appRouter.history.subscribe(({ location, action }) => {
                navigationType = action.type === 'PUSH' || action.type === 'REPLACE' ? action.type : 'POP';
                if (!appRouter.state.isLoading && staysInActiveScreen(location)) {
                    saveCurrentPosition();
                    queueMicrotask(() => {
                        currentHistoryKey = location.state.__TSR_key ?? browserHistoryKey();
                    });
                    return;
                }
                void appRouter.load().then(() => renderLoadedPage(appRouter));
            });
            document.addEventListener('blex:navigate', dispatchNavigateEvent);
            document.addEventListener('click', handleLoginPromptClick, true);
            document.addEventListener('click', handleDocumentClick);
            document.addEventListener('submit', handleDocumentSubmit);
            installPositionTracking(saveCurrentPosition);
            hydrateRoot(appRoot, <ApplicationRoute initialPage={initialDocument} />, {
                onRecoverableError(error) {
                    console.error('BLEX application hydration recovered from an error.', error);
                }
            });
        })
        .catch((error: unknown) => {
            console.error('BLEX could not start its client, so the page stays as server HTML.', error);
            failShellHydration(error);
        });
} else {
    console.error('BLEX client routing was skipped because the application document marker is missing.');
}
