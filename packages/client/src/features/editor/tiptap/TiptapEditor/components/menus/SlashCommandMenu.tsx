import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import * as Popover from '@radix-ui/react-popover';
import { scrollBehavior } from '~/lib/motion';
import { useEditorI18n } from '../../i18n';
import type { EditorMessageKey } from '../../i18n';
import {
    Heading,
    List,
    ListOrdered,
    Quote,
    Code,
    Table,
    Minus,
    Image,
    Video,
    Columns2,
    FileText,
    BrandYoutube,
    InlineIcon,
    type IconComponent
} from '~/ui/icons';

interface SlashCommandMenuProps {
    editor: Editor | null;
    isVisible: boolean;
    templateAnchor?: HTMLButtonElement | null;
    slashPos: number | null;
    onClose: () => void;
    onImageUpload: () => void;
    onVideoUpload: () => void;
    onYoutubeUpload: () => void;
    onTemplateError?: (errorMessage: string) => void;
}

interface CommandItem {
    id: string;
    title: string;
    description: string;
    icon: IconComponent;
    keywords: string[];
    category: string;
    action: (editor: Editor) => void;
}

interface Form {
    id: number;
    title: string;
    createdDate: string;
}

const getCsrfToken = () => {
    const tokenElement = document.querySelector('[name=csrfmiddlewaretoken]') as HTMLInputElement | null;
    if (tokenElement?.value) {
        return tokenElement.value;
    }

    const tokenCookie = document.cookie
        .split(';')
        .map((cookie) => cookie.trim())
        .find((cookie) => cookie.startsWith('csrftoken='));

    return tokenCookie ? decodeURIComponent(tokenCookie.split('=')[1]) : '';
};

const SlashCommandMenu = ({
    editor,
    isVisible,
    templateAnchor,
    slashPos,
    onClose,
    onImageUpload,
    onVideoUpload,
    onYoutubeUpload,
    onTemplateError
}: SlashCommandMenuProps) => {
    const { t } = useEditorI18n();
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [searchTerm, setSearchTerm] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const selectedItemRef = useRef<HTMLButtonElement>(null);
    const [virtualAnchor, setVirtualAnchor] = useState<HTMLElement | null>(null);
    const [forms, setForms] = useState<Form[]>([]);
    const [formsStatus, setFormsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const getKeywords = (key: EditorMessageKey) =>
        t(key)
            .split(',')
            .map((keyword) => keyword.trim())
            .filter(Boolean);

    useEffect(() => {
        const controller = new AbortController();
        const fetchForms = async () => {
            try {
                setForms([]);
                setFormsStatus('loading');
                const response = await fetch('/v1/forms', { signal: controller.signal });
                if (response.ok) {
                    const data = await response.json();
                    setForms(data.body?.forms || []);
                    setFormsStatus('ready');
                } else setFormsStatus('error');
            } catch {
                if (!controller.signal.aborted) setFormsStatus('error');
            }
        };

        if (isVisible) {
            fetchForms();
        }
        return () => controller.abort();
    }, [isVisible]);

    const handleFormInsert = async (formId: number) => {
        if (!editor) return;

        const fail = (key: EditorMessageKey) => onTemplateError?.(t(key));

        try {
            const response = await fetch(`/v1/forms/${formId}`);
            const data = response.ok ? await response.json() : null;
            if (data?.status !== 'DONE') {
                fail('slash.template.insert_failed');
                return;
            }

            const markdown: string = data.body?.content || '';

            if (!markdown.trim()) {
                fail('slash.template.empty');
                return;
            }

            const htmlResponse = await fetch('/v1/markdown', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRFToken': getCsrfToken()
                },
                body: JSON.stringify({ text: markdown })
            });

            const htmlData = htmlResponse.ok ? await htmlResponse.json() : null;
            const html: string = htmlData?.status === 'DONE' ? htmlData.body?.html || '' : '';

            if (!html) {
                fail('slash.template.insert_failed');
                return;
            }

            editor.chain().focus().insertContent(html).run();
        } catch {
            fail('slash.template.insert_failed');
        }
    };

    const commandItems: CommandItem[] = [
        {
            id: 'heading2',
            title: t('slash.heading2.title'),
            description: t('slash.heading2.description'),
            icon: Heading,
            keywords: getKeywords('slash.heading2.keywords'),
            category: t('slash.category.text'),
            action: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run()
        },
        {
            id: 'heading3',
            title: t('slash.heading3.title'),
            description: t('slash.heading3.description'),
            icon: Heading,
            keywords: getKeywords('slash.heading3.keywords'),
            category: t('slash.category.text'),
            action: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run()
        },
        {
            id: 'heading4',
            title: t('slash.heading4.title'),
            description: t('slash.heading4.description'),
            icon: Heading,
            keywords: getKeywords('slash.heading4.keywords'),
            category: t('slash.category.text'),
            action: (editor) => editor.chain().focus().toggleHeading({ level: 4 }).run()
        },
        {
            id: 'bulletList',
            title: t('slash.bullet_list.title'),
            description: t('slash.bullet_list.description'),
            icon: List,
            keywords: getKeywords('slash.bullet_list.keywords'),
            category: t('slash.category.text'),
            action: (editor) => editor.chain().focus().toggleBulletList().run()
        },
        {
            id: 'orderedList',
            title: t('slash.ordered_list.title'),
            description: t('slash.ordered_list.description'),
            icon: ListOrdered,
            keywords: getKeywords('slash.ordered_list.keywords'),
            category: t('slash.category.text'),
            action: (editor) => editor.chain().focus().toggleOrderedList().run()
        },
        {
            id: 'callout',
            title: t('slash.callout.title'),
            description: t('slash.callout.description'),
            keywords: getKeywords('slash.callout.keywords'),
            icon: Quote,
            category: t('slash.category.block'),
            action: (editor) => editor.chain().focus().toggleWrap('callout').run()
        },
        {
            id: 'details',
            title: t('slash.details.title'),
            description: t('slash.details.description'),
            keywords: getKeywords('slash.details.keywords'),
            icon: List,
            category: t('slash.category.block'),
            action: (editor) =>
                editor
                    .chain()
                    .focus()
                    .insertContent({
                        type: 'disclosure',
                        content: [
                            { type: 'disclosureTitle', content: [{ type: 'text', text: t('slash.details.title') }] },
                            { type: 'paragraph' }
                        ]
                    })
                    .run()
        },
        {
            id: 'task',
            title: t('slash.task.title'),
            description: t('slash.task.description'),
            keywords: getKeywords('slash.task.keywords'),
            icon: List,
            category: t('slash.category.block'),
            action: (editor) => {
                if (editor.isActive('listItem')) {
                    return editor
                        .chain()
                        .focus()
                        .updateAttributes('listItem', {
                            'data-checked':
                                editor.getAttributes('listItem')['data-checked'] === 'false' ? 'true' : 'false'
                        })
                        .run();
                }
                return editor
                    .chain()
                    .focus()
                    .toggleBulletList()
                    .updateAttributes('listItem', { 'data-checked': 'false' })
                    .run();
            }
        },
        {
            id: 'blockquote',
            title: t('slash.blockquote.title'),
            description: t('slash.blockquote.description'),
            icon: Quote,
            keywords: getKeywords('slash.blockquote.keywords'),
            category: t('slash.category.block'),
            action: (editor) => editor.chain().focus().toggleBlockquote().run()
        },
        {
            id: 'codeBlock',
            title: t('slash.code_block.title'),
            description: t('slash.code_block.description'),
            icon: Code,
            keywords: getKeywords('slash.code_block.keywords'),
            category: t('slash.category.block'),
            action: (editor) => editor.chain().focus().toggleCodeBlock().run()
        },
        {
            id: 'table',
            title: t('slash.table.title'),
            description: t('slash.table.description'),
            icon: Table,
            keywords: getKeywords('slash.table.keywords'),
            category: t('slash.category.block'),
            action: (editor) =>
                editor
                    .chain()
                    .focus()
                    .insertTable({
                        rows: 3,
                        cols: 3,
                        withHeaderRow: true
                    })
                    .run()
        },
        {
            id: 'divider',
            title: t('slash.divider.title'),
            description: t('slash.divider.description'),
            icon: Minus,
            keywords: getKeywords('slash.divider.keywords'),
            category: t('slash.category.block'),
            action: (editor) => editor.chain().focus().setHorizontalRule().run()
        },
        {
            id: 'image',
            title: t('slash.image.title'),
            description: t('slash.image.description'),
            icon: Image,
            keywords: getKeywords('slash.image.keywords'),
            category: t('slash.category.media'),
            action: () => onImageUpload()
        },
        {
            id: 'video',
            title: t('slash.video.title'),
            description: t('slash.video.description'),
            icon: Video,
            keywords: getKeywords('slash.video.keywords'),
            category: t('slash.category.media'),
            action: () => onVideoUpload()
        },
        {
            id: 'youtube',
            title: t('slash.youtube.title'),
            description: t('slash.youtube.description'),
            icon: BrandYoutube,
            keywords: getKeywords('slash.youtube.keywords'),
            category: t('slash.category.media'),
            action: () => onYoutubeUpload()
        },
        {
            id: 'columns2',
            title: t('slash.columns2.title'),
            description: t('slash.columns2.description'),
            icon: Columns2,
            keywords: getKeywords('slash.columns2.keywords'),
            category: t('slash.category.layout'),
            action: (editor) => editor.chain().focus().setColumns('1:1').run()
        },
        {
            id: 'columns3',
            title: t('slash.columns3.title'),
            description: t('slash.columns3.description'),
            icon: Columns2,
            keywords: getKeywords('slash.columns3.keywords'),
            category: t('slash.category.layout'),
            action: (editor) => editor.chain().focus().setColumns('1:1:1').run()
        }
    ];

    const formItems: CommandItem[] = forms.map((form) => ({
        id: `form-${form.id}`,
        title: form.title,
        description: t('slash.template.description'),
        icon: FileText,
        keywords: [...getKeywords('slash.template.keywords'), form.title.toLowerCase()],
        category: t('slash.category.template'),
        action: (editor) => {
            void editor;
            handleFormInsert(form.id);
        }
    }));

    const allCommandItems = templateAnchor ? formItems : [...commandItems, ...formItems];

    const filteredCommands = allCommandItems.filter((item) => {
        if (!searchTerm) return true;
        const term = searchTerm.toLowerCase();
        return (
            item.title.toLowerCase().includes(term) ||
            item.description.toLowerCase().includes(term) ||
            item.keywords.some((keyword) => keyword.toLowerCase().includes(term))
        );
    });

    const handleKeyDown = (e: React.KeyboardEvent) => {
        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                setSelectedIndex((prev) => {
                    const newIndex = Math.min(prev + 1, filteredCommands.length - 1);
                    setTimeout(() => {
                        selectedItemRef.current?.scrollIntoView({
                            behavior: scrollBehavior(),
                            block: 'nearest'
                        });
                    }, 0);
                    return newIndex;
                });
                break;
            case 'ArrowUp':
                e.preventDefault();
                setSelectedIndex((prev) => {
                    const newIndex = Math.max(prev - 1, 0);
                    setTimeout(() => {
                        selectedItemRef.current?.scrollIntoView({
                            behavior: scrollBehavior(),
                            block: 'nearest'
                        });
                    }, 0);
                    return newIndex;
                });
                break;
            case 'Enter':
                e.preventDefault();
                if (filteredCommands[selectedIndex] && editor) {
                    onClose();
                    filteredCommands[selectedIndex].action(editor);
                }
                break;
            case 'Escape':
                e.preventDefault();
                onClose();
                break;
        }
    };

    const handleCommandClick = (item: CommandItem) => {
        if (editor) {
            if (onClose) {
                onClose();
            }
            item.action(editor);
        }
    };

    useEffect(() => {
        if (isVisible && (templateAnchor || slashPos !== null) && editor) {
            setSelectedIndex(0);
            setSearchTerm('');
            const focusTimer = setTimeout(() => inputRef.current?.focus(), 10);

            const anchor = {
                getBoundingClientRect: () => {
                    try {
                        if (templateAnchor) return templateAnchor.getBoundingClientRect();
                        const coords = editor.view.coordsAtPos((slashPos ?? 0) + 1);
                        return {
                            top: coords.top + 25,
                            left: coords.left,
                            right: coords.left,
                            bottom: coords.top + 25,
                            width: 0,
                            height: 0,
                            x: coords.left,
                            y: coords.top + 25,
                            toJSON: () => ({})
                        };
                    } catch {
                        return {
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            width: 0,
                            height: 0,
                            x: 0,
                            y: 0,
                            toJSON: () => ({})
                        };
                    }
                }
            } as unknown as HTMLElement;
            setVirtualAnchor(anchor);
            return () => clearTimeout(focusTimer);
        } else {
            setVirtualAnchor(null);
        }
    }, [isVisible, slashPos, editor, templateAnchor]);

    if (!isVisible || !editor || !virtualAnchor) return null;

    return (
        <Popover.Root open={isVisible} onOpenChange={(open) => !open && onClose()}>
            <Popover.Anchor virtualRef={{ current: virtualAnchor }} />
            <Popover.Portal>
                <Popover.Content
                    className="floating-glass-surface rounded-xl overflow-hidden min-w-64 max-w-80 z-50 outline-none"
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    onCloseAutoFocus={(e) => e.preventDefault()}
                    align="start"
                    side="bottom"
                    sideOffset={5}
                >
                    <div className="p-2 border-b border-line-light">
                        <input
                            ref={inputRef}
                            type="text"
                            placeholder={t('slash.search.placeholder')}
                            className="w-full px-2 py-1 text-sm bg-transparent text-content placeholder:text-content-hint border-none outline-none"
                            value={searchTerm}
                            onChange={(e) => {
                                setSearchTerm(e.target.value);
                                setSelectedIndex(0);
                            }}
                            onKeyDown={handleKeyDown}
                        />
                    </div>

                    <div className="max-h-64 overflow-y-auto">
                        {filteredCommands.length > 0 ? (
                            filteredCommands.map((item, index) => {
                                const prevItem = filteredCommands[index - 1];
                                const showCategoryHeader = item.category !== prevItem?.category;

                                return (
                                    <React.Fragment key={item.id}>
                                        {showCategoryHeader && (
                                            <div className="px-3 pt-3 pb-1 text-xs font-medium text-content-hint">
                                                {item.category}
                                            </div>
                                        )}
                                        <button
                                            type="button"
                                            ref={index === selectedIndex ? selectedItemRef : null}
                                            className={`w-full px-3 py-2 text-left hover:bg-floating-glass-hover flex items-center gap-3 cursor-pointer ${
                                                index === selectedIndex ? 'bg-floating-glass-hover' : ''
                                            }`}
                                            onClick={() => handleCommandClick(item)}
                                        >
                                            <span className="w-8 h-8 flex items-center justify-center bg-surface-subtle rounded-md">
                                                <InlineIcon
                                                    icon={item.icon}
                                                    className="text-sm text-content-secondary"
                                                />
                                            </span>
                                            <span>
                                                <span className="block text-sm font-medium text-content">
                                                    {item.title}
                                                </span>
                                                <span className="block text-xs text-content-secondary">
                                                    {item.description}
                                                </span>
                                            </span>
                                        </button>
                                    </React.Fragment>
                                );
                            })
                        ) : (
                            <div className="px-3 py-4 text-sm text-content-secondary text-center">
                                {templateAnchor && formsStatus === 'loading'
                                    ? t('slash.template.loading')
                                    : templateAnchor && formsStatus === 'error'
                                      ? t('slash.template.error')
                                      : t('slash.search.no_results')}
                                {templateAnchor && formsStatus === 'ready' && !forms.length && (
                                    <a href="/settings/forms" className="block underline">
                                        {t('slash.template.manage')}
                                    </a>
                                )}
                            </div>
                        )}
                    </div>
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    );
};

export default SlashCommandMenu;
