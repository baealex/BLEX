import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { useNavigate, useBlocker } from '@tanstack/react-router';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { FloatingBarDivider, FloatingBottomBar } from '~/ui/floating-bottom-bar';
import { ArrowLeft, Eye, Info, Send } from '~/ui/icons';
import { CodeEditor } from '~/components/CodeEditor';
import { Button, Input } from '~/components/shared';
import { useConfirm } from '~/hooks/useConfirm';
import { toast } from '~/utils/toast';
import { cx } from '~/ui/lib/classnames';
import {
    getBanner,
    getGlobalBanner,
    createBanner,
    updateBanner,
    deleteBanner,
    createGlobalBanner,
    updateGlobalBanner,
    deleteGlobalBanner,
    previewBannerHtml,
    type BannerCreateData
} from '~/lib/api/settings';
import BannerImageField from './BannerImageField';
import { imageBannerHtml, readImageBanner } from './imageBanner';
import BannerPreviewDialog, { type BannerPreviewState } from './BannerPreviewDialog';
import {
    SIDEBAR_BANNER_MIN_VIEWPORT,
    bannerImageSizes,
    bannerPositionOptions,
    bannerPositionPlacementMessages,
    bannerTypeOf,
    type BannerPosition
} from './bannerI18n';

type BannerScope = 'user' | 'global';
type BannerKind = 'image' | 'html';

interface BannerFormInputs {
    kind: BannerKind;
    title: string;
    contentHtml: string;
    imageUrl: string;
    imageAlt: string;
    linkUrl: string;
    position: BannerPosition;
}

const defaultValues: BannerFormInputs = {
    kind: 'image',
    title: '',
    contentHtml: '',
    imageUrl: '',
    imageAlt: '',
    linkUrl: '',
    position: 'top'
};

const NAME_LIMIT = 100;

const imageContent = (values: BannerFormInputs) => ({
    imageUrl: values.imageUrl,
    imageAlt: values.imageAlt.trim(),
    linkUrl: values.linkUrl.trim()
});

const bannerHtml = (values: BannerFormInputs) =>
    values.kind === 'image' ? imageBannerHtml(imageContent(values)) : values.contentHtml;

const isBannerLink = (value: string) => {
    const link = value.trim();
    if (!link) return true;
    if (/^[/\\]{2}/.test(link) || /[\\\s]/.test(link)) return false;
    if (link.startsWith('/')) return true;
    return /^https?:\/\/[^/]/i.test(link) && URL.canParse(link);
};

const PositionGlyph = ({ slot }: { slot: BannerPosition }) => {
    const part = (active: boolean) => (active ? 'bg-content' : 'bg-line');
    return (
        <span
            aria-hidden="true"
            className="grid h-8 w-12 shrink-0 grid-cols-[6px_1fr_6px] gap-[3px] rounded-md border border-line bg-surface p-[3px]"
        >
            <span className={cx('rounded-[2px]', part(slot === 'left'))} />
            <span className="flex flex-col gap-[3px]">
                <span className={cx('h-[5px] rounded-[2px]', part(slot === 'top'))} />
                <span className="flex-1 rounded-[2px] bg-line-light" />
                <span className={cx('h-[5px] rounded-[2px]', part(slot === 'bottom'))} />
            </span>
            <span className={cx('rounded-[2px]', part(slot === 'right'))} />
        </span>
    );
};

interface BannerEditorBaseProps {
    scope: BannerScope;
    bannerId?: number;
}

const BannerEditorBase = ({ scope, bannerId }: BannerEditorBaseProps) => {
    const { i18n, t } = useLingui();
    const isGlobal = scope === 'global';
    const isEditMode = bannerId !== undefined;
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { confirm } = useConfirm();
    const allowNavigationRef = useRef(false);
    const previewRequestRef = useRef(0);
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const [preview, setPreview] = useState<BannerPreviewState>({ status: 'loading' });
    const positionGroup = useId();
    const kindGroup = useId();
    const bannerSchema = useMemo(
        () =>
            z
                .object({
                    kind: z.enum(['image', 'html']),
                    title: z.string(),
                    contentHtml: z.string(),
                    imageUrl: z.string(),
                    imageAlt: z.string(),
                    linkUrl: z.string(),
                    position: z.enum(['top', 'bottom', 'left', 'right'])
                })
                .superRefine((value, context) => {
                    const issue = (path: keyof BannerFormInputs, message: string) =>
                        context.addIssue({ code: 'custom', path: [path], message });

                    if (value.kind === 'image') {
                        if (!value.imageUrl) {
                            issue(
                                'imageUrl',
                                t({
                                    id: 'settings.banners.validation.image_required',
                                    message: 'Choose a banner image.'
                                })
                            );
                        }
                        const imageAlt = value.imageAlt.trim();
                        if (!imageAlt) {
                            issue(
                                'imageAlt',
                                t({
                                    id: 'settings.banners.validation.image_alt_required',
                                    message: 'Describe what the banner image shows.'
                                })
                            );
                        } else if (imageAlt.length > NAME_LIMIT) {
                            issue(
                                'imageAlt',
                                t({
                                    id: 'settings.banners.validation.image_alt_max_length',
                                    message: 'Image descriptions must be 100 characters or fewer.'
                                })
                            );
                        }
                        if (!isBannerLink(value.linkUrl)) {
                            issue(
                                'linkUrl',
                                t({
                                    id: 'settings.banners.validation.link_invalid',
                                    message: 'Enter a link that starts with https://, http://, or /.'
                                })
                            );
                        }
                        return;
                    }

                    const title = value.title.trim();
                    if (!title) {
                        issue(
                            'title',
                            t({
                                id: 'settings.banners.validation.title_required',
                                message: 'Enter a banner name.'
                            })
                        );
                    } else if (title.length > NAME_LIMIT) {
                        issue(
                            'title',
                            t({
                                id: 'settings.banners.validation.title_max_length',
                                message: 'Banner names must be 100 characters or fewer.'
                            })
                        );
                    }
                    if (!value.contentHtml.trim()) {
                        issue(
                            'contentHtml',
                            t({
                                id: 'settings.banners.validation.html_required',
                                message: 'Enter banner HTML.'
                            })
                        );
                    }
                }),
        [t]
    );

    const { data: bannerDetail } = useSuspenseQuery({
        queryKey: [isGlobal ? 'global-banner-detail' : 'banner-detail', bannerId],
        queryFn: async () => {
            if (!bannerId) {
                return null;
            }

            const { data } = isGlobal ? await getGlobalBanner(bannerId) : await getBanner(bannerId);
            if (data.status === 'DONE') {
                return data.body;
            }

            throw new Error(
                data.errorMessage ||
                    i18n._({
                        id: 'settings.banners.editor.load_failed',
                        message:
                            '{scope, select, global {Could not load the global banner.} other {Could not load the banner.}}',
                        values: { scope }
                    })
            );
        }
    });

    const {
        register,
        handleSubmit,
        control,
        watch,
        setValue,
        getValues,
        reset,
        formState: { errors, isDirty }
    } = useForm<BannerFormInputs>({
        resolver: zodResolver(bannerSchema),
        defaultValues
    });

    const navigateToList = (replace = false) => {
        if (isGlobal) {
            navigate({
                to: '/admin-settings/global-banners',
                replace
            });
            return;
        }

        navigate({
            to: '/settings/banners',
            replace
        });
    };

    useEffect(() => {
        if (!bannerDetail) {
            reset(defaultValues);
            return;
        }

        const image = readImageBanner(bannerDetail.contentHtml);
        reset({
            kind: image ? 'image' : 'html',
            title: bannerDetail.title,
            contentHtml: bannerDetail.contentHtml,
            imageUrl: image?.imageUrl ?? '',
            imageAlt: image?.imageAlt ?? '',
            linkUrl: image?.linkUrl ?? '',
            position: bannerDetail.position
        });
    }, [bannerDetail, reset]);

    useBlocker({
        shouldBlockFn: async () => {
            if (!isDirty || allowNavigationRef.current) return false;

            const confirmed = await confirm({
                title: t({
                    id: 'settings.banners.editor.unsaved.title',
                    message: 'Unsaved changes'
                }),
                message: t({
                    id: 'settings.banners.editor.unsaved.message',
                    message: 'Your changes have not been saved. Leave this page?'
                }),
                confirmText: t({
                    id: 'settings.banners.editor.unsaved.leave',
                    message: 'Leave'
                }),
                variant: 'danger'
            });
            return !confirmed;
        },
        enableBeforeUnload: () => isDirty && !allowNavigationRef.current
    });

    const invalidateQueries = () => {
        queryClient.invalidateQueries({ queryKey: [isGlobal ? 'global-banners' : 'banners'] });
        queryClient.invalidateQueries({ queryKey: [isGlobal ? 'global-banner-detail' : 'banner-detail'] });
    };

    const createMutation = useMutation({
        mutationFn: (payload: BannerCreateData) => (isGlobal ? createGlobalBanner(payload) : createBanner(payload)),
        onSuccess: ({ data }) => {
            if (data.status === 'ERROR') {
                toast.error(
                    data.errorMessage ||
                        i18n._({
                            id: 'settings.banners.create.failed',
                            message:
                                '{scope, select, global {Could not create the global banner.} other {Could not create the banner.}}',
                            values: { scope }
                        })
                );
                return;
            }

            toast.success(
                i18n._({
                    id: 'settings.banners.create.success',
                    message: '{scope, select, global {Global banner created.} other {Banner created.}}',
                    values: { scope }
                })
            );
            invalidateQueries();
            allowNavigationRef.current = true;
            navigateToList(true);
        },
        onError: () => {
            toast.error(
                i18n._({
                    id: 'settings.banners.create.failed',
                    message:
                        '{scope, select, global {Could not create the global banner.} other {Could not create the banner.}}',
                    values: { scope }
                })
            );
        }
    });

    const updateMutation = useMutation({
        mutationFn: (payload: BannerCreateData) => {
            if (!bannerId) {
                throw new Error('bannerId is required');
            }

            return isGlobal ? updateGlobalBanner(bannerId, payload) : updateBanner(bannerId, payload);
        },
        onSuccess: ({ data }) => {
            if (data.status === 'ERROR') {
                toast.error(
                    data.errorMessage ||
                        i18n._({
                            id: 'settings.banners.update.failed',
                            message:
                                '{scope, select, global {Could not update the global banner.} other {Could not update the banner.}}',
                            values: { scope }
                        })
                );
                return;
            }

            toast.success(
                i18n._({
                    id: 'settings.banners.update.success',
                    message: '{scope, select, global {Global banner updated.} other {Banner updated.}}',
                    values: { scope }
                })
            );
            invalidateQueries();
            allowNavigationRef.current = true;
            navigateToList(true);
        },
        onError: () => {
            toast.error(
                i18n._({
                    id: 'settings.banners.update.failed',
                    message:
                        '{scope, select, global {Could not update the global banner.} other {Could not update the banner.}}',
                    values: { scope }
                })
            );
        }
    });

    const deleteMutation = useMutation({
        mutationFn: () => {
            if (!bannerId) {
                throw new Error('bannerId is required');
            }

            return isGlobal ? deleteGlobalBanner(bannerId) : deleteBanner(bannerId);
        },
        onSuccess: ({ data }) => {
            if (data.status === 'ERROR') {
                toast.error(
                    data.errorMessage ||
                        i18n._({
                            id: 'settings.banners.delete.failed',
                            message:
                                '{scope, select, global {Could not delete the global banner.} other {Could not delete the banner.}}',
                            values: { scope }
                        })
                );
                return;
            }

            toast.success(
                i18n._({
                    id: 'settings.banners.delete.success',
                    message: '{scope, select, global {Global banner deleted.} other {Banner deleted.}}',
                    values: { scope }
                })
            );
            invalidateQueries();
            allowNavigationRef.current = true;
            navigateToList(true);
        },
        onError: () => {
            toast.error(
                i18n._({
                    id: 'settings.banners.delete.failed',
                    message:
                        '{scope, select, global {Could not delete the global banner.} other {Could not delete the banner.}}',
                    values: { scope }
                })
            );
        }
    });

    const kind = watch('kind');
    const position = watch('position');
    const title = watch('title');
    const contentHtml = watch('contentHtml');
    const imageUrl = watch('imageUrl');
    const imageAlt = watch('imageAlt');
    const bannerType = bannerTypeOf(position);
    const size = bannerImageSizes[bannerType];
    const bannerName = kind === 'image' ? imageAlt.trim() : title.trim();
    const hasPreviewContent = kind === 'image' ? imageUrl.length > 0 : contentHtml.trim().length > 0;
    const minWidth = SIDEBAR_BANNER_MIN_VIEWPORT;
    const sizeWidth = size.width;
    const sizeHeight = size.height;
    const sizeRatio = size.ratioLabel;

    const openPreview = async () => {
        const request = previewRequestRef.current + 1;
        previewRequestRef.current = request;
        setPreview({ status: 'loading' });
        setIsPreviewOpen(true);
        const failed = t({
            id: 'settings.banners.preview.failed',
            message: 'Could not load the preview.'
        });
        let next: BannerPreviewState;
        try {
            const { data } = await previewBannerHtml(scope, bannerHtml(getValues()));
            next =
                data.status === 'DONE'
                    ? { status: 'ready', html: data.body.html }
                    : { status: 'error', message: data.errorMessage || failed };
        } catch {
            next = { status: 'error', message: failed };
        }
        if (previewRequestRef.current === request) setPreview(next);
    };

    const closePreview = () => {
        previewRequestRef.current += 1;
        setIsPreviewOpen(false);
    };

    const chooseKind = (next: BannerKind) => {
        const values = getValues();
        if (next === values.kind) return;
        const change = { shouldDirty: true, shouldValidate: false };
        if (next === 'html' && values.imageUrl && (!values.contentHtml.trim() || readImageBanner(values.contentHtml))) {
            setValue('contentHtml', imageBannerHtml(imageContent(values)), change);
            if (!values.title.trim()) setValue('title', values.imageAlt.trim(), change);
        }
        const image = next === 'image' && !values.imageUrl ? readImageBanner(values.contentHtml) : null;
        if (image) {
            setValue('imageUrl', image.imageUrl, change);
            setValue('imageAlt', image.imageAlt, change);
            setValue('linkUrl', image.linkUrl, change);
        }
        setValue('kind', next, change);
    };

    const handleDelete = async () => {
        const confirmMessage = bannerName
            ? i18n._({
                  id: 'settings.banners.editor.delete.confirm_named',
                  message: 'Delete banner “{title}”?\n\nThis action cannot be undone.',
                  values: { title: bannerName }
              })
            : t({
                  id: 'settings.banners.editor.delete.confirm',
                  message: 'Delete this banner?\n\nThis action cannot be undone.'
              });

        const confirmed = await confirm({
            title: i18n._({
                id: 'settings.banners.delete.title',
                message: '{scope, select, global {Delete global banner} other {Delete banner}}',
                values: { scope }
            }),
            message: confirmMessage,
            confirmText: t({
                id: 'common.delete',
                message: 'Delete'
            }),
            variant: 'danger'
        });

        if (!confirmed) {
            return;
        }

        deleteMutation.mutate();
    };

    const onSubmit = (formData: BannerFormInputs) => {
        const placement = {
            bannerType: bannerTypeOf(formData.position),
            position: formData.position
        };
        const payload: BannerCreateData = {
            ...placement,
            title: formData.kind === 'image' ? formData.imageAlt.trim() : formData.title.trim(),
            contentHtml: bannerHtml(formData)
        };

        if (isEditMode) {
            updateMutation.mutate(payload);
            return;
        }

        createMutation.mutate(payload);
    };

    const isSaving = createMutation.isPending || updateMutation.isPending;
    const kindOptions: Array<{ value: BannerKind; label: string }> = [
        {
            value: 'image',
            label: t({
                id: 'settings.banners.editor.format.image',
                message: 'Image'
            })
        },
        {
            value: 'html',
            label: t({
                id: 'settings.banners.editor.format.html',
                message: 'HTML'
            })
        }
    ];

    return (
        <div className="min-h-screen bg-surface pb-28">
            <form onSubmit={handleSubmit(onSubmit)} noValidate>
                <div className="sticky top-0 z-10 border-b border-line bg-surface">
                    <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-4 px-4 md:px-6">
                        <button
                            type="button"
                            className="flex min-h-11 items-center gap-2 py-2 text-sm text-content-secondary transition-colors hover:text-content active:text-content-secondary [@media(pointer:fine)]:min-h-9"
                            onClick={() => navigateToList()}
                        >
                            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                            <span>
                                <Trans id="settings.banners.editor.back_to_list">Back to list</Trans>
                            </span>
                        </button>

                        <h1 className="truncate text-sm font-medium text-content-secondary">
                            {isEditMode && bannerName
                                ? bannerName
                                : isEditMode
                                  ? i18n._({
                                        id: 'settings.banners.editor.edit_title',
                                        message: '{scope, select, global {Edit global banner} other {Edit banner}}',
                                        values: { scope }
                                    })
                                  : i18n._({
                                        id: 'settings.banners.editor.create_title',
                                        message: '{scope, select, global {Create global banner} other {Create banner}}',
                                        values: { scope }
                                    })}
                        </h1>
                    </div>
                </div>

                <div className="mx-auto max-w-3xl space-y-10 px-4 pt-10 md:px-6">
                    <fieldset className="space-y-3">
                        <legend className="mb-3 ml-1 text-sm font-semibold text-content">
                            <Trans id="settings.banners.editor.format.label">Made with</Trans>
                        </legend>
                        <div className="inline-flex rounded-xl border border-line bg-surface-subtle p-1">
                            {kindOptions.map((option) => (
                                <label
                                    key={option.value}
                                    className={cx(
                                        'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg px-4 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-content [@media(pointer:fine)]:min-h-9',
                                        kind === option.value
                                            ? 'bg-surface-elevated text-content shadow-sm'
                                            : 'text-content-secondary hover:text-content'
                                    )}
                                >
                                    <input
                                        type="radio"
                                        name={kindGroup}
                                        value={option.value}
                                        checked={kind === option.value}
                                        onChange={() => chooseKind(option.value)}
                                        className="sr-only"
                                    />
                                    {option.label}
                                </label>
                            ))}
                        </div>
                        {kind === 'html' && (
                            <p className="ml-1 text-xs text-content-secondary">
                                <Trans id="settings.banners.editor.format.html_note">
                                    Most banners only need an image. With HTML, you check for yourself that the banner
                                    looks right on phones and in dark mode.
                                </Trans>
                            </p>
                        )}
                    </fieldset>

                    <fieldset className="space-y-3">
                        <legend className="mb-3 ml-1 text-sm font-semibold text-content">
                            <Trans id="settings.banners.editor.position.label">Where it appears</Trans>
                        </legend>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {bannerPositionOptions.map((slot) => {
                                const isSelected = slot === position;
                                const slotSize = bannerImageSizes[bannerTypeOf(slot)];
                                return (
                                    <label
                                        key={slot}
                                        className={cx(
                                            'flex min-h-11 cursor-pointer flex-col gap-2 rounded-xl border p-3 transition-colors duration-150 active:scale-[0.99] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-content',
                                            isSelected
                                                ? 'border-line-strong bg-surface-subtle ring-1 ring-line-strong'
                                                : 'border-line bg-surface hover:border-line-strong'
                                        )}
                                    >
                                        <input
                                            type="radio"
                                            name={positionGroup}
                                            value={slot}
                                            checked={isSelected}
                                            onChange={() =>
                                                setValue('position', slot, { shouldDirty: true, shouldValidate: false })
                                            }
                                            className="sr-only"
                                        />
                                        <PositionGlyph slot={slot} />
                                        <span className="text-sm font-semibold text-content">
                                            {i18n._(bannerPositionPlacementMessages[slot])}
                                        </span>
                                        {kind === 'image' && (
                                            <span className="text-xs text-content-secondary">
                                                {slotSize.width} × {slotSize.height}px · {slotSize.ratioLabel}
                                            </span>
                                        )}
                                    </label>
                                );
                            })}
                        </div>
                        <div className="ml-1 space-y-1 text-xs text-content-secondary">
                            {kind === 'image' && (
                                <p>
                                    <Trans id="settings.banners.editor.position.recommended_size">
                                        Recommended image: {sizeWidth} × {sizeHeight}px ({sizeRatio}). This is twice the
                                        displayed size so it stays sharp on high-resolution screens.
                                    </Trans>
                                </p>
                            )}
                            {bannerType === 'sidebar' ? (
                                <p className="flex items-start gap-1.5 font-medium text-content">
                                    <Info aria-hidden="true" className="mt-px h-4 w-4 shrink-0" />
                                    <Trans id="settings.banners.editor.position.sidebar_note">
                                        Sidebar banners appear only on screens at least {minWidth}px wide. Phones and
                                        tablets do not show them.
                                    </Trans>
                                </p>
                            ) : (
                                <>
                                    <p>
                                        <Trans id="settings.banners.editor.position.horizontal_note">
                                            Shown on every screen size, as wide as the post.
                                        </Trans>
                                    </p>
                                    {kind === 'image' && (
                                        <p>
                                            <Trans id="settings.banners.editor.position.image_text_note">
                                                On phones the banner shrinks to about a fifth of this size, so keep any
                                                text in the image large and short.
                                            </Trans>
                                        </p>
                                    )}
                                </>
                            )}
                        </div>
                    </fieldset>

                    {kind === 'image' ? (
                        <section className="space-y-6">
                            <BannerImageField
                                position={position}
                                imageUrl={imageUrl}
                                error={errors.imageUrl?.message}
                                onUpload={(url) =>
                                    setValue('imageUrl', url, { shouldDirty: true, shouldValidate: true })
                                }
                            />

                            <Input
                                density="compact"
                                label={t({
                                    id: 'settings.banners.editor.image_alt.label',
                                    message: 'Image description'
                                })}
                                placeholder={t({
                                    id: 'settings.banners.editor.image_alt.placeholder',
                                    message: 'e.g. Spring sale, 30% off all courses'
                                })}
                                helperText={t({
                                    id: 'settings.banners.editor.image_alt.helper',
                                    message:
                                        'Read aloud to people who cannot see the image, and used as the banner name in your list.'
                                })}
                                maxLength={NAME_LIMIT}
                                required
                                error={errors.imageAlt?.message}
                                {...register('imageAlt')}
                            />

                            <Input
                                density="compact"
                                type="url"
                                inputMode="url"
                                label={t({
                                    id: 'settings.banners.editor.link.label',
                                    message: 'Link (optional)'
                                })}
                                placeholder="https://"
                                helperText={t({
                                    id: 'settings.banners.editor.link.helper',
                                    message:
                                        'Readers who select the banner go to this address. Leave it empty to show only the image.'
                                })}
                                error={errors.linkUrl?.message}
                                {...register('linkUrl')}
                            />
                        </section>
                    ) : (
                        <section className="space-y-6">
                            <Input
                                density="compact"
                                label={t({
                                    id: 'settings.banners.editor.name.label',
                                    message: 'Banner name'
                                })}
                                placeholder={t({
                                    id: 'settings.banners.editor.name.placeholder',
                                    message: 'e.g. Main announcement banner'
                                })}
                                maxLength={NAME_LIMIT}
                                error={errors.title?.message}
                                {...register('title')}
                            />

                            <div className="space-y-2">
                                <div className="ml-1 block text-sm font-medium text-content-secondary">
                                    <Trans id="settings.banners.editor.html.label">Banner HTML</Trans>
                                </div>
                                <Controller
                                    name="contentHtml"
                                    control={control}
                                    render={({ field }) => (
                                        <CodeEditor
                                            ariaLabel={t({
                                                id: 'settings.banners.editor.html.label',
                                                message: 'Banner HTML'
                                            })}
                                            language="html"
                                            value={field.value}
                                            onChange={field.onChange}
                                            height="380px"
                                            error={errors.contentHtml?.message}
                                        />
                                    )}
                                />
                                <p className="ml-1 text-xs text-content-secondary">
                                    {isGlobal ? (
                                        <Trans id="settings.banners.editor.html.global_help">
                                            Scripts are removed when this banner appears on public pages. To add
                                            scripts, use Global code in site settings.
                                        </Trans>
                                    ) : (
                                        <Trans id="settings.banners.editor.html.user_help">
                                            Scripts are restricted in user banners.
                                        </Trans>
                                    )}
                                </p>
                            </div>
                        </section>
                    )}
                </div>

                <FloatingBottomBar>
                    {isEditMode && (
                        <>
                            <Button
                                density="compact"
                                type="button"
                                variant="ghost"
                                size="md"
                                isLoading={deleteMutation.isPending}
                                disabled={isSaving}
                                onClick={handleDelete}
                                className="!rounded-full !text-danger hover:!bg-danger-surface hover:!text-danger"
                            >
                                <Trans id="common.delete">Delete</Trans>
                            </Button>
                            <FloatingBarDivider />
                        </>
                    )}

                    <Button
                        density="compact"
                        type="button"
                        variant="ghost"
                        size="md"
                        className="!rounded-full"
                        leftIcon={<Eye aria-hidden="true" className="h-4 w-4" />}
                        disabled={!hasPreviewContent}
                        onClick={openPreview}
                    >
                        <Trans id="settings.banners.editor.preview">Preview</Trans>
                    </Button>

                    <Button
                        density="compact"
                        type="submit"
                        variant="primary"
                        className="!rounded-full"
                        leftIcon={!isSaving ? <Send className="h-4 w-4" /> : undefined}
                        isLoading={isSaving}
                        disabled={deleteMutation.isPending}
                    >
                        {isSaving ? (
                            <Trans id="common.saving">Saving</Trans>
                        ) : isEditMode ? (
                            <Trans id="common.update">Update</Trans>
                        ) : (
                            <Trans id="common.create">Create</Trans>
                        )}
                    </Button>
                </FloatingBottomBar>
            </form>

            <BannerPreviewDialog isOpen={isPreviewOpen} position={position} preview={preview} onClose={closePreview} />
        </div>
    );
};

export default BannerEditorBase;
