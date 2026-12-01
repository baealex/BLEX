import { I18nProvider } from '@lingui/react';
import { i18n } from '~/i18n';
import { TiptapEditor } from './tiptap/tiptap-editor';

export interface IntroductionEditorProps {
    html: string;
    locale: string;
    label: string;
    placeholder: string;
    uploadFailed: string;
    onChange: (html: string) => void;
    onError: (message: string) => void;
}

const uploadImage = async (file: File, failed: string): Promise<string> => {
    const token = /(?:^|; )csrftoken=([^;]+)/.exec(document.cookie)?.[1] ?? '';
    const body = new FormData();
    body.append('image', file);
    const response = await fetch('/v1/image', { method: 'POST', body, headers: { 'X-CSRFToken': token } }).catch(
        () => null
    );
    const data = (await response?.json().catch(() => null)) as {
        status?: string;
        errorMessage?: string;
        body?: { url?: unknown };
    } | null;
    if (data?.status === 'DONE' && typeof data.body?.url === 'string') return data.body.url;
    throw new Error(data?.errorMessage || failed);
};

export default function IntroductionEditor({
    html,
    locale,
    label,
    placeholder,
    uploadFailed,
    onChange,
    onError
}: IntroductionEditorProps) {
    return (
        <I18nProvider i18n={i18n}>
            <TiptapEditor
                name="aboutHtml"
                content={html}
                locale={locale}
                ariaLabel={label}
                contentClassName="prose blog-post-content"
                placeholder={placeholder}
                onChange={onChange}
                onImageUpload={(file) => uploadImage(file, uploadFailed)}
                onImageUploadError={onError}
                showTemplates={false}
            />
        </I18nProvider>
    );
}
