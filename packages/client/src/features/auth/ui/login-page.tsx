import { getDocumentLocale } from '../../../i18n/locale.js';
import type { ReactNode } from 'react';
import { LoginForm } from './login-form.js';
import { type LoginPageData, readLoginPageData } from './login-page-data';
import { AuthPanel, type AuthFrameProps } from './panel.js';
import { serverFooter } from './server-footer';

function LoginPanel(props: AuthFrameProps) {
    return <AuthPanel id="blex-login-title" {...props} />;
}

export function LoginPage({ data, footer }: { data: LoginPageData; footer: ReactNode }) {
    return (
        <>
            <main
                className="flex min-h-[calc(100svh-168px)] justify-center px-4 py-16 md:px-6"
                lang={getDocumentLocale()}
            >
                <LoginForm model={data} Frame={LoginPanel} />
            </main>
            {footer}
        </>
    );
}

export function mountPage(value: unknown, content: Element) {
    const data = readLoginPageData(value);
    if (!data) throw new Error('The sign-in form data is invalid, so the form stays as server HTML.');
    return <LoginPage data={data} footer={serverFooter(content)} />;
}
