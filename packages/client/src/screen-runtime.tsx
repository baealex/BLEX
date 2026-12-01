import { type ComponentType, type ReactNode, StrictMode, Suspense, useEffect, useState } from 'react';
import { I18nProvider } from '@lingui/react';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { ScreenFailureMessage, ScreenPage } from './application/screen-page';
import ErrorBoundary from './components/ErrorBoundary';
import { parseScreen, parseScreenPage, type Screen } from './components/screen-props';
import { i18n } from './i18n';
import { type AppLocale, setDocumentTimeZone } from './i18n/locale';
import { activateScreenLocale, loadScreenCatalog } from './i18n/screen-catalog';
import { createQueryClient, createSessionStoragePersister, shouldPersistQuery } from './lib/query-client';
import type { IntroductionEditorProps } from './features/editor/introduction-editor';

export async function prepareScreen(value: unknown, locale: AppLocale): Promise<void> {
    const data = parseScreenPage(value);
    if (data) setDocumentTimeZone(data.timeZone);
    await activateScreenLocale(locale);
}

async function loadScreenElement(screen: Screen): Promise<ReactNode> {
    switch (screen.name) {
        case 'SearchPage': {
            const { default: SearchPage } = await import('./features/search');
            return <SearchPage {...screen.props} />;
        }
        case 'Signup': {
            const { default: Signup } = await import('./features/auth/signup');
            return <Signup {...screen.props} />;
        }
        case 'PostEditor': {
            const { default: PostEditor } = await import('./features/editor');
            return <PostEditor {...screen.props} />;
        }
        case 'SettingsApp': {
            const { default: SettingsApp } = await import('./features/settings');
            return <SettingsApp {...screen.props} />;
        }
    }
}

const MountNotifier = ({ onMounted }: { onMounted: () => void }) => {
    useEffect(onMounted, [onMounted]);
    return null;
};

function ScreenHost({ name, children }: { name: string; children: ReactNode }) {
    const [status, setStatus] = useState<'loading' | 'mounted' | 'error'>('loading');
    return (
        <div
            data-screen={name}
            data-screen-status={status}
            data-screen-error={status === 'error' ? 'render_error' : undefined}
        >
            <StrictMode>
                <ErrorBoundary fallback={<ScreenFailureMessage />} onError={() => setStatus('error')}>
                    <Suspense>
                        {children}
                        <MountNotifier
                            onMounted={() => setStatus((current) => (current === 'error' ? current : 'mounted'))}
                        />
                    </Suspense>
                </ErrorBoundary>
            </StrictMode>
        </div>
    );
}

const ScreenFailure = ({ name }: { name: string }) => (
    <div data-screen={name} data-screen-status="error" data-screen-error="bootstrap_error">
        <ScreenFailureMessage />
    </div>
);

export async function loadIntroductionEditor(locale: AppLocale): Promise<ComponentType<IntroductionEditorProps>> {
    const [{ IntroductionEditor }] = await Promise.all([import('./features/editor'), activateScreenLocale(locale)]);
    return IntroductionEditor;
}

export async function loadScreen(value: unknown, locale: AppLocale): Promise<ReactNode> {
    const data = parseScreenPage(value);
    if (!data) {
        return (
            <main className="min-h-[calc(100vh-168px)]">
                <ScreenFailure name="Screen" />
            </main>
        );
    }
    const { name } = data.screen;
    const screen = parseScreen(name, data.screen.props);
    let content: ReactNode = <ScreenFailure name={name} />;
    if (screen) {
        try {
            const [element] = await Promise.all([
                loadScreenElement(screen).catch((error: unknown) => {
                    document.dispatchEvent(new Event('blex:catalog-failed'));
                    throw error;
                }),
                loadScreenCatalog(locale)
            ]);
            content = (
                <ScreenHost name={name}>
                    <I18nProvider i18n={i18n}>
                        <PersistQueryClientProvider
                            client={createQueryClient()}
                            persistOptions={{
                                persister: createSessionStoragePersister(data.viewer?.username),
                                maxAge: 1000 * 60 * 60 * 24,
                                dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery }
                            }}
                        >
                            {element}
                        </PersistQueryClientProvider>
                    </I18nProvider>
                </ScreenHost>
            );
        } catch (error) {
            console.error(`The ${name} screen could not be loaded.`, error);
        }
    }
    return <ScreenPage data={data}>{content}</ScreenPage>;
}
