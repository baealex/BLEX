import { activateDocumentLocale } from '../../i18n';
import { ui } from '../../i18n/public-ui.js';

export function showAboutLoadError(): void {
    const message = document.querySelector<HTMLElement>('[data-about-page] > [data-about-message]');
    if (!message) return;
    const render = () => {
        const status = document.createElement('span');
        status.textContent = ui('Could not load the editor.');
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'ml-2 font-semibold underline';
        retry.textContent = ui('Try again');
        retry.addEventListener('click', () => location.reload());
        message.setAttribute('role', 'alert');
        message.classList.add('text-danger');
        message.replaceChildren(status, retry);
        message.hidden = false;
    };
    void activateDocumentLocale().then(render, render);
}
