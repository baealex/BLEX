import type { ReactNode } from 'react';
import { readSignupPageData, type SignupPageData } from './form-page-data';
import { AuthPanel, type AuthFrameProps } from './panel.js';
import { serverFooter } from './server-footer';
import { SignupForm } from './signup-form.js';

function SignupPanel(props: AuthFrameProps) {
    return <AuthPanel id="signup-title" {...props} />;
}

export function SignupPage({ data, footer }: { data: SignupPageData; footer: ReactNode }) {
    const next = new URLSearchParams(data.query).get('next') || '/';
    return (
        <>
            <main className="flex min-h-[calc(100vh-168px)] justify-center px-4 py-16 md:px-6">
                <SignupForm
                    csrfToken={data.csrfToken}
                    next={next}
                    providers={data.providers}
                    captchaSiteKey={data.captchaSiteKey}
                    showPasswordForm={data.showPasswordForm}
                    siteName={data.siteName}
                    invite={data.invite}
                    error={data.error}
                    Frame={SignupPanel}
                />
            </main>
            {footer}
        </>
    );
}

export function mountPage(value: unknown, content: Element) {
    const data = readSignupPageData(value);
    if (!data) throw new Error('The sign-up form data is invalid, so the form stays as server HTML.');
    return <SignupPage data={data} footer={serverFooter(content)} />;
}
