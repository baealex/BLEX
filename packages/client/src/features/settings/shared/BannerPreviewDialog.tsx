import { Trans, useLingui } from '@lingui/react/macro';
import { Dialog } from '~/ui/dialog';
import { IconButton } from '~/ui/icon-button';
import { Eye, Info, Layers3, Loader2, X } from '~/ui/icons';
import { DIM_OVERLAY_DEFAULT, ENTRANCE_DURATION } from '~/ui/design-tokens';
import { cx } from '~/ui/lib/classnames';
import { normalizeLocale } from '~/i18n/locale';
import { SIDEBAR_BANNER_MIN_VIEWPORT, bannerTypeOf, type BannerPosition } from './bannerI18n';

export type BannerPreviewState =
    | { status: 'loading' }
    | { status: 'ready'; html: string }
    | { status: 'error'; message: string };

interface BannerPreviewDialogProps {
    isOpen: boolean;
    position: BannerPosition;
    preview: BannerPreviewState;
    onClose: () => void;
}

const BODY_LINES = [
    { id: 'first', width: 'w-full' },
    { id: 'second', width: 'w-11/12' },
    { id: 'third', width: 'w-full' },
    { id: 'fourth', width: 'w-4/5' },
    { id: 'fifth', width: 'w-full' },
    { id: 'sixth', width: 'w-10/12' },
    { id: 'last', width: 'w-2/3' }
];

const BannerPreviewDialog = ({ isOpen, position, preview, onClose }: BannerPreviewDialogProps) => {
    const { i18n, t } = useLingui();
    const locale = normalizeLocale(i18n.locale);
    const todayLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date());
    const isSidebar = bannerTypeOf(position) === 'sidebar';
    const minWidth = SIDEBAR_BANNER_MIN_VIEWPORT;

    const banner = (slot: BannerPosition) => {
        if (slot !== position || preview.status !== 'ready') return null;
        return <div className="article-banner" dangerouslySetInnerHTML={{ __html: preview.html }} />;
    };

    return (
        <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay
                    className={`fixed inset-0 ${DIM_OVERLAY_DEFAULT} z-[70] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0`}
                />
                <Dialog.Content
                    className={cx(
                        'fixed inset-0 z-[80] flex flex-col overflow-hidden bg-surface focus:outline-none',
                        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0',
                        `${ENTRANCE_DURATION} ease-in-out motion-reduce:animate-none motion-reduce:transition-none`
                    )}
                >
                    <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-elevated px-4 py-3 sm:px-5">
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <Eye aria-hidden="true" className="h-5 w-5 shrink-0 text-content-hint" />
                                <Dialog.Title className="truncate text-base font-semibold text-content sm:text-lg">
                                    <Trans id="settings.banners.preview.title">Banner preview</Trans>
                                </Dialog.Title>
                            </div>
                            <Dialog.Description className="mt-1 text-xs text-content-secondary">
                                <Trans id="settings.banners.preview.description">
                                    Shows the banner on a sample post the way readers see it
                                </Trans>
                            </Dialog.Description>
                        </div>
                        <Dialog.Close asChild>
                            <IconButton
                                size="sm"
                                aria-label={t({
                                    id: 'settings.banners.preview.close',
                                    message: 'Close preview'
                                })}
                                title={t({
                                    id: 'settings.banners.preview.close',
                                    message: 'Close preview'
                                })}
                            >
                                <X className="h-5 w-5" />
                            </IconButton>
                        </Dialog.Close>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {isSidebar && (
                            <div className="flex items-start gap-2 border-b border-line bg-surface-subtle px-4 py-3 text-sm text-content-secondary sm:px-5 xl:hidden">
                                <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                                <p>
                                    <Trans id="settings.banners.preview.sidebar_hidden">
                                        Sidebar banners appear only on screens at least {minWidth}px wide. Widen the
                                        window to see this banner.
                                    </Trans>
                                </p>
                            </div>
                        )}
                        {preview.status === 'loading' && (
                            <div
                                className="flex items-center justify-center py-6"
                                role="status"
                                aria-label={t({
                                    id: 'settings.banners.preview.loading',
                                    message: 'Loading preview'
                                })}
                            >
                                <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-content-hint" />
                            </div>
                        )}
                        {preview.status === 'error' && (
                            <p
                                role="alert"
                                className="border-b border-danger-line bg-danger-surface px-4 py-3 text-sm font-medium text-danger sm:px-5"
                            >
                                {preview.message}
                            </p>
                        )}

                        <div className="px-4 md:px-6" inert>
                            <div className="post-detail-layout">
                                <aside className="post-detail-sidebar">
                                    <div className="sticky top-6 space-y-4">{banner('left')}</div>
                                </aside>

                                <div className="post-detail-main mt-6 pb-16">
                                    <article lang={locale}>
                                        <div className="mb-12 sm:mb-16">
                                            <div className="mb-6 flex items-center gap-2">
                                                <span className="inline-flex items-center gap-1.5 rounded-full bg-action px-3 py-1 text-xs font-semibold text-content-inverted">
                                                    <Layers3 aria-hidden="true" className="h-3 w-3 opacity-70" />
                                                    <Trans id="settings.banners.preview.series">Series</Trans>
                                                </span>
                                                <span className="text-xs font-medium text-content-hint">1 / 5</span>
                                            </div>
                                            <h2 className="mb-3 break-words text-2xl font-bold leading-tight tracking-tight text-content sm:text-3xl lg:text-4xl">
                                                <Trans id="settings.banners.preview.post_title">
                                                    Your post title appears here
                                                </Trans>
                                            </h2>
                                            <p className="mb-8 text-lg font-medium leading-relaxed text-content-secondary sm:text-xl">
                                                <Trans id="settings.banners.preview.post_subtitle">
                                                    Your post subtitle appears here
                                                </Trans>
                                            </p>
                                            <div className="flex items-center gap-4 border-b border-line-light pb-8 text-sm">
                                                <div className="h-10 w-10 rounded-full bg-line ring-2 ring-line-light" />
                                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                    <span className="font-semibold text-content">
                                                        <Trans id="settings.banners.preview.author">Author</Trans>
                                                    </span>
                                                    <span className="text-content-hint">·</span>
                                                    <span className="text-content-secondary">{todayLabel}</span>
                                                    <span className="text-content-hint">·</span>
                                                    <span className="text-content-secondary">
                                                        <Trans id="settings.banners.preview.reading_time">
                                                            5 min read
                                                        </Trans>
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {position === 'top' && <div className="mb-16 space-y-4">{banner('top')}</div>}

                                        <div className="mb-16 space-y-4" aria-hidden="true">
                                            {BODY_LINES.map((line) => (
                                                <div
                                                    key={line.id}
                                                    className={cx('h-4 rounded-full bg-surface-subtle', line.width)}
                                                />
                                            ))}
                                        </div>

                                        {position === 'bottom' && (
                                            <div className="mb-16 space-y-4">{banner('bottom')}</div>
                                        )}

                                        <div className="flex flex-wrap gap-2">
                                            <span className="inline-flex items-center rounded-full border border-line-light bg-surface-subtle px-4 py-2 text-sm font-medium text-content-secondary">
                                                <Trans id="settings.banners.preview.tag1">#tag1</Trans>
                                            </span>
                                            <span className="inline-flex items-center rounded-full border border-line-light bg-surface-subtle px-4 py-2 text-sm font-medium text-content-secondary">
                                                <Trans id="settings.banners.preview.tag2">#tag2</Trans>
                                            </span>
                                            <span className="inline-flex items-center rounded-full border border-line-light bg-surface-subtle px-4 py-2 text-sm font-medium text-content-secondary">
                                                <Trans id="settings.banners.preview.tag3">#tag3</Trans>
                                            </span>
                                        </div>
                                    </article>
                                </div>

                                <aside className="post-detail-sidebar">
                                    <div className="sticky top-6 space-y-4">
                                        <div className="space-y-2" aria-hidden="true">
                                            <div className="h-3 w-1/2 rounded-full bg-surface-subtle" />
                                            <div className="h-3 w-3/4 rounded-full bg-surface-subtle" />
                                            <div className="h-3 w-2/3 rounded-full bg-surface-subtle" />
                                        </div>
                                        {banner('right')}
                                    </div>
                                </aside>
                            </div>
                        </div>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default BannerPreviewDialog;
