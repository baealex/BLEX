import { ui } from '../../i18n/public-ui.js';
import type { ReactNode } from 'react';
import { SiteIcon, type SiteIconName } from '../../appearance/icons';
import { LoginPromptLink } from '../engagement/ui/login-prompt-link';
import type { AuthorProfileView, AuthorSubscriptionView } from './author-page-data';

const socialIcons: Record<string, SiteIconName> = {
    github: 'brand-github',
    twitter: 'brand-x',
    x: 'brand-x',
    threads: 'brand-threads',
    telegram: 'brand-telegram',
    facebook: 'brand-facebook',
    instagram: 'brand-instagram',
    linkedin: 'brand-linkedin',
    youtube: 'brand-youtube',
    tiktok: 'brand-tiktok',
    discord: 'brand-discord'
};

const pill =
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors duration-150';

export const authorSectionTitle = 'text-xl font-bold tracking-tight text-content';
export const authorAsideTitle = 'text-[0.8125rem] font-semibold text-content-secondary';
export const authorTextLink =
    'inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-content transition-colors duration-150 hover:text-content-secondary';

const quietSubscribe =
    'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-[0.8125rem] font-semibold ring-1 transition-colors duration-150 active:scale-[0.98] sm:w-auto';
const compactQuietSubscribe =
    'touch-target relative inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-[0.8125rem] font-semibold ring-1 transition-colors duration-150 active:scale-[0.98]';

export function SubscriptionControl({
    username,
    state,
    quiet = false,
    compact = false,
    inverted = false
}: {
    username: string;
    state: AuthorSubscriptionView;
    quiet?: boolean;
    compact?: boolean;
    inverted?: boolean;
}): ReactNode {
    const subscribeLabel = ui('Subscribe to new posts by {value0}', { value0: username });
    const quietButton = compact ? compactQuietSubscribe : quietSubscribe;
    const subscribe = quiet
        ? `${quietButton} ${inverted ? 'text-white ring-white/70 hover:ring-white' : 'text-content ring-line hover:ring-line-strong'}`
        : `${pill} bg-action text-content-inverted hover:bg-action-hover`;
    const subscribed = quiet
        ? `${quietButton} ${inverted ? 'text-white/80 ring-white/70 hover:text-white hover:ring-white' : 'text-content-secondary ring-line hover:text-content'}`
        : `${pill} bg-surface text-content-secondary ring-1 ring-line hover:text-content hover:ring-line-strong`;
    if (state.csrfToken === null) {
        return (
            <LoginPromptLink
                returnTo={state.returnTo}
                action="subscribe"
                intentTarget={{ kind: 'author', username }}
                aria-label={subscribeLabel}
                className={`${subscribe} ${quiet ? 'shrink-0' : 'active:scale-[0.98]'}`}
            >
                <SiteIcon name="bell" className="text-xs" />
                {ui('Subscribe')}
            </LoginPromptLink>
        );
    }
    return (
        <form
            className={quiet ? 'mb-0 shrink-0' : 'mb-0'}
            method="post"
            action={state.action}
            data-blex-engagement-action="subscribe"
            data-blex-engagement-username={username}
        >
            <input type="hidden" name="csrfmiddlewaretoken" value={state.csrfToken} />
            <input type="hidden" name="returnTo" value={state.returnTo} />
            {state.subscribed ? <input type="hidden" name="action" value="unsubscribe" /> : null}
            <button
                type="submit"
                aria-pressed={state.subscribed}
                aria-label={subscribeLabel}
                className={state.subscribed ? subscribed : quiet ? subscribe : `${subscribe} active:scale-95`}
            >
                <SiteIcon name={state.subscribed ? 'check' : 'bell'} className="text-xs" />
                {state.subscribed ? ui('Subscribed') : ui('Subscribe')}
            </button>
        </form>
    );
}

function ProfileAction({ profile }: { profile: AuthorProfileView }): ReactNode {
    if (profile.isOwner) {
        return (
            <a
                href="/settings/profile"
                className={`${pill} bg-surface text-content ring-1 ring-line hover:bg-surface-subtle hover:ring-line-strong`}
            >
                <SiteIcon name="pencil" className="text-xs" />
                {ui('Edit profile')}
            </a>
        );
    }
    return profile.subscription ? (
        <SubscriptionControl username={profile.username} state={profile.subscription} />
    ) : null;
}

function ProfileLinks({ profile }: { profile: AuthorProfileView }): ReactNode {
    const { socialLinks, homepage, isOwner } = profile;
    if (!socialLinks.length && !homepage && !isOwner) return null;
    return (
        <div className="flex flex-wrap items-center gap-2">
            {socialLinks.map((social) => {
                const name = social.name.toLowerCase();
                const label = name === 'twitter' ? 'X' : social.name;
                return (
                    <a
                        key={social.key}
                        href={social.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={label}
                        className="flex size-11 items-center justify-center rounded-full text-content-secondary ring-1 ring-line transition-colors duration-150 hover:text-content hover:ring-line-strong"
                    >
                        <SiteIcon name={socialIcons[name] ?? 'link'} className="text-lg" />
                        <span className="sr-only">{label}</span>
                    </a>
                );
            })}
            {homepage ? (
                <a
                    href={homepage.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex min-h-11 min-w-0 items-center gap-2 rounded-full px-4 text-sm font-semibold text-content-secondary ring-1 ring-line transition-colors duration-150 hover:text-content hover:ring-line-strong"
                >
                    <SiteIcon name="link" className="text-xs text-content-secondary group-hover:text-content" />
                    <span className="truncate">{homepage.label}</span>
                </a>
            ) : null}
            {isOwner ? (
                socialLinks.length ? (
                    <a
                        href="/settings/social-links"
                        title={ui('Manage social links')}
                        className="flex size-11 items-center justify-center rounded-full border border-dashed border-line-strong text-content-secondary transition-colors duration-150 hover:text-content"
                    >
                        <SiteIcon name="plus" className="text-sm" />
                        <span className="sr-only">{ui('Manage social links')}</span>
                    </a>
                ) : (
                    <a
                        href="/settings/social-links"
                        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-dashed border-line-strong px-4 text-sm text-content-secondary transition-colors duration-150 hover:text-content"
                    >
                        <SiteIcon name="plus" className="text-xs" />
                        <span>{ui('Add a social link')}</span>
                    </a>
                )
            ) : null}
        </div>
    );
}

export function ProfileCover({ profile }: { profile: AuthorProfileView }): ReactNode {
    if (!profile.cover) return null;
    return (
        <div className="mx-auto w-full max-w-6xl sm:mt-6 sm:px-6">
            <div className="aspect-[3/1] overflow-hidden bg-surface-subtle sm:rounded-2xl">
                <img
                    className="h-full w-full object-cover object-center"
                    src={profile.cover}
                    alt={ui("{value0}'s cover", { value0: profile.username })}
                />
            </div>
        </div>
    );
}

export function ProfileIdentity({ profile, isHeading }: { profile: AuthorProfileView; isHeading: boolean }): ReactNode {
    const { username, avatar, cover, bio } = profile;
    const Name = isHeading ? 'h1' : 'p';
    return (
        <div className={`relative ${cover ? '-mt-14 lg:-mt-18' : 'mt-8 sm:mt-12'}`}>
            <div className={`flex justify-between gap-4 ${cover ? 'items-start' : 'items-center'}`}>
                <img
                    className="size-28 shrink-0 rounded-full bg-surface object-cover ring-4 ring-surface lg:size-32"
                    src={avatar}
                    alt={username}
                />
                <div className={cover ? 'pt-17 lg:pt-21' : undefined}>
                    <ProfileAction profile={profile} />
                </div>
            </div>
            <Name className="mt-5 break-words text-3xl font-bold tracking-tight text-content sm:text-4xl">
                {username}
            </Name>
            {bio ? <p className="mt-2 break-words text-base leading-relaxed text-content-secondary">{bio}</p> : null}
            <div className="mt-5 empty:hidden">
                <ProfileLinks profile={profile} />
            </div>
        </div>
    );
}

export function ProfileStrip({ profile }: { profile: AuthorProfileView }): ReactNode {
    const { username, avatar, bio } = profile;
    const href = `/@${encodeURIComponent(username)}`;
    return (
        <div className="flex items-center gap-3 sm:gap-4">
            <a href={href} className="group flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                <img
                    className="size-11 shrink-0 rounded-full object-cover ring-1 ring-line sm:size-12"
                    src={avatar}
                    alt=""
                />
                <span className="min-w-0">
                    <span className="block truncate text-lg font-bold tracking-tight text-content transition-colors duration-150 group-hover:text-content-secondary">
                        {username}
                    </span>
                    {bio ? (
                        <span className="hidden truncate text-sm text-content-secondary sm:block">{bio}</span>
                    ) : null}
                </span>
            </a>
            <ProfileAction profile={profile} />
        </div>
    );
}

export function AuthorColumns({
    aside,
    after,
    children,
    className = ''
}: {
    aside: ReactNode;
    after?: ReactNode;
    children: ReactNode;
    className?: string;
}): ReactNode {
    return (
        <div
            className={`mx-auto grid w-full max-w-6xl px-4 sm:px-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-14 xl:gap-x-20 ${className}`}
        >
            <div className="min-w-0 lg:col-start-1 lg:row-start-1">{aside}</div>
            <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">{children}</div>
            {after ? <div className="min-w-0 lg:col-start-1 lg:row-start-2">{after}</div> : null}
        </div>
    );
}

export function AuthorTabs({
    profile,
    active
}: {
    profile: AuthorProfileView;
    active: 'overview' | 'posts' | 'series' | 'about';
}): ReactNode {
    const { tabs: links } = profile;
    const tabs: Array<{ key: 'overview' | 'posts' | 'series'; href: string; label: string; count?: number }> = [
        {
            key: 'overview',
            href: links.overview,
            label: ui('Overview')
        },
        {
            key: 'posts',
            href: links.posts,
            label: ui('Posts'),
            count: links.postCount
        },
        {
            key: 'series',
            href: links.series,
            label: ui('Series'),
            count: links.seriesCount
        }
    ];
    return (
        <nav
            className="-mx-1 flex gap-5 overflow-x-auto bg-[linear-gradient(var(--color-line),var(--color-line))] bg-[length:calc(100%-8px)_1px] bg-bottom bg-no-repeat [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            aria-label={ui('Author menu')}
        >
            {tabs.map((tab) => (
                <a
                    href={tab.href}
                    key={tab.key}
                    aria-current={active === tab.key ? 'page' : undefined}
                    className={`relative flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-1 text-[0.9375rem] font-semibold transition-colors duration-150 focus-visible:-outline-offset-2 ${active === tab.key ? 'text-content after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-content' : 'text-content-secondary hover:text-content'}`}
                >
                    {tab.label}
                    {tab.count !== undefined ? (
                        <span className="text-[0.8125rem] font-medium tabular-nums text-content-secondary">
                            {String(tab.count)}
                        </span>
                    ) : null}
                </a>
            ))}
        </nav>
    );
}
