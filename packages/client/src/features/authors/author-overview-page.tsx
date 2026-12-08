import { Suspense, use, useEffect, useRef, useState } from 'react';
import { SiteIcon } from '../../appearance/icons.js';
import { SiteFooter } from '../../appearance/shell.js';
import { ui } from '../../i18n/public-ui.js';
import type { AboutEditor as AboutEditorComponent } from './about-editor';
import { AuthorActivitySection } from './activity-ui';
import { authorAboutSelector } from './author-markup';
import type { AuthorMountContext, AuthorNoticeView, AuthorOverviewData, AuthorTabsView } from './author-page-data';
import { FeaturedPostsSection } from './featured-posts';
import {
    AuthorColumns,
    AuthorTabs,
    ProfileCover,
    ProfileIdentity,
    authorAsideTitle,
    authorSectionTitle,
    authorTextLink
} from './profile-ui';

type AboutEditorType = typeof AboutEditorComponent;

interface AboutContent {
    html: string;
    editor?: AboutEditorType | Promise<AboutEditorType>;
}

type AboutEditorProps = Parameters<AboutEditorType>[0];

function DeferredAboutEditor({ loading, ...props }: AboutEditorProps & { loading: Promise<AboutEditorType> }) {
    const Editor = use(loading);
    return <Editor {...props} />;
}

function AboutHeading() {
    return <h2 className={`mb-2 ${authorAsideTitle}`}>{ui('Bio')}</h2>;
}

function AboutText({ html, collapsible }: { html: string; collapsible: boolean }) {
    const [open, setOpen] = useState(!collapsible);
    const text = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const node = text.current;
        if (open || !node) return;
        const unfold = () => setOpen(true);
        node.addEventListener('focusin', unfold);
        return () => node.removeEventListener('focusin', unfold);
    }, [open]);
    return (
        <>
            <div
                ref={text}
                id="author-about"
                className={`prose blog-post-content text-[0.9375rem]!${open ? '' : ' max-h-40 overflow-hidden [mask-image:linear-gradient(#000_55%,transparent)]'}`}
                dangerouslySetInnerHTML={{ __html: html }}
            />
            {collapsible ? (
                <button
                    type="button"
                    aria-expanded={open}
                    aria-controls="author-about"
                    onClick={() => setOpen(!open)}
                    className={`${authorTextLink} mt-1`}
                >
                    {open ? ui('Show less') : ui('Show the full introduction')}
                    <SiteIcon
                        name="chevron-down"
                        className={`text-xs transition-transform duration-150${open ? ' rotate-180' : ''}`}
                    />
                </button>
            ) : null}
        </>
    );
}

function NoticeSection({ notices }: { notices: AuthorNoticeView[] }) {
    if (!notices.length) return null;
    const rowClass =
        '-mx-2 flex items-start gap-2.5 rounded-lg px-2 py-2.5 text-[0.9375rem] font-medium leading-snug text-content lg:py-1.5';
    const icon = <SiteIcon name="speakerphone" className="mt-1 text-[0.8125rem] text-content-hint" />;
    return (
        <section aria-label={ui('Author notices')}>
            <h2 className={`mb-2 ${authorAsideTitle}`}>{ui('Notices')}</h2>
            <ul>
                {notices.map((notice) => (
                    <li key={notice.key}>
                        {notice.href ? (
                            <a className={`group ${rowClass}`} href={notice.href}>
                                {icon}
                                <span className="decoration-line-strong underline-offset-4 group-hover:underline">
                                    {notice.title}
                                </span>
                            </a>
                        ) : (
                            <p className={rowClass}>
                                {icon}
                                <span>{notice.title}</span>
                            </p>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}

function SeriesSection({ series, all }: { series: NonNullable<AuthorOverviewData['series']>; all: AuthorTabsView }) {
    return (
        <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4">
                <h2 className={authorSectionTitle}>{ui('Series')}</h2>
                <a href={all.series} className={authorTextLink}>
                    {ui('{count, plural, one{See # series} other{See all # series}}', { count: all.seriesCount })}
                    <SiteIcon name="arrow-right" className="text-xs" />
                </a>
            </div>
            <ul className="grid border-t border-line-light sm:grid-cols-2 sm:gap-x-8">
                {series.map((item) => (
                    <li key={item.href} className="border-b border-line-light">
                        <a href={item.href} className="group flex min-h-13 items-center justify-between gap-4 py-3">
                            <span className="truncate text-[0.9375rem] font-semibold text-content transition-colors duration-150 group-hover:text-content-secondary">
                                {item.name}
                            </span>
                            <span className="shrink-0 text-[0.8125rem] text-content-secondary">
                                {ui('{value0, plural, one{# post} other{# posts}}', { value0: item.postCount })}
                            </span>
                        </a>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function AboutEditorSlot({ Editor, ...props }: AboutEditorProps & { Editor: AboutEditorType }) {
    return <Editor {...props} />;
}

function AboutSection({ about, content }: { about: AuthorOverviewData['about']; content: AboutContent }) {
    if (!about) return null;
    const { editor } = content;
    if (!about.editable || !editor)
        return (
            <section>
                <AboutHeading />
                <AboutText html={content.html} collapsible={about.collapsible} />
            </section>
        );
    const editorProps = { aboutHtml: content.html, editPath: about.editPath };
    return (
        <section data-about-editor="" data-about-url={about.editPath}>
            <AboutHeading />
            <Suspense fallback={null}>
                {editor instanceof Promise ? (
                    <DeferredAboutEditor loading={editor} {...editorProps} />
                ) : (
                    <AboutEditorSlot Editor={editor} {...editorProps} />
                )}
            </Suspense>
        </section>
    );
}

export function AuthorOverviewPage({ data, about }: { data: AuthorOverviewData; about: AboutContent }) {
    return (
        <>
            <main>
                <ProfileCover profile={data.profile} />
                <AuthorColumns
                    className="mb-20 gap-y-12 lg:gap-y-10"
                    aside={
                        <>
                            <ProfileIdentity profile={data.profile} isHeading={true} />
                            <div className="mt-8 space-y-9 border-t border-line-light pt-7 empty:hidden">
                                <NoticeSection notices={data.notices} />
                                <AboutSection about={data.about} content={about} />
                            </div>
                        </>
                    }
                    after={<AuthorActivitySection {...data.activity} />}
                >
                    <div className="space-y-14 lg:mt-8">
                        {data.profile.tabs ? <AuthorTabs profile={data.profile} active="overview" /> : null}
                        {data.featured ? <FeaturedPostsSection view={data.featured} /> : null}
                        {data.series && data.profile.tabs ? (
                            <SeriesSection series={data.series} all={data.profile.tabs} />
                        ) : null}
                    </div>
                </AuthorColumns>
            </main>
            <SiteFooter brand={data.brand} year={data.copyrightYear} />
        </>
    );
}

export async function mountPage(data: AuthorOverviewData, content: Element, { hydrating }: AuthorMountContext) {
    if (!data.about) return <AuthorOverviewPage data={data} about={{ html: '' }} />;
    const html = content.querySelector(authorAboutSelector);
    if (!html) throw new Error('The introduction is missing from the page.');
    let editor: AboutContent['editor'];
    if (data.about.editable) {
        const loading = import('./about-editor').then(({ AboutEditor }) => AboutEditor);
        editor = hydrating
            ? loading.catch((error: unknown) => {
                  console.error('The introduction editor could not be loaded.', error);
                  return new Promise<AboutEditorType>(() => {});
              })
            : await loading;
    }
    return <AuthorOverviewPage data={data} about={{ html: html.innerHTML, editor }} />;
}
