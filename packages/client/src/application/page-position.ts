import { isRecord } from './route-data.js';

export interface PageChangeDetail {
    from: string;
    to: string;
    navigationType: 'POP' | 'PUSH' | 'REPLACE';
}

interface PagePosition {
    x: number;
    y: number;
    focusId: string;
}

const scrollStoragePrefix = 'blex-route-position:';

function readPosition(key: string): PagePosition | null {
    try {
        const value: unknown = JSON.parse(sessionStorage.getItem(`${scrollStoragePrefix}${key}`) ?? 'null');
        if (
            !isRecord(value) ||
            typeof value.x !== 'number' ||
            typeof value.y !== 'number' ||
            typeof value.focusId !== 'string'
        )
            return null;
        return {
            x: value.x,
            y: value.y,
            focusId: value.focusId
        };
    } catch {
        return null;
    }
}

export function savePosition(key: string): void {
    const focused = document.activeElement;
    const focusId = focused instanceof HTMLElement ? focused.id : '';
    const value: PagePosition = {
        x: window.scrollX,
        y: window.scrollY,
        focusId
    };
    try {
        sessionStorage.setItem(`${scrollStoragePrefix}${key}`, JSON.stringify(value));
    } catch {}
}

export function installPositionTracking(saveCurrentPosition: () => void): void {
    let frame: number | undefined;
    const update = () => {
        if (frame !== undefined) return;
        frame = window.requestAnimationFrame(() => {
            frame = undefined;
            saveCurrentPosition();
        });
    };
    const beforePop = () => {
        if (frame !== undefined) window.cancelAnimationFrame(frame);
        frame = undefined;
        saveCurrentPosition();
    };
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('popstate', beforePop);
}

export function restorePagePosition(type: PageChangeDetail['navigationType'], locationKey: string, hash: string): void {
    const saved = type === 'POP' ? readPosition(locationKey) : null;
    if (saved) {
        window.scrollTo({
            left: saved.x,
            top: saved.y,
            behavior: 'instant'
        });
        const target = saved.focusId ? document.getElementById(saved.focusId) : null;
        if (target instanceof HTMLElement) focusWithoutScroll(target);
        return;
    }

    if (hash) {
        let id = hash.slice(1);
        try {
            id = decodeURIComponent(id);
        } catch {}
        const target = document.getElementById(id);
        if (target) {
            target.scrollIntoView({
                block: 'start',
                behavior: 'instant'
            });
            if (target instanceof HTMLElement) focusWithoutScroll(target);
            return;
        }
    }
    window.scrollTo({
        left: 0,
        top: 0,
        behavior: 'instant'
    });
    focusPageHeading();
}

export function focusPageHeading(): void {
    const heading = document.querySelector<HTMLElement>(
        '#blex-route-content h1, #blex-route-content [data-page-title], #blex-route-content main'
    );
    if (heading) focusWithoutScroll(heading);
}

function focusWithoutScroll(element: HTMLElement): void {
    if (!element.hasAttribute('tabindex') && !/^(?:A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) {
        element.tabIndex = -1;
        element.dataset.blexRouteFocus = '';
    }
    try {
        element.focus({ preventScroll: true });
    } catch {
        element.focus();
    }
}

export function browserHistoryKey(): string {
    const state: unknown = window.history.state;
    return isRecord(state) && typeof state.__TSR_key === 'string' ? state.__TSR_key : 'default';
}
