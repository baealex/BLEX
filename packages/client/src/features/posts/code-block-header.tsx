import IconCheck from '@tabler/icons-react/icons/IconCheck';
import IconCopy from '@tabler/icons-react/icons/IconCopy';
import { useEffect, useRef, useState } from 'react';
import { ui } from '../../i18n/public-ui.js';

const COPIED_RESET_MS = 2000;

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
    const CopyIcon = copyStatus === 'copied' ? IconCheck : IconCopy;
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
                    <CopyIcon size={16} aria-hidden="true" />
                </button>
            </div>
        </>
    );
}
