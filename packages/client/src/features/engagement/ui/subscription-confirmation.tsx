import { ui } from '../../../i18n/public-ui.js';
import IconX from '@tabler/icons-react/icons/IconX';
import { useEffect } from 'react';
import { ENTRANCE_DURATION, INTERACTION_DURATION } from '../../../ui/lib/designTokens';

const pressable = `transition-colors ${INTERACTION_DURATION} active:scale-95`;

export interface SubscriptionConfirmationProps {
    username: string;
    raised: boolean;
    onClose: () => void;
}

export function SubscriptionConfirmation({ username, raised, onClose }: SubscriptionConfirmationProps) {
    useEffect(() => {
        const timeout = window.setTimeout(onClose, 5000);
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.clearTimeout(timeout);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [onClose]);

    return (
        <div
            className="pointer-events-none fixed inset-x-0 z-40 flex justify-end px-4 sm:px-6"
            style={{ bottom: `calc(${raised ? '112px' : '24px'} + env(safe-area-inset-bottom))` }}
        >
            <aside
                role="status"
                aria-live="polite"
                className={`pointer-events-auto relative w-full max-w-[352px] rounded-2xl border border-line bg-surface-elevated p-4 pr-12 text-sm font-semibold text-content shadow-floating animate-in fade-in-0 ${ENTRANCE_DURATION}`}
            >
                {ui('Subscribed to @{value0}.', { value0: username })}
                <button
                    type="button"
                    aria-label={ui('Close')}
                    onClick={onClose}
                    className={`absolute right-1.5 top-1.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-content-hint hover:bg-surface-subtle hover:text-content ${pressable} [@media(pointer:fine)]:min-h-8 [@media(pointer:fine)]:min-w-8`}
                >
                    <IconX className="h-4 w-4" aria-hidden="true" />
                </button>
            </aside>
        </div>
    );
}
