import { type ReactNode, useId, useState } from 'react';
import { type EditorMessageKey, useEditorI18n } from '../../i18n';
import { InlineIcon, Wand, MousePointer, Upload, ChevronUp, ChevronDown } from '~/ui/icons';

interface EditorHelpTextProps {
    showPostLinkHelp?: boolean;
}

const keyClass =
    'inline-flex min-w-6 items-center justify-center rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-xs text-content';

const EditorHelpText = ({ showPostLinkHelp = false }: EditorHelpTextProps) => {
    const { t } = useEditorI18n();
    const [isExpanded, setIsExpanded] = useState(false);
    const triggerId = useId();
    const panelId = useId();
    const tips: Array<{ title: EditorMessageKey; description: EditorMessageKey; marker: ReactNode }> = [
        { title: 'help.slash.title', description: 'help.slash.description', marker: <kbd className={keyClass}>/</kbd> },
        ...(showPostLinkHelp
            ? [
                  {
                      title: 'help.post_link.title' as const,
                      description: 'help.post_link.description' as const,
                      marker: <kbd className={keyClass}>[</kbd>
                  }
              ]
            : []),
        {
            title: 'help.selection.title',
            description: 'help.selection.description',
            marker: <InlineIcon icon={MousePointer} className="text-content-hint w-4" />
        },
        {
            title: 'help.drop.title',
            description: 'help.drop.description',
            marker: <InlineIcon icon={Upload} className="text-content-hint w-4" />
        }
    ];

    return (
        <div className="mb-4">
            <button
                id={triggerId}
                type="button"
                aria-controls={panelId}
                aria-expanded={isExpanded}
                onClick={() => setIsExpanded(!isExpanded)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-xs font-medium text-content-secondary transition-colors hover:text-content [@media(pointer:fine)]:min-h-7"
            >
                <InlineIcon icon={Wand} className="text-content-hint" />
                {t('help.title')}
                <InlineIcon icon={isExpanded ? ChevronUp : ChevronDown} className="text-content-hint" />
            </button>

            {isExpanded && (
                <section
                    id={panelId}
                    aria-labelledby={triggerId}
                    className="mt-1 rounded-lg bg-surface-subtle px-3 py-2"
                >
                    <ul className="space-y-1.5">
                        {tips.map(({ title, description, marker }) => (
                            <li key={title} className="flex items-baseline gap-2 text-xs text-content-secondary">
                                <span className="flex w-6 shrink-0 justify-center">{marker}</span>
                                <span className="font-medium text-content">{t(title)}</span>
                                <span>{t(description)}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    );
};

export default EditorHelpText;
