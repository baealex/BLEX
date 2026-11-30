import type { Messages } from '@lingui/core';
import { activateLocale, i18n } from '.';
import type { AppLocale } from './locale';

const screenCatalogLoaders: Record<AppLocale, () => Promise<{ messages: Messages }>> = {
    en: () => import('../locales/en/messages.po?lingui'),
    ko: () => import('../locales/ko/messages.po?lingui')
};

const mergedMessages = new Map<AppLocale, Messages>();

const reportingFailure = <T>(loading: Promise<T>): Promise<T> =>
    loading.catch((error: unknown) => {
        document.dispatchEvent(new Event('blex:catalog-failed'));
        throw error;
    });

export const loadScreenCatalog = (locale: AppLocale): Promise<unknown> =>
    reportingFailure(screenCatalogLoaders[locale]());

export const activateScreenLocale = (locale: AppLocale): Promise<void> =>
    reportingFailure(
        Promise.all([activateLocale(locale), screenCatalogLoaders[locale]()]).then(([, { messages }]) => {
            if (i18n.locale === locale && i18n.messages === mergedMessages.get(locale)) return;
            i18n.load(locale, messages);
            if (i18n.locale === locale) mergedMessages.set(locale, i18n.messages);
        })
    );
