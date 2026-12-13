import type React from 'react';
import { useRef, useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import { TiptapEditor } from '~/components/shared';
import { getCsrfToken } from '~/utils/csrf';
import TagManager from './TagManager';
import PostCoverEditor from './PostCoverEditor';
import { searchPostLinks } from '../utils/postLinkSearch';
import PostCoverDialog from './PostCoverDialog';
import PostBodyImageDialog from './PostBodyImageDialog';

interface PostFormData {
    title: string;
    subtitle: string;
    url: string;
    content: string;
    metaDescription: string;
    hide: boolean;
    advertise: boolean;
    allowComments: boolean;
    coverLayout: string;
    coverImagePosition: string;
    coverImageRatio: string;
}

interface PostFormProps {
    beforeContent?: React.ReactNode;
    formRef?: React.RefObject<HTMLFormElement | null>;
    formData: PostFormData;
    tags: string[];
    imagePreview: string | null;
    contentUploadLimitMb: number | null;
    selectedSeries: { id: string; name: string };

    onTitleChange: (title: string) => void;
    onSubtitleChange: (subtitle: string) => void;
    onContentChange: (content: string) => void;
    onTagsChange: (tags: string[]) => void;
    onImageUpload: (file: File) => void;
    onImageReuse: (url: string) => void;
    onEditorImageUpload?: (file: File) => Promise<string | undefined>;
    onEditorImageUploadError?: (errorMessage: string) => void;
    onEditorTemplateError?: (errorMessage: string) => void;
    onEditorUploadStateChange?: (isUploading: boolean) => void;
    onRemoveImage: () => void;
}

const PostForm = ({
    beforeContent,
    formRef: externalFormRef,
    formData,
    tags,
    imagePreview,
    contentUploadLimitMb,
    selectedSeries,
    onTitleChange,
    onSubtitleChange,
    onContentChange,
    onTagsChange,
    onImageUpload,
    onImageReuse,
    onEditorImageUpload,
    onEditorImageUploadError,
    onEditorTemplateError,
    onEditorUploadStateChange,
    onRemoveImage
}: PostFormProps) => {
    const { i18n, t } = useLingui();
    const internalFormRef = useRef<HTMLFormElement>(null);
    const formRef = externalFormRef || internalFormRef;
    const [isCoverOpen, setIsCoverOpen] = useState(false);
    const coverOpener = useRef<HTMLElement | null>(null);
    const uploadLimit = contentUploadLimitMb
        ? {
              maxBytes: contentUploadLimitMb * 1024 * 1024,
              describe: (fileNames?: string[]) =>
                  fileNames
                      ? i18n._({
                            id: 'editor.media.error.too_large_named',
                            message: 'Too large to upload: {files}. Choose files up to {limit} MB.',
                            values: { files: fileNames.join(', '), limit: contentUploadLimitMb }
                        })
                      : i18n._({
                            id: 'editor.media.error.too_large',
                            message: 'This file is too large. Choose one up to {limit} MB.',
                            values: { limit: contentUploadLimitMb }
                        })
          }
        : undefined;

    return (
        <form ref={formRef} method="POST" encType="multipart/form-data">
            <input type="hidden" name="csrfmiddlewaretoken" value={getCsrfToken()} />

            <article>
                <PostCoverEditor
                    formData={formData}
                    imagePreview={imagePreview}
                    onTitleChange={onTitleChange}
                    onSubtitleChange={onSubtitleChange}
                    onChooseImage={() => {
                        coverOpener.current = document.activeElement as HTMLElement | null;
                        setIsCoverOpen(true);
                    }}
                    onRemoveImage={onRemoveImage}
                />

                {beforeContent}

                <div className="mb-8">
                    <TiptapEditor
                        name="contentHtml"
                        content={formData.content}
                        locale={i18n.locale}
                        ariaLabel={t({
                            id: 'editor.fields.content',
                            message: 'Content'
                        })}
                        onChange={onContentChange}
                        placeholder={t({
                            id: 'editor.fields.content_placeholder',
                            message: 'Start writing...'
                        })}
                        onImageUpload={onEditorImageUpload}
                        onImageUploadError={onEditorImageUploadError}
                        uploadLimit={uploadLimit}
                        onTemplateError={onEditorTemplateError}
                        onUploadStateChange={onEditorUploadStateChange}
                        renderImagePicker={(props) => <PostBodyImageDialog {...props} uploadLimit={uploadLimit} />}
                        onSearchPostLinks={(query, { signal }) =>
                            searchPostLinks(query, {
                                signal,
                                currentPostUrl: formData.url
                            })
                        }
                    />
                </div>

                <div className="mb-4">
                    <TagManager tags={tags} onTagsChange={onTagsChange} />
                </div>
            </article>

            {isCoverOpen && (
                <PostCoverDialog
                    uploadLimit={uploadLimit}
                    onFile={onImageUpload}
                    onImage={onImageReuse}
                    onDismiss={() => setIsCoverOpen(false)}
                    onClose={() => {
                        const trigger = coverOpener.current?.isConnected
                            ? coverOpener.current
                            : formRef.current?.querySelector<HTMLElement>('[data-post-cover-picker]');
                        trigger?.focus();
                    }}
                />
            )}

            <div className="hidden">
                <input type="hidden" name="url" value={formData.url} />
                <input type="hidden" name="metaDescription" value={formData.metaDescription} />
                <input type="hidden" name="hide" value={formData.hide ? 'true' : 'false'} />
                <input type="hidden" name="advertise" value={formData.advertise ? 'true' : 'false'} />
                <input type="hidden" name="blockComment" value={formData.allowComments ? 'false' : 'true'} />
                <input type="hidden" name="tag" value={tags.join(',')} />
                {selectedSeries.id && <input type="hidden" name="series" value={selectedSeries.id} />}
            </div>
        </form>
    );
};

export default PostForm;
