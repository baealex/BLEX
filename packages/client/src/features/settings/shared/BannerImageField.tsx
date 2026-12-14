import { useId, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { ImageCropDialog } from '~/components/shared';
import { uploadImage } from '~/lib/api/posts';
import { cx } from '~/ui/lib/classnames';
import { toast } from '~/utils/toast';
import { AlertTriangle, ImagePlus } from '~/ui/icons';
import { bannerImageSizes, bannerTypeOf, type BannerPosition } from './bannerI18n';

const RATIO_TOLERANCE = 0.02;

interface BannerImageFieldProps {
    position: BannerPosition;
    imageUrl: string;
    error?: string;
    onUpload: (url: string) => void;
}

const BannerImageField = ({ position, imageUrl, error, onUpload }: BannerImageFieldProps) => {
    const { t } = useLingui();
    const inputId = useId();
    const fileInput = useRef<HTMLInputElement>(null);
    const [sourceFile, setSourceFile] = useState<File | null>(null);
    const [cropFile, setCropFile] = useState<File | null>(null);
    const [loadedImage, setLoadedImage] = useState<{ url: string; ratio: number } | null>(null);
    const isSidebar = bannerTypeOf(position) === 'sidebar';
    const size = bannerImageSizes[bannerTypeOf(position)];
    const slotRatio = size.width / size.height;
    const isRatioMismatched =
        loadedImage !== null &&
        loadedImage.url === imageUrl &&
        Math.abs(loadedImage.ratio / slotRatio - 1) > RATIO_TOLERANCE;

    const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setSourceFile(file);
        setCropFile(file);
    };

    const handleCropComplete = async (croppedFile: File) => {
        const failed = t({
            id: 'settings.banners.editor.image.upload_failed',
            message: 'Could not upload the image.'
        });
        let uploadedUrl: string | null = null;
        try {
            const { data } = await uploadImage(croppedFile);
            if (data.status === 'DONE') uploadedUrl = data.body.url;
            else toast.error(data.errorMessage || failed);
        } catch {
            toast.error(failed);
        }
        if (!uploadedUrl) throw new Error(failed);
        onUpload(uploadedUrl);
    };

    const chooseAnotherImage = () => fileInput.current?.click();

    return (
        <div className="space-y-2">
            <p className="ml-1 block text-sm font-medium text-content-secondary" id={`${inputId}-label`}>
                <Trans id="settings.banners.editor.image.label">Image</Trans>
            </p>

            <label
                htmlFor={inputId}
                className={cx(
                    'group relative block cursor-pointer overflow-hidden rounded-2xl has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-content has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface',
                    isSidebar ? 'w-full max-w-[256px]' : 'w-full'
                )}
                style={{ aspectRatio: `${size.width} / ${size.height}` }}
            >
                {imageUrl ? (
                    <>
                        <img
                            src={imageUrl}
                            alt=""
                            className="h-full w-full bg-surface-subtle object-cover"
                            onLoad={(event) =>
                                setLoadedImage({
                                    url: imageUrl,
                                    ratio: event.currentTarget.naturalWidth / event.currentTarget.naturalHeight
                                })
                            }
                        />
                        <span className="absolute inset-0 flex items-center justify-center bg-surface/80 text-sm font-semibold text-content opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100">
                            <Trans id="settings.banners.editor.image.replace">Choose another image</Trans>
                        </span>
                    </>
                ) : (
                    <span
                        className={cx(
                            'flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 text-center transition-colors duration-150 group-hover:bg-surface-subtle',
                            error ? 'border-danger-line' : 'border-line'
                        )}
                    >
                        <ImagePlus aria-hidden="true" className="h-6 w-6 text-content-hint" />
                        <span className="text-sm font-semibold text-content-secondary">
                            <Trans id="settings.banners.editor.image.choose">Choose an image</Trans>
                        </span>
                    </span>
                )}
                <input
                    ref={fileInput}
                    id={inputId}
                    type="file"
                    accept="image/*"
                    aria-labelledby={`${inputId}-label`}
                    aria-describedby={`${inputId}-hint`}
                    onChange={handleFileChange}
                    className="sr-only"
                />
            </label>

            <p id={`${inputId}-hint`} className="ml-1 text-xs text-content-secondary">
                <Trans id="settings.banners.editor.image.hint">
                    You crop the image to this shape before it is uploaded.
                </Trans>
            </p>

            {isRatioMismatched && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning-line bg-warning-surface px-3 py-2 text-xs font-medium text-warning">
                    <span className="flex items-center gap-1.5">
                        <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
                        <Trans id="settings.banners.editor.image.ratio_mismatch">
                            This image has a different shape, so only its center shows here.
                        </Trans>
                    </span>
                    <button
                        type="button"
                        className="min-h-11 font-semibold underline underline-offset-2 [@media(pointer:fine)]:min-h-8"
                        onClick={() => (sourceFile ? setCropFile(sourceFile) : chooseAnotherImage())}
                    >
                        {sourceFile ? (
                            <Trans id="settings.banners.editor.image.recrop">Crop it again for this position</Trans>
                        ) : (
                            <Trans id="settings.banners.editor.image.replace">Choose another image</Trans>
                        )}
                    </button>
                </div>
            )}

            {error && <p className="ml-1 text-sm font-medium text-danger">{error}</p>}

            <ImageCropDialog
                isOpen={cropFile !== null}
                file={cropFile}
                title={t({
                    id: 'settings.banners.editor.image.crop_title',
                    message: 'Crop banner image'
                })}
                aspectRatio={slotRatio}
                outputWidth={size.width}
                outputHeight={size.height}
                onClose={() => setCropFile(null)}
                onComplete={handleCropComplete}
            />
        </div>
    );
};

export default BannerImageField;
