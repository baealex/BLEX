import { handyCookie } from '@baejino/handy';

export const getCsrfToken = (): string => {
    if (typeof document === 'undefined') return '';
    return (
        handyCookie.get('csrftoken') ||
        document.querySelector<HTMLInputElement>('[name=csrfmiddlewaretoken]')?.value ||
        ''
    );
};
