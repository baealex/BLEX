import { ui } from '../../i18n/public-ui.js';
import { type ComponentType, useEffect, useRef, useState } from 'react';
import { SiteIcon } from '../../appearance/icons.js';
import { normalizeLocale } from '../../i18n/locale';
import type { IntroductionEditorProps } from '../editor/introduction-editor';

const editLinkClass =
    'inline-flex items-center justify-center rounded-lg bg-surface-subtle px-4 py-2 text-sm font-semibold text-content-secondary transition-colors hover:bg-surface-subtle/80 hover:text-content';

type RichEditor = ComponentType<IntroductionEditorProps>;

let richEditorLoad: Promise<RichEditor> | null = null;

function loadRichEditor(): Promise<RichEditor> {
    richEditorLoad ??= import('../../screen-runtime')
        .then(({ loadIntroductionEditor }) => loadIntroductionEditor(normalizeLocale(document.documentElement.lang)))
        .catch((error: unknown) => {
            richEditorLoad = null;
            throw error;
        });
    return richEditorLoad;
}

function LoadedEditor({
    Editor,
    html,
    onChange,
    onError
}: {
    Editor: RichEditor;
    html: string;
    onChange: (html: string) => void;
    onError: (message: string) => void;
}) {
    return (
        <Editor
            html={html}
            locale={document.documentElement.lang}
            label={ui('Bio')}
            placeholder={ui('Write your introduction')}
            uploadFailed={ui('Could not upload the file.')}
            onChange={onChange}
            onError={onError}
        />
    );
}

function useRichEditor(active: boolean) {
    const [editor, setEditor] = useState<RichEditor | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!active || editor) return;
        let current = true;
        setFailed(false);
        loadRichEditor().then(
            (loaded) => {
                if (current) setEditor(() => loaded);
            },
            () => {
                if (current) setFailed(true);
            }
        );
        return () => {
            current = false;
        };
    }, [active, editor, attempt]);

    return { editor, failed, retry: () => setAttempt((value) => value + 1) };
}

function EditorStatus({ failed, retry }: { failed: boolean; retry: () => void }) {
    if (!failed) return <p className="text-sm text-content-hint">{ui('Loading the editor...')}</p>;
    return (
        <p role="alert" className="text-sm text-danger">
            {ui('Could not load the editor.')}
            <button type="button" className="ml-2 font-semibold underline" onClick={retry}>
                {ui('Try again')}
            </button>
        </p>
    );
}

async function saveAbout(url: string, html: string) {
    const token = /(?:^|; )csrftoken=([^;]+)/.exec(document.cookie)?.[1] ?? '';
    try {
        const response = await fetch(url, {
            method: 'POST',
            body: new URLSearchParams({ aboutHtml: html }),
            headers: {
                'X-CSRFToken': token,
                Accept: 'application/json'
            }
        });
        const data = (await response.json().catch(() => ({}))) as {
            status?: string;
            message?: string;
            aboutHtml?: string;
        };
        if (response.ok && data.status === 'success')
            return {
                ok: true as const,
                message: data.message ?? ui('Introduction saved.'),
                html: data.aboutHtml ?? ''
            };
        return {
            ok: false as const,
            message: data.message ?? ui('Could not save your introduction.')
        };
    } catch {
        return {
            ok: false as const,
            message: ui('Could not save because of a network error.')
        };
    }
}

export function AboutEditor({ aboutHtml, editPath }: { aboutHtml: string; editPath: string }) {
    const draft = useRef(aboutHtml);
    const [html, setHtml] = useState(aboutHtml);
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
    const { editor: Editor, failed, retry } = useRichEditor(editing);
    const hasContent = Boolean(html);

    const save = () => {
        setSaving(true);
        void saveAbout(editPath, draft.current)
            .then((result) => {
                setNotice({ text: result.message, failed: !result.ok });
                if (!result.ok) return;
                setHtml(result.html.trim() ? result.html : '');
                setEditing(false);
            })
            .finally(() => setSaving(false));
    };

    const editLink = (label: string) => (
        <a
            href={editPath}
            data-about-edit=""
            className={editLinkClass}
            onClick={(event) => {
                event.preventDefault();
                draft.current = html;
                setNotice(null);
                setEditing(true);
            }}
        >
            <SiteIcon name="edit" className="mr-2" />
            {label}
        </a>
    );

    return (
        <>
            <p
                data-about-message=""
                hidden={!notice?.text}
                className={`mb-4 text-sm${notice ? (notice.failed ? ' text-danger' : ' text-success') : ''}`}
            >
                {notice?.text}
            </p>
            <div
                data-about-content=""
                hidden={editing || !hasContent}
                className="prose blog-post-content"
                dangerouslySetInnerHTML={{ __html: html }}
            />
            <div
                data-about-empty=""
                hidden={editing || hasContent}
                className="rounded-2xl border border-dashed border-line bg-surface px-5 py-6"
            >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="min-w-0 text-sm font-semibold text-content">{ui('No introduction yet')}</p>
                    {editLink(ui('Write an introduction'))}
                </div>
            </div>
            <div data-about-actions="" hidden={editing || !hasContent} className="mt-6">
                {editLink(ui('Edit introduction'))}
            </div>
            <div data-about-form="" hidden={!editing} className="rounded-2xl border border-line bg-surface p-4">
                {editing &&
                    (Editor ? (
                        <LoadedEditor
                            Editor={Editor}
                            html={html}
                            onChange={(value) => {
                                draft.current = value;
                            }}
                            onError={(text) => setNotice({ text, failed: true })}
                        />
                    ) : (
                        <EditorStatus failed={failed} retry={retry} />
                    ))}
                <div className="mt-4 flex justify-end gap-2">
                    <button
                        type="button"
                        data-about-cancel=""
                        disabled={saving}
                        onClick={() => {
                            setNotice(null);
                            setEditing(false);
                        }}
                        className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-content-secondary transition-colors hover:bg-surface-subtle hover:text-content disabled:opacity-50"
                    >
                        {ui('Cancel')}
                    </button>
                    <button
                        type="button"
                        data-about-save=""
                        disabled={saving || !Editor}
                        onClick={save}
                        className="inline-flex items-center justify-center rounded-lg bg-action px-4 py-2 text-sm font-semibold text-content-inverted transition-colors hover:bg-action-hover disabled:opacity-50"
                    >
                        {saving ? ui('Saving...') : ui('Save')}
                    </button>
                </div>
            </div>
        </>
    );
}

export function AboutPageEditor({
    aboutHtml,
    saveUrl,
    returnPath
}: {
    aboutHtml: string;
    saveUrl: string;
    returnPath: string;
}) {
    const draft = useRef(aboutHtml);
    const [mounted, setMounted] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');
    const { editor: Editor, failed, retry } = useRichEditor(mounted);

    useEffect(() => setMounted(true), []);

    const save = () => {
        setSaving(true);
        void saveAbout(saveUrl, draft.current)
            .then((result) => {
                setMessage(result.message);
                if (result.ok) location.replace(returnPath);
            })
            .finally(() => setSaving(false));
    };

    return (
        <>
            <div
                data-about-preview=""
                hidden={Boolean(Editor)}
                className="prose blog-post-content min-h-64 rounded-lg border border-line p-4"
                dangerouslySetInnerHTML={{ __html: aboutHtml }}
            />
            {Editor ? (
                <div className="min-h-64 rounded-lg border border-line p-4">
                    <LoadedEditor
                        Editor={Editor}
                        html={aboutHtml}
                        onChange={(value) => {
                            draft.current = value;
                        }}
                        onError={setMessage}
                    />
                </div>
            ) : (
                <div className="mt-3">
                    <EditorStatus failed={failed} retry={retry} />
                </div>
            )}
            <button
                type="button"
                data-about-save=""
                disabled={saving || !Editor}
                onClick={save}
                className="mt-4 rounded-lg bg-action px-6 py-3 text-content-inverted hover:bg-action-hover disabled:opacity-50"
            >
                {saving ? ui('Saving...') : ui('Save')}
            </button>
            <div data-about-message="" hidden={!message} className="mt-4 text-sm">
                {message}
            </div>
        </>
    );
}
