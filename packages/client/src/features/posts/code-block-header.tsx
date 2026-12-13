import { useEffect, useRef, useState } from 'react';
import { ui } from '../../i18n/public-ui.js';

const COPIED_RESET_MS = 2000;
const copyPath =
    'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z';
const checkPath = 'M5 13l4 4L19 7';

export function CodeBlockHeader({ code, label }: { code: HTMLElement; label: string }) {
    const [copyStatus, setCopyStatus] = useState<'copied' | 'failed' | null>(null);
    const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

    useEffect(() => () => clearTimeout(reset.current), []);

    const showStatus = (status: 'copied' | 'failed') => {
        setCopyStatus(status);
        clearTimeout(reset.current);
        reset.current = setTimeout(() => setCopyStatus(null), COPIED_RESET_MS);
    };

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(code.textContent ?? '');
        } catch (error) {
            console.error('Could not copy the code.', error);
            showStatus('failed');
            return;
        }
        showStatus('copied');
    };

    const copyLabel = ui('Copy code');
    const statusMessage =
        copyStatus === 'copied' ? ui('Copied!') : copyStatus === 'failed' ? ui('Could not copy.') : '';

    return (
        <>
            <span className="code-language">{label}</span>
            <div className="code-copy-controls">
                <span className="code-copy-status" role="status" aria-live="polite" aria-atomic="true">
                    {statusMessage}
                </span>
                <button
                    type="button"
                    className="code-copy-button"
                    title={copyStatus === 'copied' ? ui('Copied!') : copyLabel}
                    aria-label={copyLabel}
                    onClick={() => void copy()}
                >
                    <svg
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                    >
                        <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="2"
                            d={copyStatus === 'copied' ? checkPath : copyPath}
                        />
                    </svg>
                </button>
            </div>
        </>
    );
}
