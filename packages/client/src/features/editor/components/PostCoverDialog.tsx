import { useEffect, useRef, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import type { CoverImage, CoverImageLibrary } from '@blex/contracts/cover-images';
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
    onFile: (file: File) => void;
    onImage: (url: string) => void;
    onDismiss: () => void;
    onClose: () => void;
}

const PostCoverDialog = ({ uploadLimit, onFile, onImage, onDismiss, onClose }: Props) => {
    const { t } = useLingui();
    const [tab, setTab] = useState('upload');
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState('');
    const [selected, setSelected] = useState<CoverImage | null>(null);
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [items, setItems] = useState<CoverImage[]>([]);
    const [hasNext, setHasNext] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [reload, setReload] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const loadFailed = t({ id: 'editor.images.load_failed', message: 'Could not load images. Please try again.' });
    const selectLabel = (image: CoverImage) => {
        const title = image.title || t({ id: 'editor.common.untitled', message: 'Untitled' });
        return t({ id: 'editor.images.select', message: `Select image from ${title}` });
    };
    useEffect(() => {
        const url = file ? URL.createObjectURL(file) : '';
        setPreview(url);
        return () => {
            if (url) URL.revokeObjectURL(url);
        };
    }, [file]);
    useEffect(() => {
        if (tab !== 'library') return;
        const controller = new AbortController();
        setLoading(true);
        setError('');
        const timer = window.setTimeout(
            async () => {
                try {
                    const params = new URLSearchParams({ search: query, page: String(page) });
                    const { data } = await http.get<Response<CoverImageLibrary>>(`v1/images/covers?${params}`, {
                        signal: controller.signal
                    });
                    if (controller.signal.aborted) return;
                    if (data.status !== 'DONE') throw new Error(data.errorMessage || loadFailed);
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
                    if (!controller.signal.aborted)
                        setError(
                            failure instanceof Error && !('isAxiosError' in failure) ? failure.message : loadFailed
                        );
                } finally {
                    if (!controller.signal.aborted) setLoading(false);
                }
            },
            query ? 200 : 0
        );
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [tab, query, page, reload, loadFailed]);
    const pickFile = (incoming: FileList | null) => {
        if (!incoming?.length) return;
        if (incoming.length > 1) {
            setError(t({ id: 'editor.images.one_cover', message: 'Choose one cover image.' }));
            return;
        }
        const next = incoming[0];
        if (
            !ACCEPTED_IMAGE_TYPES.some((type) => type === next.type) &&
            !ACCEPTED_IMAGE_EXTENSIONS.some((extension) => next.name.toLowerCase().endsWith(`.${extension}`))
        ) {
            setError(t({ id: 'editor.images.invalid_file', message: 'Choose an image file.' }));
            return;
        }
        if (uploadLimit && next.size > uploadLimit.maxBytes) {
            setError(uploadLimit.describe());
            return;
        }
        setError('');
        setFile(next);
        setSelected(null);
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
                                    <Trans id="editor.images.cover_title">Choose a cover image</Trans>
                                </Dialog.Title>
                            </div>
                            <Dialog.Description className="mt-1 text-xs leading-relaxed text-content-secondary sm:text-[0.8125rem]">
                                <Trans id="editor.images.cover_description">
                                    Choose one image for this post’s cover.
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
                                <Trans id="editor.images.existing_covers">Uploaded covers</Trans>
                            </Tabs.Trigger>
                        </Tabs.List>
                        <Tabs.Content value="upload" className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
                            <div className="mx-auto flex h-full max-w-[760px] flex-col">
                                <input
                                    ref={input}
                                    type="file"
                                    accept={ACCEPTED_IMAGE_INPUT_TYPES}
                                    hidden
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
                                        <Trans id="editor.cover.upload_title">Upload one image</Trans>
                                    </h2>
                                    <p className="text-[0.8125rem] leading-relaxed text-content-secondary">
                                        <Trans id="editor.cover.upload_description">
                                            Drag an image here or choose a file from your device.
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
                                {file && (
                                    <div className="mt-4 flex items-center gap-4 rounded-lg border border-line p-4">
                                        <img
                                            className="h-16 w-16 rounded-md object-cover"
                                            src={preview || undefined}
                                            alt={file.name}
                                        />
                                        <p className="min-w-0 break-all text-sm">{file.name}</p>
                                    </div>
                                )}
                            </div>
                        </Tabs.Content>
                        <Tabs.Content value="library" className="flex min-h-0 flex-1 flex-col">
                            <div className="shrink-0 p-4 sm:px-6 sm:pb-4 sm:pt-5">
                                <Input
                                    density="compact"
                                    aria-label={t({
                                        id: 'editor.images.search_covers',
                                        message: 'Find covers by post title'
                                    })}
                                    placeholder={t({
                                        id: 'editor.images.search_covers',
                                        message: 'Find covers by post title'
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
                                {error ? (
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
                                                            id: 'editor.images.empty_covers',
                                                            message:
                                                                'Covers used in your posts and drafts will appear here.'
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
                                                        aria-pressed={selected?.url === image.url}
                                                        onClick={() => {
                                                            setFile(null);
                                                            setSelected((current) =>
                                                                current?.url === image.url ? null : image
                                                            );
                                                        }}
                                                    >
                                                        <span
                                                            className={cx(
                                                                'relative block aspect-[4/3] overflow-hidden rounded-lg border border-line bg-surface-subtle',
                                                                selected?.url === image.url &&
                                                                    'border-action ring-2 ring-action'
                                                            )}
                                                        >
                                                            <img
                                                                src={coverThumbnail(image.url)}
                                                                alt={image.title}
                                                                className="h-full w-full object-cover"
                                                                loading="lazy"
                                                            />
                                                            {selected?.url === image.url && (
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
                            {file || selected
                                ? t({ id: 'editor.images.cover_selected', message: '1 cover image selected' })
                                : t({ id: 'editor.images.choose', message: 'Choose an image' })}
                        </p>
                        <div className="flex gap-2">
                            <Button className="max-sm:hidden" variant="secondary" onClick={onDismiss}>
                                <Trans id="common.cancel">Cancel</Trans>
                            </Button>
                            <Button
                                density="compact"
                                disabled={!file && !selected}
                                leftIcon={<ImagePlus className="h-4 w-4" />}
                                onClick={() => {
                                    if (file) onFile(file);
                                    else if (selected) onImage(selected.url);
                                    onDismiss();
                                }}
                            >
                                <Trans id="editor.images.use_cover">Use as cover</Trans>
                            </Button>
                        </div>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default PostCoverDialog;
