import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Popover } from '~/ui/popover';
import ToolbarButton from '../ui/ToolbarButton';
import { textColors } from '../../config/textColors';
import { useEditorI18n } from '../../i18n';
import { InlineIcon, Ban, Bold, Italic, Underline, Strikethrough, Highlighter, Link, TextColor } from '~/ui/icons';

type Palette = 'text' | 'highlight';

interface FloatingMenuBarProps {
    editor: Editor | null;
}

const FloatingMenuBar = ({ editor }: FloatingMenuBarProps) => {
    const { t } = useEditorI18n();
    const [isOpen, setIsOpen] = useState(false);
    const [palette, setPalette] = useState<Palette | null>(null);
    const [virtualElement, setVirtualElement] = useState<HTMLElement | null>(null);

    useEffect(() => {
        if (!editor) return;

        const updateMenu = () => {
            const { state } = editor;
            const { selection } = state;
            const { empty, from, to } = selection;

            if (empty) {
                setIsOpen(false);
                setPalette(null);
                setVirtualElement(null);
                return;
            }

            const node = state.doc.nodeAt(from);
            if (node && (node.type.name === 'image' || node.type.name === 'video')) {
                setIsOpen(false);
                setPalette(null);
                setVirtualElement(null);
                return;
            }

            const newVirtualElement = {
                getBoundingClientRect: () => {
                    const currentStart = editor.view.coordsAtPos(from);
                    const currentEnd = editor.view.coordsAtPos(to);

                    const rect = {
                        top: Math.min(currentStart.top, currentEnd.top),
                        right: Math.max(currentStart.right, currentEnd.right),
                        bottom: Math.max(currentStart.bottom, currentEnd.bottom),
                        left: Math.min(currentStart.left, currentEnd.left),
                        width: Math.abs(currentEnd.right - currentStart.left),
                        height: Math.abs(currentEnd.bottom - currentStart.top),
                        x: Math.min(currentStart.left, currentEnd.left),
                        y: Math.min(currentStart.top, currentEnd.top)
                    };

                    return {
                        ...rect,
                        toJSON: () => rect
                    };
                }
            } as unknown as HTMLElement;

            setVirtualElement(newVirtualElement);
            setIsOpen(true);
        };

        editor.on('selectionUpdate', updateMenu);
        editor.on('transaction', updateMenu);

        return () => {
            editor.off('selectionUpdate', updateMenu);
            editor.off('transaction', updateMenu);
        };
    }, [editor]);

    if (!editor || !isOpen || !virtualElement) return null;

    const togglePalette = (next: Palette) => setPalette((current) => (current === next ? null : next));
    const paletteTitle = t(palette === 'highlight' ? 'toolbar.highlight_color' : 'toolbar.text_color');
    const chooseColor = (value: string | null) => {
        const chain = editor.chain().focus();
        if (palette === 'highlight') {
            if (value) chain.setHighlight({ color: value }).run();
            else chain.unsetHighlight().run();
        } else if (value) {
            chain.setColor(value).run();
        } else {
            chain.unsetColor().run();
        }
        setPalette(null);
    };

    return (
        <Popover.Root
            open={isOpen}
            onOpenChange={(open) => {
                setIsOpen(open);
                if (!open) setPalette(null);
            }}
        >
            <Popover.Anchor virtualRef={{ current: virtualElement }} />
            <Popover.Portal>
                <Popover.Content
                    className="floating-glass-surface rounded-[8px] p-[8px] transition-all duration-200 z-50 outline-none"
                    side="top"
                    sideOffset={10}
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    onCloseAutoFocus={(e) => e.preventDefault()}
                >
                    <div className="flex max-w-[calc(100vw-32px)] flex-wrap items-center gap-[4px]">
                        <ToolbarButton
                            onClick={() => editor.chain().focus().toggleBold().run()}
                            isActive={editor.isActive('bold')}
                            title={t('toolbar.bold')}
                        >
                            <InlineIcon icon={Bold} className="text-sm" />
                        </ToolbarButton>
                        <ToolbarButton
                            onClick={() => editor.chain().focus().toggleItalic().run()}
                            isActive={editor.isActive('italic')}
                            title={t('toolbar.italic')}
                        >
                            <InlineIcon icon={Italic} className="text-sm" />
                        </ToolbarButton>
                        <ToolbarButton
                            onClick={() => editor.chain().focus().toggleUnderline().run()}
                            isActive={editor.isActive('underline')}
                            title={t('toolbar.underline')}
                        >
                            <InlineIcon icon={Underline} className="text-sm" />
                        </ToolbarButton>
                        <ToolbarButton
                            onClick={() => editor.chain().focus().toggleStrike().run()}
                            isActive={editor.isActive('strike')}
                            title={t('toolbar.strike')}
                        >
                            <InlineIcon icon={Strikethrough} className="text-sm" />
                        </ToolbarButton>
                        <ToolbarButton
                            onClick={() => togglePalette('highlight')}
                            isActive={editor.isActive('highlight')}
                            expanded={palette === 'highlight'}
                            title={t('toolbar.highlight')}
                        >
                            <InlineIcon icon={Highlighter} className="text-sm" />
                        </ToolbarButton>
                        <ToolbarButton
                            onClick={() => togglePalette('text')}
                            isActive={Boolean(editor.getAttributes('textStyle').color)}
                            expanded={palette === 'text'}
                            title={t('toolbar.text_color')}
                        >
                            <InlineIcon icon={TextColor} className="text-sm" />
                        </ToolbarButton>

                        <div className="w-px bg-line mx-[4px]" />

                        <ToolbarButton
                            onClick={() => {
                                const url = window.prompt(t('toolbar.link_prompt'));
                                if (url) {
                                    editor.chain().focus().setLink({ href: url }).run();
                                }
                            }}
                            isActive={editor.isActive('link')}
                            title={t('toolbar.link')}
                        >
                            <InlineIcon icon={Link} className="text-sm" />
                        </ToolbarButton>
                    </div>
                    {palette && (
                        <fieldset className="mt-[8px] min-w-0 border-t border-line px-[4px]">
                            <legend className="mb-[4px] pr-[8px] text-xs font-medium text-content-secondary">
                                {paletteTitle}
                            </legend>
                            <div className="grid w-fit grid-cols-5 gap-[4px]">
                                {textColors.map(({ name, ...colors }) => {
                                    const value = `var(--post-${palette}-${name}, ${colors[palette]})`;
                                    const selected =
                                        palette === 'highlight'
                                            ? editor.isActive('highlight', { color: value }) ||
                                              (name === 'yellow' && editor.isActive('highlight', { color: null }))
                                            : editor.isActive('textStyle', { color: value });
                                    const label = t(`palette.${name}`);
                                    return (
                                        <button
                                            key={name}
                                            type="button"
                                            className={`grid size-[40px] place-items-center rounded-[8px] border text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-action ${selected ? 'border-current' : 'border-line'}`}
                                            style={
                                                palette === 'highlight' ? { backgroundColor: value } : { color: value }
                                            }
                                            title={label}
                                            aria-label={label}
                                            aria-pressed={selected}
                                            onMouseDown={(event) => event.preventDefault()}
                                            onClick={() => chooseColor(value)}
                                        >
                                            <span aria-hidden="true">Aa</span>
                                        </button>
                                    );
                                })}
                                <ToolbarButton
                                    onClick={() => chooseColor(null)}
                                    title={t('palette.clear')}
                                    className="size-[40px]"
                                >
                                    <InlineIcon icon={Ban} className="text-sm" />
                                </ToolbarButton>
                            </div>
                        </fieldset>
                    )}
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    );
};

export default FloatingMenuBar;
