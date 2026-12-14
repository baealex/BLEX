import { cx } from '~/ui/lib/classnames';
import type { BannerType } from './bannerI18n';
import { readImageBanner } from './imageBanner';

interface BannerSummaryProps {
    contentHtml: string;
    bannerType: BannerType;
}

const BannerSummary = ({ contentHtml, bannerType }: BannerSummaryProps) => {
    const image = readImageBanner(contentHtml);

    if (!image) {
        return <p className="text-xs text-content-secondary leading-relaxed line-clamp-2 break-all">{contentHtml}</p>;
    }

    return (
        <div className="flex items-center gap-3">
            <img
                src={image.imageUrl}
                alt=""
                loading="lazy"
                className={cx(
                    'shrink-0 rounded-lg border border-line bg-surface-subtle object-cover',
                    bannerType === 'sidebar' ? 'h-20 w-16' : 'h-12 w-48 max-w-full'
                )}
            />
            {image.linkUrl && <p className="min-w-0 truncate text-xs text-content-secondary">{image.linkUrl}</p>}
        </div>
    );
};

export default BannerSummary;
