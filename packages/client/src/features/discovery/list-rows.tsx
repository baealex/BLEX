import type { ReactNode } from 'react';
import { SiteIcon } from '../../appearance/icons';
import { ui } from '../../i18n/public-ui.js';

export interface PostRowView {
    href: string;
    title: string;
    summary: string;
    image: string | null;
    date: { iso: string; text: string } | null;
    readTime: number;
    author?: string;
}

export function MetaDot(): ReactNode {
    return <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-content-hint" />;
}

function CoverImage({ src }: { src: string }): ReactNode {
    return (
        <img
            className="h-full w-full object-cover transition-transform duration-500 motion-safe:group-hover:scale-[1.03]"
            src={src}
            alt=""
            loading="lazy"
        />
    );
}

function BundleCover({ image }: { image: string | null }): ReactNode {
    const sheet = 'absolute inset-0 rounded-xl bg-surface ring-1 ring-line';
    return (
        <div className="relative mt-1.5 mr-1.5 aspect-[16/10] w-24 shrink-0 sm:mt-2 sm:mr-2 sm:w-36">
            <span
                aria-hidden="true"
                className={`${sheet} translate-x-1.5 -translate-y-1.5 sm:translate-x-2 sm:-translate-y-2`}
            />
            <span
                aria-hidden="true"
                className={`${sheet} translate-x-[3px] -translate-y-[3px] sm:translate-x-1 sm:-translate-y-1`}
            />
            <div className="relative flex h-full items-center justify-center overflow-hidden rounded-xl bg-surface-subtle text-content-hint ring-1 ring-line/80">
                {image ? <CoverImage src={image} /> : <SiteIcon name="stack-2" className="text-xl sm:text-2xl" />}
            </div>
        </div>
    );
}

export function ListRow({
    href,
    title,
    summary,
    meta,
    image,
    cover = 'single',
    heading: Heading = 'h3'
}: {
    href: string;
    title: string;
    summary: string;
    meta: ReactNode;
    image: string | null;
    cover?: 'single' | 'bundle';
    heading?: 'h2' | 'h3';
}): ReactNode {
    return (
        <li className="border-b border-line-light">
            <a href={href} className="group flex items-center gap-4 py-5 sm:gap-8 sm:py-6">
                <div className="min-w-0 flex-1">
                    <Heading className="line-clamp-2 text-base font-semibold leading-snug tracking-tight break-words break-keep text-content transition-colors duration-150 group-hover:text-content-secondary sm:text-lg">
                        {title}
                    </Heading>
                    {summary ? (
                        <p className="mt-1.5 hidden truncate text-sm text-content-secondary sm:block">{summary}</p>
                    ) : null}
                    <p className="mt-2.5 flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-content-secondary">
                        {meta}
                    </p>
                </div>
                {cover === 'bundle' ? (
                    <BundleCover image={image} />
                ) : image ? (
                    <div className="aspect-[16/10] w-24 shrink-0 overflow-hidden rounded-xl bg-surface-subtle ring-1 ring-line/60 sm:w-36">
                        <CoverImage src={image} />
                    </div>
                ) : null}
            </a>
        </li>
    );
}

export function ListRows({ children, className = '' }: { children: ReactNode; className?: string }): ReactNode {
    return <ul className={`border-t border-line-light ${className}`.trim()}>{children}</ul>;
}

export function PostRows({
    posts,
    heading,
    className
}: {
    posts: PostRowView[];
    heading?: 'h2' | 'h3';
    className?: string;
}): ReactNode {
    return (
        <ListRows className={className}>
            {posts.map((post) => (
                <ListRow
                    key={post.href}
                    href={post.href}
                    title={post.title}
                    summary={post.summary}
                    image={post.image}
                    heading={heading}
                    meta={
                        <>
                            {post.author ? (
                                <>
                                    <span className="font-semibold text-content">{post.author}</span>
                                    <MetaDot />
                                </>
                            ) : null}
                            {post.date ? (
                                <>
                                    <time dateTime={post.date.iso}>{post.date.text}</time>
                                    <MetaDot />
                                </>
                            ) : null}
                            <span>{ui('{value0} min', { value0: post.readTime })}</span>
                        </>
                    }
                />
            ))}
        </ListRows>
    );
}
