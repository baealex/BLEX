import type { ApplicationDocument } from './page-document.js';

interface HeadLink {
    attributes: Array<[string, string]>;
}

interface HeadStyle {
    text: string;
    nonce?: string;
}

interface HeadMeta {
    attributes: Array<[string, string]>;
}

interface HeadScript {
    attributes: Array<[string, string]>;
    text: string;
}

export interface PageHead {
    title: string;
    lang: string;
    metas: HeadMeta[];
    links: HeadLink[];
    styles: HeadStyle[];
    scripts: HeadScript[];
}

const routeHeadAttribute = 'data-blex-route-head';

function attributesOf(element: Element, exclude: ReadonlySet<string> = new Set()): Array<[string, string]> {
    return Array.from(element.attributes)
        .filter(
            (attribute) => !exclude.has(attribute.name.toLowerCase()) && !attribute.name.toLowerCase().startsWith('on')
        )
        .map((attribute) => [attribute.name, attribute.value]);
}

function normalizedLinkAttributes(element: HTMLLinkElement, pageUrl: URL): Array<[string, string]> {
    const attributes = attributesOf(element, new Set([routeHeadAttribute]));
    const href = element.getAttribute('href');
    if (href) {
        const absolute = new URL(href, pageUrl);
        const index = attributes.findIndex(([name]) => name.toLowerCase() === 'href');
        if (index >= 0) attributes[index] = ['href', absolute.href];
    }
    return attributes;
}

export function collectHead(source: Document, pageUrl: URL): PageHead {
    const metas = Array.from(source.head.querySelectorAll<HTMLMetaElement>('meta[name], meta[property]'))
        .filter((meta) => meta.name.toLowerCase() !== 'blex-application' && meta.name.toLowerCase() !== 'viewport')
        .map((meta) => ({ attributes: attributesOf(meta, new Set([routeHeadAttribute])) }));
    const links = Array.from(source.head.querySelectorAll<HTMLLinkElement>('link[rel]'))
        .filter((link) => {
            if (link.hasAttribute('data-blex-theme')) return false;
            const rel = new Set(link.rel.toLowerCase().split(/\s+/));
            return (
                rel.has('stylesheet') ||
                rel.has('canonical') ||
                rel.has('alternate') ||
                rel.has('icon') ||
                rel.has('apple-touch-icon') ||
                rel.has('mask-icon')
            );
        })
        .map((link) => ({ attributes: normalizedLinkAttributes(link, pageUrl) }));
    const styles = Array.from(source.head.querySelectorAll<HTMLStyleElement>('style')).map((style) => ({
        text: style.textContent ?? '',
        nonce: style.nonce || undefined
    }));
    const scripts = Array.from(
        source.head.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]')
    ).map((script) => ({
        attributes: attributesOf(script, new Set(['src', routeHeadAttribute])),
        text: script.textContent ?? ''
    }));
    return {
        title: source.title,
        lang: source.documentElement.lang,
        metas,
        links,
        styles,
        scripts
    };
}

export function bodyAttributes(source: Document): Array<[string, string]> {
    return source.body ? attributesOf(source.body) : [];
}

function markExistingRouteHead(): void {
    const selectors = [
        'link[rel~="stylesheet"]:not([data-blex-theme])',
        'link[rel~="canonical"]',
        'link[rel~="alternate"]',
        'link[rel~="icon"]',
        'link[rel~="apple-touch-icon"]',
        'link[rel~="mask-icon"]',
        'meta[name]:not([name="blex-application"]):not([name="viewport"])',
        'meta[property]',
        'style',
        'script[type="application/ld+json"]'
    ];
    for (const element of document.head.querySelectorAll(selectors.join(',')))
        element.setAttribute(routeHeadAttribute, '');
}

function stylesheetHref(link: HeadLink): string | null {
    const attributes = new Map(link.attributes.map(([name, value]) => [name.toLowerCase(), value]));
    return attributes.get('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')
        ? (attributes.get('href') ?? null)
        : null;
}

function createHeadLink(link: HeadLink): HTMLLinkElement {
    const node = document.createElement('link');
    for (const [name, value] of link.attributes) node.setAttribute(name, value);
    node.setAttribute(routeHeadAttribute, '');
    return node;
}

export async function loadPageStylesheets(page: ApplicationDocument): Promise<void> {
    const present = new Set(
        Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')).map((link) => link.href)
    );
    const loading = page.head.links
        .filter((link) => {
            const href = stylesheetHref(link);
            return href !== null && !present.has(href);
        })
        .map(
            (link) =>
                new Promise<void>((resolve) => {
                    const node = createHeadLink(link);
                    node.addEventListener('load', () => resolve(), { once: true });
                    node.addEventListener('error', () => resolve(), { once: true });
                    document.head.append(node);
                })
        );
    if (!loading.length) return;
    await Promise.race([Promise.all(loading), new Promise((resolve) => window.setTimeout(resolve, 3000))]);
}

function appendRouteHead(head: PageHead): void {
    const nextStylesheets = new Set(head.links.map(stylesheetHref));
    const keptStylesheets = new Set<string>();
    for (const node of document.head.querySelectorAll(`[${routeHeadAttribute}]`)) {
        if (
            node instanceof HTMLLinkElement &&
            node.relList.contains('stylesheet') &&
            nextStylesheets.has(node.href) &&
            !keptStylesheets.has(node.href)
        ) {
            keptStylesheets.add(node.href);
            continue;
        }
        node.remove();
    }
    for (const meta of head.metas) {
        const node = document.createElement('meta');
        for (const [name, value] of meta.attributes) node.setAttribute(name, value);
        node.setAttribute(routeHeadAttribute, '');
        document.head.append(node);
    }
    for (const link of head.links) {
        const href = stylesheetHref(link);
        if (href === null || !keptStylesheets.has(href)) document.head.append(createHeadLink(link));
    }
    for (const style of head.styles) {
        const node = document.createElement('style');
        if (style.nonce) node.nonce = style.nonce;
        node.textContent = style.text;
        node.setAttribute(routeHeadAttribute, '');
        document.head.append(node);
    }
    for (const script of head.scripts) {
        const node = document.createElement('script');
        for (const [name, value] of script.attributes) node.setAttribute(name, value);
        node.type = 'application/ld+json';
        node.textContent = script.text;
        node.setAttribute(routeHeadAttribute, '');
        document.head.append(node);
    }
}

export function applyDocumentState(page: ApplicationDocument, initial: boolean): void {
    document.title = page.head.title;
    if (page.head.lang) document.documentElement.lang = page.head.lang;
    const allowed = /^(?:class|style|id|dir|lang|hidden|data-[a-z0-9_.:-]+|aria-[a-z0-9_.:-]+)$/i;
    const preserve = new Set(['data-theme', 'data-theme-preference']);
    const nextAttributes = new Map(page.bodyAttributes.filter(([name]) => allowed.test(name)));
    for (const attribute of Array.from(document.body.attributes)) {
        if (!preserve.has(attribute.name) && !nextAttributes.has(attribute.name))
            document.body.removeAttribute(attribute.name);
    }
    for (const [name, value] of nextAttributes) document.body.setAttribute(name, value);
    if (initial) markExistingRouteHead();
    else appendRouteHead(page.head);
}
