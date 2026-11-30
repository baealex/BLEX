import { useRef, useState } from 'react';
import { SiteIcon } from '../../appearance/icons.js';
import { ui } from '../../i18n/public-ui.js';
import { authorTextLink, SubscriptionControl } from '../authors/profile-ui';
import { avatarUrl } from '../discovery/view-helpers';
import { PostRows } from '../discovery/list-rows';
import { pageFields } from './fields';
import type { WorkLogSharedData, WorkLogSharedText } from './page-data';
import { CsrfInput, Pager, pagerButton, primaryButton, textOf, WorkLogMain, WorkLogMedia } from './page-parts';

// The child chains start at the route content.
const article = ':scope > main > div > article';
const logTitleSelector = `${article} > header > p`;
const headlineSelector = `${article} > header > h1`;
const coverTitleSelector = `${article} > figure > figcaption`;
const entrySelector = `${article} > section > ol > li`;
const authorSelector = `${article} > footer`;

/**
 * Who wrote the log and where to read more, for a reader who arrived by the link. It ends the page the way a
 * post's colophon does, and lists posts with the site's shared row.
 */
function AuthorFooter({
    author,
    username,
    text
}: {
    author: NonNullable<WorkLogSharedData['author']>;
    username: string;
    text: WorkLogSharedText;
}) {
    const { subscription } = author;
    return (
        <footer className="mx-auto mt-16 max-w-3xl sm:mt-20">
            <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-4 border-y border-line border-t-content py-6 sm:grid-cols-[6rem_minmax(0,1fr)]">
                <img
                    src={author.avatar}
                    alt=""
                    className="size-14 rounded-full object-cover ring-1 ring-line"
                    loading="lazy"
                />
                <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                        <p className="break-words text-lg font-bold leading-snug tracking-tight text-content">
                            {username}
                        </p>
                        {author.hasBio && (
                            <p className="mt-0.5 text-sm leading-relaxed break-words break-keep text-content-secondary">
                                {text.authorBio}
                            </p>
                        )}
                        <a href={author.profileUrl} className={authorTextLink}>
                            {ui('View profile')}
                            <SiteIcon name="arrow-right" className="text-xs" />
                        </a>
                    </div>
                    {subscription && (
                        <SubscriptionControl
                            quiet
                            username={username}
                            state={{
                                action: subscription.action,
                                returnTo: subscription.returnTo,
                                subscribed: subscription.subscribed,
                                csrfToken: subscription.signedIn ? text.subscriptionToken : null
                            }}
                        />
                    )}
                </div>
            </div>
            {author.posts.length > 0 && (
                <section className="mt-16" aria-labelledby="author-posts-heading">
                    <h2 id="author-posts-heading" className="text-xl font-bold tracking-tight text-content">
                        {ui('Recent posts')}
                    </h2>
                    <PostRows
                        className="mt-3"
                        posts={author.posts.map((post, index) => ({
                            href: post.url,
                            title: text.posts[index].title,
                            summary: text.posts[index].summary,
                            image: post.image,
                            date: post.date,
                            readTime: post.readTime
                        }))}
                    />
                </section>
            )}
        </footer>
    );
}

function NewLink({ url }: { url: string }) {
    const field = useRef<HTMLInputElement>(null);
    const [copied, setCopied] = useState(false);
    const copy = () => {
        field.current?.select();
        void navigator.clipboard
            ?.writeText(url)
            .then(() => setCopied(true))
            .catch(() => undefined);
    };
    return (
        <div className="mt-6 rounded-xl border border-line bg-surface p-4">
            <p className="mb-2 text-sm font-semibold" id="share-url-label">
                {ui('Your share link is ready')}
            </p>
            <div className="flex flex-wrap gap-2">
                <input
                    ref={field}
                    aria-labelledby="share-url-label"
                    readOnly
                    value={url}
                    onFocus={(event) => event.currentTarget.select()}
                    className="min-h-11 min-w-0 flex-[1_1_16rem] rounded-lg border border-line bg-surface px-3 text-sm text-content-secondary focus:border-content-hint focus:outline-hidden focus:ring-1 focus:ring-content-hint"
                />
                <button type="button" onClick={copy} className={primaryButton}>
                    {copied ? ui('Link copied') : ui('Copy link')}
                </button>
            </div>
            <span className="sr-only" role="status">
                {copied ? ui('Link copied') : ''}
            </span>
        </div>
    );
}

export function WorkLogSharedPage({ data, text }: { data: WorkLogSharedData; text: WorkLogSharedText }) {
    const { preview, cover } = data;
    const profileUrl = `/@${encodeURIComponent(data.ownerUsername)}`;
    return (
        <WorkLogMain data={data} className="mx-auto max-w-5xl px-5 pb-20 sm:px-8">
            {preview && (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                    <p className="text-sm font-semibold">{ui('Preview shared page')}</p>
                    <form
                        id="work-log-preview-form"
                        method="post"
                        action={`/work-logs/${preview.logId}/share/`}
                        className="flex flex-wrap gap-2"
                    >
                        <CsrfInput value={preview.csrfToken} />
                        <input type="hidden" name="headline" value={text.headline} />
                        <input type="hidden" name={pageFields.selectedEntries} value={preview.selectedIds} />
                        <input type="hidden" name={pageFields.timelinePage} value={String(preview.timelinePage)} />
                        <input
                            type="hidden"
                            name={pageFields.currentSelectionPage}
                            value={String(preview.selectionPage)}
                        />
                        <input type="hidden" name={pageFields.linksPage} value={String(preview.linksPage)} />
                        <button
                            type="submit"
                            name="action"
                            value="edit"
                            className="min-h-11 rounded-lg px-3 text-sm font-semibold text-content-secondary transition hover:bg-surface-subtle active:scale-95"
                        >
                            {ui('Edit share details')}
                        </button>
                        <button type="submit" name="action" value="publish" className={primaryButton}>
                            {ui('Create share link')}
                        </button>
                    </form>
                </div>
            )}
            {data.newLinkUrl && <NewLink url={data.newLinkUrl} />}
            <article>
                {/* The heading sits where a post's does, so moving between them keeps the title in place. */}
                <header className={`mx-auto max-w-3xl pt-6 ${cover ? 'pb-8 sm:pb-10' : 'pb-12 sm:pb-14'}`}>
                    <p className="mb-3 break-words text-sm font-semibold text-content-secondary">{text.logTitle}</p>
                    <h1 className="text-balance break-words break-keep text-[1.75rem] leading-tight font-bold tracking-tight text-content sm:text-4xl">
                        {text.headline}
                    </h1>
                    <div className="mt-6 flex items-center gap-3 sm:mt-7">
                        <a href={profileUrl} className="group shrink-0">
                            <img
                                src={data.author?.avatar ?? avatarUrl(null)}
                                alt={data.ownerUsername}
                                className="size-10 rounded-full object-cover ring-1 ring-line transition-shadow duration-150 group-hover:ring-line-strong"
                            />
                        </a>
                        <div className="min-w-0">
                            <a
                                href={profileUrl}
                                className="break-words text-sm font-semibold text-content transition-colors duration-150 hover:text-content-secondary"
                            >
                                {data.ownerUsername}
                            </a>
                            {data.sharedAt && (
                                <div className="text-[13px] leading-6 text-content-secondary">
                                    <time dateTime={data.sharedAt.iso}>{data.sharedAt.text}</time>
                                </div>
                            )}
                        </div>
                    </div>
                </header>
                {cover && (
                    <figure className="overflow-hidden rounded-2xl border border-line bg-surface">
                        <WorkLogMedia media={cover.media} label={text.coverTitle || text.logTitle} />
                        {cover.hasTitle && (
                            <figcaption className="border-t border-line px-4 py-3 text-sm text-content-secondary sm:px-5">
                                {text.coverTitle}
                            </figcaption>
                        )}
                    </figure>
                )}
                <section
                    aria-labelledby="timeline-heading"
                    className={`mx-auto max-w-3xl border-t border-line pt-7 sm:pt-9 ${cover ? 'mt-10 sm:mt-14' : ''}`}
                >
                    {/* The dated timeline explains itself, and a fixed title would assume what the log is about. */}
                    <h2 id="timeline-heading" className="sr-only">
                        {ui('How it was made')}
                    </h2>
                    <ol className="ms-1.5 border-s border-line">
                        {data.entries.map((entry, index) => {
                            const { title, text: body } = text.entries[index];
                            return (
                                <li key={entry.key} className="relative ps-6 pb-8 last:pb-0 sm:ps-8">
                                    <span
                                        className="absolute start-0 top-1.5 size-2.5 -translate-x-1/2 rounded-full bg-action ring-4 ring-surface-page"
                                        aria-hidden="true"
                                    />
                                    <time
                                        className="block text-xs font-medium text-content-secondary"
                                        dateTime={entry.date.iso}
                                    >
                                        {entry.date.text}
                                    </time>
                                    {title && <h3 className="mt-1.5 break-words text-lg font-semibold">{title}</h3>}
                                    {body && (
                                        <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed text-content-secondary">
                                            {body}
                                        </p>
                                    )}
                                    {entry.media && (
                                        <div className="mt-4 overflow-hidden rounded-xl border border-line">
                                            <WorkLogMedia media={entry.media} label={title || text.logTitle} lazy />
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                    {preview ? (
                        (preview.previousPage || preview.nextPage) && (
                            <nav aria-label={ui('Navigate pages')} className="mt-4 flex flex-wrap gap-2 text-sm">
                                {preview.previousPage && (
                                    <button
                                        type="submit"
                                        form="work-log-preview-form"
                                        name={pageFields.previewPage}
                                        value={preview.previousPage}
                                        className={pagerButton}
                                    >
                                        {ui('Previous page')}
                                    </button>
                                )}
                                {preview.nextPage && (
                                    <button
                                        type="submit"
                                        form="work-log-preview-form"
                                        name={pageFields.previewPage}
                                        value={preview.nextPage}
                                        className={pagerButton}
                                    >
                                        {ui('Next page')}
                                    </button>
                                )}
                            </nav>
                        )
                    ) : (
                        <Pager links={data.timelineLinks} anchor="timeline-heading" />
                    )}
                </section>
                {data.author && <AuthorFooter author={data.author} username={data.ownerUsername} text={text} />}
            </article>
        </WorkLogMain>
    );
}

/** The log's title, the headline, and the entries come back from the server markup. */
export function mountPage(data: WorkLogSharedData, content: Element) {
    const logTitle = content.querySelector(logTitleSelector);
    const headline = content.querySelector(headlineSelector);
    const coverTitle = data.cover?.hasTitle ? content.querySelector(coverTitleSelector) : null;
    const rows = Array.from(content.querySelectorAll(entrySelector));
    const author = content.querySelector(authorSelector);
    const authorBio = data.author?.hasBio ? author?.querySelector(':scope > div > div > div > p + p') : null;
    const postRows = Array.from(author?.querySelectorAll(':scope > section > ul > li > a > div') ?? []);
    const posts = (data.author?.posts ?? []).map((post, index) => ({
        title: postRows[index]?.querySelector(':scope > h3'),
        summary: post.hasSummary ? postRows[index]?.querySelector(':scope > h3 + p') : undefined
    }));
    if (
        !logTitle ||
        !headline ||
        (data.cover?.hasTitle && !coverTitle) ||
        rows.length !== data.entries.length ||
        Boolean(data.author) !== Boolean(author) ||
        (data.author?.hasBio && !authorBio) ||
        postRows.length !== posts.length ||
        posts.some((post) => !post.title || post.summary === null)
    )
        throw new Error('The shared work log is missing from the page.');
    return (
        <WorkLogSharedPage
            data={data}
            text={{
                logTitle: textOf(logTitle),
                headline: textOf(headline),
                coverTitle: textOf(coverTitle),
                entries: rows.map((row) => ({
                    title: textOf(row.querySelector(':scope > h3')),
                    text: textOf(row.querySelector(':scope > p'))
                })),
                authorBio: textOf(authorBio),
                posts: posts.map((post) => ({ title: textOf(post.title), summary: textOf(post.summary) })),
                subscriptionToken:
                    author?.querySelector('input[name="csrfmiddlewaretoken"]')?.getAttribute('value') ?? ''
            }}
        />
    );
}
