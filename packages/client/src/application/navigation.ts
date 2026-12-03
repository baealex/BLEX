export interface NavigateOptions {
    replace?: boolean;
}

export interface BlexNavigateDetail {
    to: string;
    replace: boolean;
}

export function opensOutsideApplication(
    response: Pick<Response, 'ok' | 'redirected'>,
    isApplicationPage: boolean
): boolean {
    return response.ok && response.redirected && !isApplicationPage;
}

export function navigateTo(to: string, options: NavigateOptions = {}): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    let destination: URL;
    try {
        destination = new URL(to, window.location.href);
    } catch {
        return;
    }
    if (!['http:', 'https:'].includes(destination.protocol)) return;

    const detail: BlexNavigateDetail = {
        to: destination.href,
        replace: options.replace === true
    };
    const event = new CustomEvent<BlexNavigateDetail>('blex:navigate', {
        bubbles: true,
        cancelable: true,
        detail
    });
    document.dispatchEvent(event);
    if (event.defaultPrevented) return;

    if (detail.replace) window.location.replace(destination.href);
    else window.location.assign(destination.href);
}

export function sameRoute(left: URL, right: URL): boolean {
    return left.origin === right.origin && left.pathname === right.pathname && left.search === right.search;
}

const excludedFileExtension =
    /\.(?:css|m?js|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|pdf|zip|gz|mp3|mp4|webm|json|txt|xml|webmanifest|md)$/i;

export function isInternalApplicationUrl(url: URL): boolean {
    if (url.origin !== window.location.origin || !['http:', 'https:'].includes(url.protocol)) return false;
    if (/^\/(?:assets|resources|images|media|api|docs)(?:\/|$)/i.test(url.pathname)) return false;
    if (excludedFileExtension.test(url.pathname)) return false;
    if (/^\/login\/(?:start|callback)(?:\/|$)/i.test(url.pathname) || /^\/oauth(?:\/|$)/i.test(url.pathname))
        return false;
    return true;
}

export function shouldLeaveLinkNative(anchor: HTMLAnchorElement): boolean {
    if (
        anchor.hasAttribute('download') ||
        anchor.hasAttribute('data-no-spa') ||
        anchor.hasAttribute('data-blex-native-navigation')
    )
        return true;
    const target = anchor.getAttribute('target');
    if (target && target.toLowerCase() !== '_self') return true;
    if (anchor.relList.contains('external')) return true;
    return false;
}

export function clickedLink(event: MouseEvent): HTMLAnchorElement | null {
    if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
    )
        return null;
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    return anchor && !anchor.isContentEditable ? anchor : null;
}
