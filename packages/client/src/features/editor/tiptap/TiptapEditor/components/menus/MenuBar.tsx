import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import type { SelectionBookmark, Transaction } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { useEditorI18n } from '../../i18n';
import YoutubeModal from '../modals/YoutubeModal';
import FloatingMenuBar from './FloatingMenuBar';
import MediaFloatingMenu from './MediaFloatingMenu';
import ColumnsFloatingMenu from './ColumnsFloatingMenu';
import SlashCommandMenu from './SlashCommandMenu';
import EditorHelpText from '../ui/EditorHelpText';
import { useImageUpload, type UploadLimit } from '../../hooks/useImageUpload';
import { useSlashCommand } from '../../hooks/useSlashCommand';
import { ACCEPTED_IMAGE_INPUT_TYPES, ACCEPTED_VIDEO_INPUT_TYPES } from '../../config/mediaUpload';
import { normalizeMediaUrlForStorage } from '../../utils/mediaUrls';

export interface EditorImagePickerProps {
    onFiles: (files: File[]) => void;
    onImages: (images: Array<{ url: string }>) => void;
    onDismiss: () => void;
    onClose: () => void;
}

interface MenuBarProps {
    editor: Editor | null;
    onImageUpload?: (file: File) => Promise<string | undefined>;
    onImageUploadError?: (errorMessage: string) => void;
    onTemplateError?: (errorMessage: string) => void;
    showTemplates?: boolean;
    onUploadStateChange?: (isUploading: boolean) => void;
    uploadLimit?: UploadLimit;
    showPostLinkHelp?: boolean;
    renderImagePicker?: (props: EditorImagePickerProps) => ReactNode;
}

const MenuBar = ({
    editor,
    onImageUpload,
    onImageUploadError,
    onTemplateError,
    showTemplates = true,
    onUploadStateChange,
    uploadLimit,
    showPostLinkHelp = false,
    renderImagePicker
}: MenuBarProps) => {
    const [isYoutubeModalOpen, setIsYoutubeModalOpen] = useState(false);
    const { t } = useEditorI18n();
    const isEmpty = useEditorState({ editor, selector: ({ editor }) => editor?.isEmpty ?? false });
    const [templateAnchor, setTemplateAnchor] = useState<HTMLButtonElement | null>(null);
    const imageInput = useRef<HTMLInputElement>(null);
    const videoInput = useRef<HTMLInputElement>(null);
    const [isImagePickerOpen, setIsImagePickerOpen] = useState(false);
    const imageSelection = useRef<SelectionBookmark | null>(null);
    const { handleImageUpload, handleVideoUpload, uploadFiles, isUploading } = useImageUpload({
        editor,
        onImageUpload,
        onImageUploadError,
        uploadLimit
    });
    const { isVisible: isSlashMenuVisible, slashPos, closeMenu } = useSlashCommand(editor);

    useEffect(() => {
        onUploadStateChange?.(isUploading);
        return () => onUploadStateChange?.(false);
    }, [isUploading, onUploadStateChange]);

    useEffect(() => {
        if (!editor || !isImagePickerOpen) return;
        const mapSelection = ({ transaction }: { transaction: Transaction }) => {
            imageSelection.current = imageSelection.current?.map(transaction.mapping) ?? null;
        };
        editor.on('transaction', mapSelection);
        return () => {
            editor.off('transaction', mapSelection);
        };
    }, [editor, isImagePickerOpen]);

    if (!editor) return null;

    const restoreImageSelection = () => {
        if (editor.isDestroyed || !imageSelection.current) return;
        editor.view.dispatch(editor.state.tr.setSelection(imageSelection.current.resolve(editor.state.doc)));
        imageSelection.current = null;
    };

    const handleYoutubeUpload = (id: string) => {
        if (id) {
            editor
                .chain()
                .focus()
                .insertContent([
                    {
                        type: 'iframe',
                        attrs: {
                            src: `https://www.youtube.com/embed/${id}`,
                            aspectRatio: '16:9',
                            align: 'center'
                        }
                    },
                    { type: 'paragraph' }
                ])
                .run();
        }
    };

    return (
        <>
            <input
                ref={imageInput}
                type="file"
                accept={ACCEPTED_IMAGE_INPUT_TYPES}
                multiple
                className="hidden"
                onChange={handleImageUpload}
            />
            <input
                ref={videoInput}
                type="file"
                accept={ACCEPTED_VIDEO_INPUT_TYPES}
                multiple
                className="hidden"
                onChange={handleVideoUpload}
            />

            <EditorHelpText showPostLinkHelp={showPostLinkHelp} />

            {showTemplates && isEmpty && (
                <button
                    type="button"
                    className="mb-[12px] rounded-[8px] border border-line px-[12px] py-[8px] text-sm text-content"
                    onClick={(event) => setTemplateAnchor(event.currentTarget)}
                >
                    {t('slash.template.start')}
                </button>
            )}

            <FloatingMenuBar editor={editor} />

            <MediaFloatingMenu editor={editor} />

            <ColumnsFloatingMenu editor={editor} />

            <SlashCommandMenu
                editor={editor}
                isVisible={isSlashMenuVisible || Boolean(templateAnchor)}
                templateAnchor={templateAnchor}
                slashPos={slashPos}
                onClose={() => {
                    setTemplateAnchor(null);
                    closeMenu();
                }}
                onImageUpload={() => {
                    closeMenu();
                    if (renderImagePicker) {
                        imageSelection.current = editor.state.selection.getBookmark();
                        setIsImagePickerOpen(true);
                    } else imageInput.current?.click();
                }}
                onVideoUpload={() => {
                    closeMenu();
                    videoInput.current?.click();
                }}
                onTemplateError={onTemplateError}
                showTemplates={showTemplates}
                onYoutubeUpload={() => {
                    closeMenu();
                    setIsYoutubeModalOpen(true);
                }}
            />

            {isImagePickerOpen &&
                renderImagePicker?.({
                    onFiles: (files) => {
                        restoreImageSelection();
                        void uploadFiles(files);
                    },
                    onImages: (images) => {
                        restoreImageSelection();
                        editor
                            .chain()
                            .command(({ tr }) => {
                                closeHistory(tr);
                                return true;
                            })
                            .insertContentAt(
                                editor.state.selection.to,
                                images.flatMap(({ url }) => [
                                    {
                                        type: 'image',
                                        attrs: {
                                            src: normalizeMediaUrlForStorage(url),
                                            alt: '',
                                            align: 'center',
                                            objectFit: 'cover'
                                        }
                                    },
                                    { type: 'paragraph' }
                                ])
                            )
                            .run();
                    },
                    onDismiss: () => setIsImagePickerOpen(false),
                    onClose: () => {
                        if (editor.isDestroyed) return;
                        restoreImageSelection();
                        editor.commands.focus();
                    }
                })}

            <YoutubeModal
                isOpen={isYoutubeModalOpen}
                onClose={() => setIsYoutubeModalOpen(false)}
                onUpload={handleYoutubeUpload}
            />
        </>
    );
};

export default MenuBar;
