import type { VisitStats, ViewTicket } from './visits.js';
import type { HeaderViewer, SiteHeaderProps } from './views.js';

export interface WorkLogView {
    id: number;
    title: string;
    createdAt: string;
    entryCount?: number;
}

export interface WorkLogEntryView {
    id: number;
    title: string;
    text: string;
    mediaType: string;
    attachment: string;
    createdAt: string;
}

export interface WorkLogShareView {
    id: number;
    token: string;
    headline: string;
    createdAt: string;
}

/** What the owner sees about a link: readers who stayed to read it, once a day each. */
export interface WorkLogShareStats extends WorkLogShareView {
    visits: VisitStats;
}

/** The writer under a shared log, with their newest public posts. */
export interface WorkLogShareAuthor {
    /** The stored path, or empty for the default picture. */
    avatar: string;
    bio: string;
    /** Absent when the reader cannot subscribe: the writer is reading, or no longer publishes. */
    subscription: { isSubscribed: boolean } | null;
    /** Each post as the author's own pages list it: `image` is the stored path, or empty without one. */
    posts: Array<{
        slug: string;
        title: string;
        subtitle: string;
        image: string;
        readTime: number;
        publishedAt: string;
    }>;
}

export interface PagerView {
    previous?: string;
    next?: string;
    anchor?: string;
}

export interface PageChrome {
    brand?: SiteHeaderProps['brand'];
    viewer?: HeaderViewer;
}

export type WorkLogIndexProps = PageChrome & {
    logs: WorkLogView[];
    canWrite: boolean;
    csrfToken: string;
    error?: string;
    title?: string;
    links: PagerView;
};

export type WorkLogDetailProps = PageChrome & {
    log: WorkLogView;
    canWrite: boolean;
    csrfToken: string;
    timeline: WorkLogEntryView[];
    selector: WorkLogEntryView[];
    selectedIds: number[];
    shares: WorkLogShareStats[];
    timelineLinks: PagerView;
    selectionLinks: PagerView;
    shareLinks: PagerView;
    timelinePage: number;
    selectionPage: number;
    linksPage: number;
    mediaUrl: (entry: WorkLogEntryView) => string;
    error?: string;
    shareError?: string;
    entryTitle?: string;
    entryText?: string;
    headline?: string;
};

export type WorkLogDeleteProps = PageChrome & {
    log: WorkLogView;
    entry?: WorkLogEntryView;
    csrfToken: string;
};

export type WorkLogSharedProps = PageChrome & {
    log: WorkLogView;
    ownerUsername: string;
    author: WorkLogShareAuthor | null;
    headline: string;
    entries: WorkLogEntryView[];
    cover: WorkLogEntryView | null;
    imageUrl: string | null;
    shareUrl: string;
    sharedAt?: string;
    timelineLinks: PagerView;
    newLink: boolean;
    preview?: boolean;
    selectedIds?: number[];
    csrfToken: string;
    timelinePage?: number;
    selectionPage?: number;
    linksPage?: number;
    mediaUrl: (entry: WorkLogEntryView) => string;
    /** Given to readers of the link other than the log's owner. */
    viewTicket?: ViewTicket | null;
};
