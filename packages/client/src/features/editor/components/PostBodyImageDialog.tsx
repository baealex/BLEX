import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import type { PostImage, PostImageLibrary } from '@blex/contracts/post-images';
import { coverThumbnail } from '~/lib/cover-thumbnail';
import { http, type Response } from '~/lib/http.module';
import { Button } from '~/ui/button';
import { Dialog } from '~/ui/dialog';
import { IconButton } from '~/ui/icon-button';
import { Input } from '~/ui/input';
import { Tabs } from '~/ui/components/Tabs';
import { Check, Image, ImagePlus, Search, Upload, X } from '~/ui/icons';
import { cx } from '~/ui/lib/classnames';
import {
    ACCEPTED_IMAGE_EXTENSIONS,
    ACCEPTED_IMAGE_INPUT_TYPES,
    ACCEPTED_IMAGE_TYPES
} from '../tiptap/TiptapEditor/config/mediaUpload';
import type { UploadLimit } from '../tiptap/TiptapEditor/hooks/useImageUpload';

interface Props {
    uploadLimit?: UploadLimit;
    onFiles: (files: File[]) => void;
    onImages: (images: PostImage[]) => void;
    onDismiss: () => void;
    onClose: () => void;
}

const PostBodyImageDialog = ({ uploadLimit, onFiles, onImages, onDismiss, onClose }: Props) => {
    const { t } = useLingui();
    const [tab, setTab] = useState('upload');
    const [files, setFiles] = useState<Array<{ id: string; file: File }>>([]);
    const [previews, setPreviews] = useState<string[]>([]);
    const [selected, setSelected] = useState<PostImage[]>([]);
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [items, setItems] = useState<PostImage[]>([]);
    const [hasNext, setHasNext] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [reload, setReload] = useState(0);
    const [preparing, setPreparing] = useState(false);
    const selectedCount = tab === 'upload' ? files.length : selected.length;
    const input = useRef<HTMLInputElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const loadFailed = t({ id: 'editor.images.load_failed', message: 'Could not load images. Please try again.' });
    const selectLabel = (image: PostImage) => {
        const title = image.title || t({ id: 'editor.common.untitled', message: 'Untitled' });
        return t({ id: 'editor.images.select', message: `Select image from ${title}` });
    };
    useEffect(() => {
        const urls = files.map(({ file }) => URL.createObjectURL(file));
        setPreviews(urls);
        return () => {
            for (const url of urls) URL.revokeObjectURL(url);
        };
    }, [files]);
    useEffect(() => {
        if (tab !== 'library') return;
        const controller = new AbortController();
        let retryTimer: ReturnType<typeof window.setTimeout> | undefined;
        setLoading(true);
        setError('');
        const timer = window.setTimeout(
            async () => {
                try {
                    const params = new URLSearchParams({ search: query, page: String(page) });
                    const { data } = await http.get<Response<PostImageLibrary>>(`v1/images/posts?${params}`, {
                        signal: controller.signal
                    });
                    if (controller.signal.aborted) return;
                    if (data.status !== 'DONE') throw new Error(loadFailed);
                    setPreparing(false);
                    setHasNext(data.body.hasNext);
                    setItems((current) =>
                        page === 1
                            ? data.body.items
                            : [
                                  ...current,
                                  ...data.body.items.filter(
                                      (image) => !current.some((known) => known.url === image.url)
                                  )
                              ]
                    );
                } catch (failure) {
                    if (controller.signal.aborted) return;
                    const pending =
                        isAxiosError(failure) &&
                        failure.response?.status === 503 &&
                        failure.response.data?.errorCode === 'error:image_library_preparing';
                    setPreparing(pending);
                    setError(pending ? '' : loadFailed);
                    if (pending) retryTimer = window.setTimeout(() => setReload((value) => value + 1), 5000);
                } finally {
                    if (!controller.signal.aborted) setLoading(false);
                }
            },
            query ? 200 : 0
        );
        return () => {
            controller.abort();
            clearTimeout(timer);
            clearTimeout(retryTimer);
        };
    }, [tab, query, page, reload, loadFailed]);
    const pickFile = (incoming: FileList | null) => {
        if (!incoming?.length) return;
        const next = Array.from(incoming);
        if (
            next.some(
                (file) =>
                    !ACCEPTED_IMAGE_TYPES.some((type) => type === file.type) &&
                    !ACCEPTED_IMAGE_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(`.${extension}`))
            )
        ) {
            setError(t({ id: 'editor.body_images.invalid_files', message: 'Choose image files only.' }));
            return;
        }
        const accepted = uploadLimit ? next.filter((file) => file.size <= uploadLimit.maxBytes) : next;
        const rejectedNames = next.filter((file) => !accepted.includes(file)).map((file) => file.name);
        setError(
            uploadLimit && rejectedNames.length > 0
                ? uploadLimit.describe(next.length > 1 ? rejectedNames : undefined)
                : ''
        );
        if (accepted.length === 0) return;
        setFiles(accepted.map((file) => ({ id: crypto.randomUUID(), file })));
    };
    return (
        <Dialog.Root
            open
            onOpenChange={(open) => {
                if (!open) onDismiss();
            }}
        >
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-70 dim-overlay-default" />
                <Dialog.Content
                    ref={content}
                    className={cx(
                        'fixed inset-0 z-80 flex h-dvh flex-col overflow-hidden bg-surface text-content outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[min(760px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border sm:border-line sm:shadow-subtle',
                        tab === 'upload' ? 'sm:h-[min(440px,calc(100dvh-64px))]' : 'sm:h-[min(600px,calc(100dvh-64px))]'
                    )}
                    onOpenAutoFocus={(event) => {
                        event.preventDefault();
                        content.current?.focus();
                    }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        onClose();
                    }}
                >
                    <header className="flex shrink-0 items-start justify-between gap-2 border-b border-line px-4 py-3 sm:gap-4 sm:px-5 sm:py-4">
                        <div className="pt-1.5 sm:pt-0">
                            <div className="flex items-center gap-2">
                                <Image className="h-5 w-5 text-content-hint" aria-hidden="true" />
                                <Dialog.Title className="text-base font-semibold sm:text-lg">
                                    <Trans id="editor.body_images.title">Add images</Trans>
                                </Dialog.Title>
                            </div>
                            <Dialog.Description className="mt-1 text-xs leading-relaxed text-content-secondary sm:text-[0.8125rem]">
                                <Trans id="editor.body_images.description">
                                    Choose images to insert into your post.
                                </Trans>
                            </Dialog.Description>
                        </div>
                        <IconButton
                            aria-label={t({ id: 'editor.images.close', message: 'Close image picker' })}
                            onClick={onDismiss}
                        >
                            <X className="h-5 w-5" />
                        </IconButton>
                    </header>
                    <Tabs.Root
                        className="flex min-h-0 flex-1 flex-col [&_[hidden]]:hidden"
                        value={tab}
                        onValueChange={(value) => {
                            setTab(value);
                            setError('');
                        }}
                    >
                        <Tabs.List
                            ariaLabel={t({ id: 'editor.images.source', message: 'Image source' })}
                            className="shrink-0 gap-3 px-4 sm:px-6"
                        >
                            <Tabs.Trigger value="upload" className="min-h-12">
                                <Trans id="editor.images.upload">Upload</Trans>
                            </Tabs.Trigger>
                            <Tabs.Trigger value="library" className="min-h-12">
                                <Trans id="editor.body_images.library">Used images</Trans>
                            </Tabs.Trigger>
                        </Tabs.List>
                        <Tabs.Content value="upload" className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
                            <div className="mx-auto flex h-full max-w-[760px] flex-col">
                                <input
                                    ref={input}
                                    type="file"
                                    accept={ACCEPTED_IMAGE_INPUT_TYPES}
                                    hidden
                                    multiple
                                    onChange={(event) => {
                                        pickFile(event.target.files);
                                        event.target.value = '';
                                    }}
                                />
                                {error && (
                                    <p role="alert" className="mb-3 text-sm text-danger">
                                        {error}
                                    </p>
                                )}
                                <section
                                    aria-label={t({ id: 'editor.images.drop_area', message: 'Image upload area' })}
                                    className="flex min-h-44 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-line-strong bg-surface-subtle p-4 text-center"
                                    onDragOver={(event) => event.preventDefault()}
                                    onDrop={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        pickFile(event.dataTransfer.files);
                                    }}
                                >
                                    <Upload className="h-7 w-7 text-content-hint" aria-hidden="true" />
                                    <h2 className="text-sm font-semibold sm:text-base">
                                        <Trans id="editor.images.upload_title">Upload new images</Trans>
                                    </h2>
                                    <p className="text-[0.8125rem] leading-relaxed text-content-secondary">
                                        <Trans id="editor.images.upload_description">
                                            Drag images here or choose files from your device.
                                        </Trans>
                                    </p>
                                    <Button
                                        density="compact"
                                        variant="secondary"
                                        onClick={() => input.current?.click()}
                                    >
                                        <Trans id="editor.images.choose_files">Choose files</Trans>
                                    </Button>
                                </section>
                                {files.length > 0 && (
                                    <ul className="mt-4 flex flex-col gap-2">
                                        {files.map(({ file, id }, index) => (
                                            <li
                                                key={id}
                                                className="flex items-center gap-3 rounded-lg border border-line p-3"
                                            >
                                                <img
                                                    className="h-12 w-12 shrink-0 rounded-md object-cover"
                                                    src={previews[index]}
                                                    alt=""
                                                />
                                                <p className="min-w-0 flex-1 truncate text-sm">{file.name}</p>
                                                <IconButton
                                                    aria-label={t({
                                                        id: 'editor.body_images.remove_file',
                                                        message: `Remove ${file.name}`
                                                    })}
                                                    onClick={() =>
                                                        setFiles((current) =>
                                                            current.filter((entry) => entry.id !== id)
                                                        )
                                                    }
                                                >
                                                    <X className="h-4 w-4" />
                                                </IconButton>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </Tabs.Content>
                        <Tabs.Content value="library" className="flex min-h-0 flex-1 flex-col">
                            <div className="shrink-0 p-4 sm:px-6 sm:pb-4 sm:pt-5">
                                <Input
                                    density="compact"
                                    aria-label={t({
                                        id: 'editor.body_images.search',
                                        message: 'Find images by post title'
                                    })}
                                    placeholder={t({
                                        id: 'editor.body_images.search',
                                        message: 'Find images by post title'
                                    })}
                                    leftIcon={<Search className="h-4 w-4" />}
                                    value={query}
                                    onChange={(event) => {
                                        setQuery(event.target.value);
                                        setPage(1);
                                        setItems([]);
                                    }}
                                />
                            </div>
                            <div className="min-h-0 flex-1 overflow-auto px-4 pb-6 sm:px-6" aria-busy={loading}>
                                {preparing ? (
                                    <div className="flex flex-col items-center gap-3 py-12 text-center" role="status">
                                        <Image className="h-8 w-8 text-content-hint" aria-hidden="true" />
                                        <h2 className="text-sm font-semibold">
                                            <Trans id="editor.body_images.preparing">
                                                Your image library is being prepared
                                            </Trans>
                                        </h2>
                                        <p className="max-w-sm text-sm leading-relaxed text-content-secondary">
                                            <Trans id="editor.body_images.preparing_description">
                                                Previously used images will appear here shortly. You can upload new
                                                images now.
                                            </Trans>
                                        </p>
                                        <Button variant="secondary" size="sm" onClick={() => setTab('upload')}>
                                            <Trans id="editor.body_images.upload_now">Upload images</Trans>
                                        </Button>
                                    </div>
                                ) : error ? (
                                    <div className="py-12 text-center">
                                        <p role="alert" className="text-sm text-danger">
                                            {error}
                                        </p>
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            className="mt-4"
                                            onClick={() => setReload((value) => value + 1)}
                                        >
                                            <Trans id="editor.images.retry">Try again</Trans>
                                        </Button>
                                    </div>
                                ) : (
                                    <>
                                        {items.length === 0 && (
                                            <div
                                                className="py-16 text-center text-sm text-content-secondary"
                                                role="status"
                                            >
                                                {loading
                                                    ? t({ id: 'editor.images.loading', message: 'Loading images…' })
                                                    : query
                                                      ? t({
                                                            id: 'editor.images.no_results',
                                                            message: 'No matching images.'
                                                        })
                                                      : t({
                                                            id: 'editor.body_images.empty',
                                                            message:
                                                                'Images used in your posts and drafts will appear here.'
                                                        })}
                                                {!loading && query && (
                                                    <Button
                                                        className="mx-auto mt-4 block"
                                                        variant="secondary"
                                                        size="sm"
                                                        onClick={() => {
                                                            setQuery('');
                                                            setPage(1);
                                                            setItems([]);
                                                        }}
                                                    >
                                                        <Trans id="editor.images.reset">Reset search</Trans>
                                                    </Button>
                                                )}
                                            </div>
                                        )}
                                        <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
                                            {items.map((image) => (
                                                <li key={image.url}>
                                                    <button
                                                        type="button"
                                                        className="w-full min-w-0 rounded-lg text-left"
                                                        aria-label={selectLabel(image)}
                                                        aria-pressed={selected.some((item) => item.url === image.url)}
                                                        onClick={() => {
                                                            setSelected((current) =>
                                                                current.some((item) => item.url === image.url)
                                                                    ? current.filter((item) => item.url !== image.url)
                                                                    : [...current, image]
                                                            );
                                                        }}
                                                    >
                                                        <span
                                                            className={cx(
                                                                'relative block aspect-[4/3] overflow-hidden rounded-lg border border-line bg-surface-subtle',
                                                                selected.some((item) => item.url === image.url) &&
                                                                    'border-action ring-2 ring-action'
                                                            )}
                                                        >
                                                            <img
                                                                src={coverThumbnail(image.url)}
                                                                alt={image.title}
                                                                className="h-full w-full object-cover"
                                                                loading="lazy"
                                                            />
                                                            {selected.some((item) => item.url === image.url) && (
                                                                <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-action text-content-inverted">
                                                                    <Check className="h-4 w-4" aria-hidden="true" />
                                                                </span>
                                                            )}
                                                        </span>
                                                        <span className="mt-2.5 block truncate text-[0.8125rem]">
                                                            {image.title ||
                                                                t({
                                                                    id: 'editor.common.untitled',
                                                                    message: 'Untitled'
                                                                })}
                                                        </span>
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                        {hasNext && (
                                            <Button
                                                className="mx-auto mt-4 flex"
                                                variant="secondary"
                                                size="sm"
                                                disabled={loading}
                                                onClick={() => setPage((value) => value + 1)}
                                            >
                                                <Trans id="editor.images.more">Load more</Trans>
                                            </Button>
                                        )}
                                    </>
                                )}
                            </div>
                        </Tabs.Content>
                    </Tabs.Root>
                    <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:gap-4 sm:px-6 sm:py-4">
                        <p className="text-xs font-medium sm:text-sm" role="status">
                            {selectedCount > 0 ? (
                                <Plural
                                    id="editor.body_images.selected"
                                    value={selectedCount}
                                    one="# image selected"
                                    other="# images selected"
                                />
                            ) : (
                                t({ id: 'editor.images.choose', message: 'Choose an image' })
                            )}
                        </p>
                        <div className="flex gap-2">
                            <Button className="max-sm:hidden" variant="secondary" onClick={onDismiss}>
                                <Trans id="common.cancel">Cancel</Trans>
                            </Button>
                            <Button
                                density="compact"
                                disabled={selectedCount === 0 || (tab === 'library' && preparing)}
                                leftIcon={<ImagePlus className="h-4 w-4" />}
                                onClick={() => {
                                    if (tab === 'upload') onFiles(files.map(({ file }) => file));
                                    else onImages(selected);
                                    onDismiss();
                                }}
                            >
                                <Trans id="editor.body_images.insert">Insert into post</Trans>
                            </Button>
                        </div>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default PostBodyImageDialog;
