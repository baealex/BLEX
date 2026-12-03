import { ui } from '../../../i18n/public-ui.js';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import { isMentionQuery, isMentionStart } from './comment-model.js';

const fieldClass =
    'w-full resize-none rounded-xl border border-line bg-surface p-5 text-sm leading-relaxed placeholder-content-hint transition-all duration-150 focus:border-content-hint focus:outline-hidden focus:ring-1 focus:ring-content-hint';
const primaryButton =
    'rounded-lg bg-action px-6 py-2.5 text-sm font-semibold text-content-inverted shadow-sm transition-all duration-150 hover:bg-action-hover hover:shadow-md disabled:cursor-not-allowed disabled:bg-line disabled:text-content-hint';
export const secondaryButton =
    'rounded-lg px-5 py-2.5 text-sm font-semibold text-content transition-all duration-150 hover:bg-surface-subtle disabled:opacity-50';

function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
    useEffect(() => {
        const field = ref.current;
        if (!field) return;
        field.style.height = 'auto';
        field.style.height = `${field.scrollHeight}px`;
    }, [ref, value]);
}

export function CommentForm({
    value,
    onChange,
    onSubmit,
    isSubmitting,
    hydrated,
    mentionableUsers,
    onCancel,
    fieldRef,
    focusOnMount = false,
    nativeForm,
    placeholder = ui('Write a comment…'),
    submitLabel = ui('Write a comment'),
    submittingLabel = ui('Writing…'),
    fieldLabel = ui('Comment content')
}: {
    value: string;
    onChange: (text: string) => void;
    onSubmit: () => void;
    isSubmitting: boolean;
    hydrated: boolean;
    mentionableUsers: string[];
    onCancel?: () => void;
    fieldRef?: RefObject<HTMLTextAreaElement | null>;
    focusOnMount?: boolean;
    nativeForm?: { action: string; csrfToken: string; returnTo: string };
    placeholder?: string;
    submitLabel?: string;
    submittingLabel?: string;
    fieldLabel?: string;
}) {
    const ownRef = useRef<HTMLTextAreaElement>(null);
    const textarea = fieldRef ?? ownRef;
    const listRef = useRef<HTMLDivElement>(null);
    const [mentionOpen, setMentionOpen] = useState(false);
    const [mentionQuery, setMentionQuery] = useState('');
    const [mentionStart, setMentionStart] = useState(0);
    const [selected, setSelected] = useState(0);
    useAutoGrow(textarea, value);
    useEffect(() => {
        if (focusOnMount) textarea.current?.focus();
    }, [focusOnMount, textarea]);
    useEffect(() => {
        listRef.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
    }, [selected]);

    const query = mentionQuery.toLowerCase();
    const users = query ? mentionableUsers.filter((user) => user.toLowerCase().includes(query)) : mentionableUsers;
    const showMentions = mentionOpen && users.length > 0;

    const handleChange = (text: string, cursor: number) => {
        onChange(text);
        const before = text.slice(0, cursor);
        const at = before.lastIndexOf('@');
        if (at !== -1 && isMentionStart(before, at) && isMentionQuery(before.slice(at + 1))) {
            setMentionQuery(before.slice(at + 1));
            setMentionStart(at);
            setMentionOpen(true);
            setSelected(0);
        } else setMentionOpen(false);
    };
    const selectUser = (username: string) => {
        const before = value.slice(0, mentionStart);
        const after = value.slice(textarea.current?.selectionStart ?? value.length);
        onChange(`${before}@${username} ${after}`);
        setMentionOpen(false);
        setTimeout(() => {
            const cursor = before.length + username.length + 2;
            textarea.current?.setSelectionRange(cursor, cursor);
            textarea.current?.focus();
        }, 0);
    };
    const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (!showMentions || event.nativeEvent.isComposing) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSelected((index) => (index < users.length - 1 ? index + 1 : 0));
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSelected((index) => (index > 0 ? index - 1 : users.length - 1));
        } else if (event.key === 'Enter') {
            event.preventDefault();
            selectUser(users[selected]);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            setMentionOpen(false);
        }
    };
    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!isSubmitting && value.trim()) onSubmit();
    };

    return (
        <form className="space-y-3" method="post" action={nativeForm?.action} onSubmit={handleSubmit}>
            {nativeForm && (
                <>
                    <input type="hidden" name="csrfmiddlewaretoken" value={nativeForm.csrfToken} />
                    <input type="hidden" name="returnTo" value={nativeForm.returnTo} />
                </>
            )}
            <div className="relative">
                <textarea
                    ref={textarea}
                    name="commentMd"
                    className={fieldClass}
                    value={value}
                    rows={3}
                    maxLength={10000}
                    required
                    placeholder={placeholder}
                    aria-label={fieldLabel}
                    disabled={isSubmitting}
                    onChange={(event) => handleChange(event.target.value, event.target.selectionStart)}
                    onKeyDown={handleKeyDown}
                    onBlur={() => setMentionOpen(false)}
                />
                {showMentions && (
                    <div
                        ref={listRef}
                        role="listbox"
                        aria-label={ui('User to mention')}
                        className="absolute left-0 top-full z-50 mt-1 max-h-[200px] w-60 overflow-y-auto rounded-lg border border-line bg-surface shadow-lg"
                    >
                        {users.map((user, index) => (
                            <button
                                key={user}
                                type="button"
                                role="option"
                                aria-selected={index === selected}
                                data-index={index}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => selectUser(user)}
                                onMouseEnter={() => setSelected(index)}
                                className={`w-full px-4 py-2 text-left text-sm transition-colors ${index === selected ? 'bg-mention-surface text-mention-content' : 'text-content hover:bg-surface-subtle'}`}
                            >
                                <span className="font-medium">{`@${user}`}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <div className="flex justify-end gap-2">
                {onCancel && (
                    <button type="button" className={secondaryButton} onClick={onCancel} disabled={isSubmitting}>
                        {ui('Cancel')}
                    </button>
                )}
                <button type="submit" className={primaryButton} disabled={hydrated && (isSubmitting || !value.trim())}>
                    {isSubmitting ? submittingLabel : submitLabel}
                </button>
            </div>
        </form>
    );
}

export function CommentEditForm({
    value,
    onChange,
    onSave,
    onCancel,
    isSubmitting
}: {
    value: string;
    onChange: (text: string) => void;
    onSave: () => void;
    onCancel: () => void;
    isSubmitting: boolean;
}) {
    const field = useRef<HTMLTextAreaElement>(null);
    useAutoGrow(field, value);
    useEffect(() => {
        field.current?.focus();
    }, []);
    return (
        <div className="space-y-3 rounded-xl border border-line bg-surface-subtle p-4">
            <textarea
                ref={field}
                className={fieldClass}
                value={value}
                rows={3}
                maxLength={10000}
                placeholder={ui('Edit your comment…')}
                aria-label={ui('Comment to edit')}
                disabled={isSubmitting}
                onChange={(event) => onChange(event.target.value)}
            />
            <div className="flex justify-end gap-2">
                <button
                    type="button"
                    className={secondaryButton}
                    onClick={onCancel}
                    disabled={isSubmitting}
                    aria-label={ui('Cancel editing comment')}
                >
                    {ui('Cancel')}
                </button>
                <button
                    type="button"
                    className={primaryButton}
                    onClick={onSave}
                    disabled={isSubmitting || !value.trim()}
                    aria-label={ui('Save comment')}
                >
                    {isSubmitting ? ui('Saving...') : ui('Save')}
                </button>
            </div>
        </div>
    );
}
