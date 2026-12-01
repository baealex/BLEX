import { useEffect, useRef, useState } from 'react';
import { SiteIcon } from '../../appearance/icons.js';
import { ui } from '../../i18n/public-ui.js';
import { VisitStatsPanel } from '../posts/visit-stats.js';
import { pageFields } from './fields';
import type { WorkLogDetailData, WorkLogDetailText } from './page-data';
import { CsrfInput, Pager, pagerButton, primaryButton, textOf, WorkLogMain, WorkLogMedia } from './page-parts';

const columns = ':scope > main > div > div';
const logTitleSelector = ':scope > main > div > header > h1';
const timelineSelector = '[data-work-log-entry]';
const selectorLabelSelector = `${columns} > section > div > form > fieldset > div > label > span`;
const shareHeadlineSelector = `${columns} > section > ul > li > a`;
const entryFormSelector = '[data-work-log-composer]';
const shareFormSelector = `${columns} > section > div > form`;

function hasEntryText(form: HTMLFormElement): boolean {
    return ['text', 'title'].some((name) => {
        const field = form.elements.namedItem(name);
        return (
            (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && Boolean(field.value.trim())
        );
    });
}

function EntryComposer({ data, text }: { data: WorkLogDetailData; text: WorkLogDetailText }) {
    const form = useRef<HTMLFormElement>(null);
    const attachment = useRef<HTMLInputElement>(null);
    const [hasText, setHasText] = useState<boolean>();
    const [file, setFile] = useState<File>();
    const [preview, setPreview] = useState<{ file: File; url: string }>();

    useEffect(() => {
        if (form.current) setHasText(hasEntryText(form.current));
        setFile(attachment.current?.files?.[0]);
    }, []);

    useEffect(() => {
        if (!file || !/^(?:image|video)\//.test(file.type)) {
            setPreview(undefined);
            return;
        }
        const url = URL.createObjectURL(file);
        setPreview({ file, url });
        return () => URL.revokeObjectURL(url);
    }, [file]);

    const removeAttachment = () => {
        if (!attachment.current) return;
        attachment.current.value = '';
        setFile(undefined);
        attachment.current.focus();
    };

    return (
        <form
            ref={form}
            method="post"
            encType="multipart/form-data"
            action={`/work-logs/${data.logId}/entry/`}
            aria-labelledby="entry-heading"
            data-work-log-composer
            className="rounded-2xl border border-line bg-surface focus-within:border-line-strong"
            onInput={(event) => setHasText(hasEntryText(event.currentTarget))}
        >
            <h2 id="entry-heading" className="sr-only">
                {ui('Add entry')}
            </h2>
            <CsrfInput value={data.csrfToken} />
            <label className="sr-only" htmlFor="entry-text">
                {ui('Entry content')}
            </label>
            <textarea
                id="entry-text"
                name="text"
                maxLength={5000}
                rows={3}
                placeholder={ui('What did you work on today?')}
                defaultValue={text.typedEntryText}
                className="block min-h-24 max-h-80 w-full field-sizing-content resize-none rounded-t-2xl bg-transparent px-4 pt-4 pb-2 leading-relaxed text-content placeholder:text-content-hint focus:outline-hidden sm:px-5"
            />
            <details
                open={Boolean(text.typedEntryTitle)}
                suppressHydrationWarning
                className="blex-user-menu group mx-3 mb-2 sm:mx-4"
            >
                <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm text-content-secondary hover:bg-surface-subtle hover:text-content">
                    <SiteIcon name="chevron-down" className="text-xs group-open:rotate-180" />
                    {ui('Title (optional)')}
                </summary>
                <label className="sr-only" htmlFor="entry-title">
                    {ui('Entry title')}
                </label>
                <input
                    id="entry-title"
                    name="title"
                    maxLength={100}
                    defaultValue={text.typedEntryTitle}
                    className="mt-1 mb-2 min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm focus:border-content-hint focus:outline-hidden focus:ring-1 focus:ring-content-hint"
                />
            </details>
            {file && (
                <div className="mx-4 mb-4 overflow-hidden rounded-xl border border-line sm:mx-5">
                    {preview?.file === file && (
                        <div className="[&>*]:max-h-64">
                            <WorkLogMedia
                                media={{ url: preview.url, video: file.type.startsWith('video/') }}
                                label={file.name}
                            />
                        </div>
                    )}
                    <div className="flex items-center justify-between gap-2 px-3 py-1">
                        <span className="min-w-0 truncate text-sm text-content-secondary" role="status">
                            {file.name}
                        </span>
                        <button
                            type="button"
                            onClick={removeAttachment}
                            aria-label={ui('Remove attachment')}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-content-secondary hover:bg-surface-subtle hover:text-content"
                        >
                            <SiteIcon name="x" className="text-xs" />
                        </button>
                    </div>
                </div>
            )}
            {data.error && (
                <p className="mx-4 mb-3 text-sm text-danger sm:mx-5" role="alert">
                    {data.error}
                </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 sm:px-4">
                <div>
                    <input
                        ref={attachment}
                        id="entry-attachment"
                        name="attachment"
                        type="file"
                        className="peer sr-only"
                        aria-describedby="entry-attachment-help"
                        accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
                        onChange={(event) => setFile(event.currentTarget.files?.[0])}
                    />
                    <label
                        htmlFor="entry-attachment"
                        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm font-medium text-content-secondary hover:bg-surface-subtle hover:text-content peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
                    >
                        <SiteIcon name="photo" /> {ui('Photo or video')}
                    </label>
                    <span id="entry-attachment-help" className="sr-only">
                        {ui('Image or video (up to 12 MB)')}
                    </span>
                </div>
                <button
                    type="submit"
                    disabled={hasText === false && !file}
                    className={`${primaryButton} ml-auto disabled:pointer-events-none disabled:opacity-45`}
                >
                    {ui('Save entry')}
                </button>
            </div>
        </form>
    );
}

export function WorkLogDetailPage({ data, text }: { data: WorkLogDetailData; text: WorkLogDetailText }) {
    const { logId, csrfToken } = data;
    return (
        <WorkLogMain data={data} className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-12">
            <a
                href="/work-logs/"
                className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-content-secondary hover:text-content"
            >
                <SiteIcon name="arrow-left" className="text-xs" /> {ui('Work logs')}
            </a>
            <header className="mt-1">
                <h1 className="max-w-full break-words text-3xl font-bold tracking-tight sm:text-4xl">
                    {text.logTitle}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
                    <p className="mr-auto inline-flex items-center gap-2 py-2 text-content-secondary">
                        <SiteIcon name="lock" className="text-xs" /> {ui('Your private work log')}
                    </p>
                    {(data.canWrite || data.shares.length > 0) && (
                        <a
                            href={data.canWrite ? '#share-heading' : '#share-links'}
                            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-medium text-content-secondary hover:bg-surface-subtle hover:text-content"
                        >
                            <SiteIcon name="share" className="text-xs" /> {ui('Share')}
                        </a>
                    )}
                    <a
                        className="inline-flex min-h-11 items-center px-2 text-content-secondary hover:text-danger hover:underline"
                        href={`/work-logs/${logId}/delete/`}
                    >
                        {ui('Delete work log')}
                    </a>
                </div>
            </header>
            <div className="mt-4 space-y-9">
                <section aria-labelledby="entry-timeline">
                    {data.canWrite && <EntryComposer data={data} text={text} />}
                    <h2
                        id="entry-timeline"
                        className={`${data.canWrite ? 'mt-7 ' : ''}scroll-mt-24 text-lg font-semibold`}
                    >
                        {ui('Entries')}
                    </h2>
                    <ol className="mt-3 space-y-3">
                        {data.timeline.length > 0 ? (
                            data.timeline.map((entry, index) => {
                                const { title, text: body } = text.timeline[index];
                                return (
                                    <li
                                        data-work-log-entry
                                        className="rounded-2xl border border-line bg-surface px-4 pt-2 pb-4 sm:px-5"
                                        key={entry.id}
                                    >
                                        <div className="flex items-center justify-between gap-3">
                                            <time className="text-sm text-content-secondary" dateTime={entry.date.iso}>
                                                {entry.date.text}
                                            </time>
                                            <details
                                                className="blex-user-menu relative"
                                                data-account-menu
                                                suppressHydrationWarning
                                            >
                                                <summary
                                                    aria-label={ui('Entry actions')}
                                                    className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-content-secondary hover:bg-surface-subtle hover:text-content"
                                                >
                                                    <SiteIcon name="dots-vertical" />
                                                </summary>
                                                <div className="absolute right-0 z-10 min-w-36 rounded-xl border border-line bg-surface-elevated p-1 shadow-subtle">
                                                    <a
                                                        href={`/work-logs/${logId}/entry/${entry.id}/delete/`}
                                                        className="flex min-h-11 items-center whitespace-nowrap rounded-lg px-3 text-sm text-danger hover:bg-surface-subtle"
                                                    >
                                                        {ui('Delete entry')}
                                                    </a>
                                                </div>
                                            </details>
                                        </div>
                                        {title && <h3 className="break-words font-semibold">{title}</h3>}
                                        {body && (
                                            <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-content">
                                                {body}
                                            </p>
                                        )}
                                        {entry.media && (
                                            <div className="mt-3 overflow-hidden rounded-xl border border-line">
                                                <WorkLogMedia media={entry.media} label={title || text.logTitle} lazy />
                                            </div>
                                        )}
                                    </li>
                                );
                            })
                        ) : (
                            <li className="py-3 text-sm text-content-secondary">
                                {ui('Your entries will appear here.')}
                            </li>
                        )}
                    </ol>
                    <Pager links={data.timelineLinks} anchor="entry-timeline" />
                </section>
                {(data.canWrite || data.shares.length > 0) && (
                    <section aria-labelledby={data.canWrite ? 'share-heading' : 'share-links'}>
                        {data.canWrite && (
                            <>
                                <h2 id="share-heading" className="scroll-mt-24 text-xl font-semibold">
                                    {ui('Select entries to share')}
                                </h2>
                                <div className="mt-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
                                    {data.selector.length > 0 ? (
                                        <form method="post" action={`/work-logs/${logId}/share/#share-heading`}>
                                            <CsrfInput value={csrfToken} />
                                            <input
                                                type="hidden"
                                                name={pageFields.selectedEntries}
                                                value={data.savedSelection}
                                            />
                                            <input
                                                type="hidden"
                                                name={pageFields.timelinePage}
                                                value={String(data.timelinePage)}
                                            />
                                            <input
                                                type="hidden"
                                                name={pageFields.currentSelectionPage}
                                                value={String(data.selectionPage)}
                                            />
                                            <input
                                                type="hidden"
                                                name={pageFields.linksPage}
                                                value={String(data.linksPage)}
                                            />
                                            <label htmlFor="share-headline" className="block text-sm font-medium">
                                                {ui('What changed?')}
                                            </label>
                                            <input
                                                id="share-headline"
                                                name="headline"
                                                required
                                                maxLength={120}
                                                defaultValue={text.typedHeadline}
                                                className="mt-2 min-h-12 w-full rounded-lg border border-line bg-surface px-3 focus:border-content-hint focus:outline-hidden focus:ring-1 focus:ring-content-hint"
                                            />
                                            <fieldset className="mt-5">
                                                <legend className="text-sm font-medium">
                                                    {ui('Entries to share')}
                                                </legend>
                                                <div className="mt-2 max-h-72 divide-y divide-line overflow-y-auto border-y border-line">
                                                    {data.selector.map((entry, index) => (
                                                        <label
                                                            key={entry.id}
                                                            className="flex min-h-11 cursor-pointer items-center gap-3 py-2 text-sm"
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                name="entries"
                                                                value={String(entry.id)}
                                                                defaultChecked={entry.checked}
                                                                className="size-4 shrink-0 accent-current"
                                                            />
                                                            <span className="min-w-0 break-words">
                                                                {text.selectorLabels[index] || ui('Attachments')}
                                                            </span>
                                                        </label>
                                                    ))}
                                                </div>
                                            </fieldset>
                                            {data.shareError && (
                                                <div className="mt-3 text-sm text-danger" role="alert">
                                                    {data.shareError}
                                                </div>
                                            )}
                                            <p className="mt-4 text-sm leading-relaxed text-content-secondary">
                                                {ui('Anyone with the link can view the selected entries.')}
                                            </p>
                                            <button
                                                type="submit"
                                                name="action"
                                                value="preview"
                                                className="mt-4 min-h-11 w-full rounded-lg border border-line px-4 text-sm font-semibold transition hover:bg-surface-subtle active:scale-95"
                                            >
                                                {ui('Preview shared page')}
                                            </button>
                                            {(data.previousSelectionPage || data.nextSelectionPage) && (
                                                <nav
                                                    className="mt-2 flex flex-wrap items-center gap-2 text-sm"
                                                    aria-label={ui('Entries to share')}
                                                >
                                                    {data.previousSelectionPage && (
                                                        <button
                                                            type="submit"
                                                            formNoValidate
                                                            name={pageFields.selectionPage}
                                                            value={data.previousSelectionPage}
                                                            className={pagerButton}
                                                        >
                                                            {ui('Recent entries')}
                                                        </button>
                                                    )}
                                                    {data.nextSelectionPage && (
                                                        <button
                                                            type="submit"
                                                            formNoValidate
                                                            name={pageFields.selectionPage}
                                                            value={data.nextSelectionPage}
                                                            className={pagerButton}
                                                        >
                                                            {ui('Previous entry')}
                                                        </button>
                                                    )}
                                                    {data.selectedCount > 0 && (
                                                        <span className="text-content-secondary">
                                                            {ui(
                                                                '{value0, plural, one{# entry selected} other{# entries selected}}',
                                                                { value0: data.selectedCount }
                                                            )}
                                                        </span>
                                                    )}
                                                </nav>
                                            )}
                                        </form>
                                    ) : (
                                        <p className="text-sm text-content-secondary">
                                            {ui('Add an entry before creating a share link.')}
                                        </p>
                                    )}
                                </div>
                            </>
                        )}
                        {data.shares.length > 0 && (
                            <>
                                <h2
                                    id="share-links"
                                    className={`${data.canWrite ? 'mt-9 ' : ''}scroll-mt-24 text-xl font-semibold`}
                                >
                                    {ui('Share links')}
                                </h2>
                                <ul className="mt-3 divide-y divide-line border-y border-line">
                                    {data.shares.map((share, index) => (
                                        <li key={share.token} className="flex flex-wrap items-center gap-x-2">
                                            <a
                                                href={`/work-logs/share/${share.token}/`}
                                                className="min-w-0 flex-1 break-words pt-3 text-sm hover:underline"
                                            >
                                                {text.shareHeadlines[index]}
                                            </a>
                                            <form
                                                method="post"
                                                action={`/work-logs/${logId}/share/${share.token}/revoke/`}
                                            >
                                                <CsrfInput value={csrfToken} />
                                                <button
                                                    type="submit"
                                                    className="min-h-11 whitespace-nowrap px-2 text-sm text-danger hover:underline"
                                                >
                                                    {ui('Stop sharing')}
                                                </button>
                                            </form>
                                            <details className="group w-full pb-3">
                                                <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 text-xs text-content-hint tabular-nums transition-colors hover:text-content">
                                                    {ui(
                                                        '{total, plural, one{# view} other{# views}} · {recent, number} in the last 7 days',
                                                        { total: share.visits.total, recent: share.visits.last7Days }
                                                    )}
                                                    <SiteIcon
                                                        name="chevron-down"
                                                        className="size-3.5 transition-transform group-open:rotate-180"
                                                    />
                                                </summary>
                                                <div className="mt-2 rounded-xl border border-line p-4">
                                                    <VisitStatsPanel
                                                        visits={share.visits}
                                                        emptyText={ui('No one has read this link yet.')}
                                                    />
                                                </div>
                                            </details>
                                        </li>
                                    ))}
                                </ul>
                                <Pager links={data.shareLinks} anchor="share-links" />
                            </>
                        )}
                    </section>
                )}
            </div>
        </WorkLogMain>
    );
}

export function mountPage(data: WorkLogDetailData, content: Element) {
    const logTitle = content.querySelector(logTitleSelector);
    const rows = data.timeline.length ? Array.from(content.querySelectorAll(timelineSelector)) : [];
    const selectorLabels = Array.from(content.querySelectorAll(selectorLabelSelector), textOf);
    const shareHeadlines = Array.from(content.querySelectorAll(shareHeadlineSelector), textOf);
    if (
        !logTitle ||
        rows.length !== data.timeline.length ||
        selectorLabels.length !== (data.canWrite ? data.selector.length : 0) ||
        shareHeadlines.length !== data.shares.length
    )
        throw new Error('The work log is missing from the page.');
    const entryForm = content.querySelector(entryFormSelector);
    const shareForm = content.querySelector(shareFormSelector);
    const typed = (form: Element | null, selector: string) =>
        form?.querySelector(selector)?.getAttribute('value') ?? undefined;
    const typedText = entryForm?.querySelector('textarea[name="text"]')?.textContent || undefined;
    return (
        <WorkLogDetailPage
            data={data}
            text={{
                logTitle: textOf(logTitle),
                timeline: rows.map((row) => ({
                    title: textOf(row.querySelector(':scope > h3')),
                    text: textOf(row.querySelector(':scope > p'))
                })),
                selectorLabels,
                shareHeadlines,
                typedEntryTitle: typed(entryForm, 'input[name="title"]'),
                typedEntryText: typedText,
                typedHeadline: typed(shareForm, 'input[name="headline"]')
            }}
        />
    );
}
