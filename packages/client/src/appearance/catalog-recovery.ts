const RELOAD_KEY = 'blex:catalog-reload';
const RELOAD_INTERVAL = 60_000;

export function reloadAfterCatalogFailure(): void {
    if (!document.dispatchEvent(new Event('blex:before-reload', { cancelable: true }))) return;
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if ([...fields].some((field) => field.value !== field.defaultValue)) return;
    try {
        if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY)) < RELOAD_INTERVAL) return;
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {
        return;
    }
    window.location.reload();
}
