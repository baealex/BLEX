import { useEffect, useRef, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { useEditorI18n } from '../../i18n';
import YoutubeModal from '../modals/YoutubeModal';
import FloatingMenuBar from './FloatingMenuBar';
import MediaFloatingMenu from './MediaFloatingMenu';
import ColumnsFloatingMenu from './ColumnsFloatingMenu';
import SlashCommandMenu from './SlashCommandMenu';
import EditorHelpText from '../ui/EditorHelpText';
import { useImageUpload } from '../../hooks/useImageUpload';
import { useSlashCommand } from '../../hooks/useSlashCommand';
import { ACCEPTED_IMAGE_INPUT_TYPES, ACCEPTED_VIDEO_INPUT_TYPES } from '../../config/mediaUpload';

interface MenuBarProps {
    editor: Editor | null;
    onImageUpload?: (file: File) => Promise<string | undefined>;
    onImageUploadError?: (errorMessage: string) => void;
    onTemplateError?: (errorMessage: string) => void;
    showTemplates?: boolean;
    onUploadStateChange?: (isUploading: boolean) => void;
    showPostLinkHelp?: boolean;
}

const MenuBar = ({
    editor,
    onImageUpload,
    onImageUploadError,
    onTemplateError,
    showTemplates = true,
    onUploadStateChange,
    showPostLinkHelp = false
}: MenuBarProps) => {
    const [isYoutubeModalOpen, setIsYoutubeModalOpen] = useState(false);
    const { t } = useEditorI18n();
    const isEmpty = useEditorState({ editor, selector: ({ editor }) => editor?.isEmpty ?? false });
    const [templateAnchor, setTemplateAnchor] = useState<HTMLButtonElement | null>(null);
    const imageInput = useRef<HTMLInputElement>(null);
    const videoInput = useRef<HTMLInputElement>(null);
    const { handleImageUpload, handleVideoUpload, isUploading } = useImageUpload({
        editor,
        onImageUpload,
        onImageUploadError
    });
    const { isVisible: isSlashMenuVisible, slashPos, closeMenu } = useSlashCommand(editor);

    useEffect(() => {
        onUploadStateChange?.(isUploading);
        return () => onUploadStateChange?.(false);
    }, [isUploading, onUploadStateChange]);

    if (!editor) return null;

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
                    imageInput.current?.click();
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

            <YoutubeModal
                isOpen={isYoutubeModalOpen}
                onClose={() => setIsYoutubeModalOpen(false)}
                onUpload={handleYoutubeUpload}
            />
        </>
    );
};

export default MenuBar;
