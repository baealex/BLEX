export interface VisitSources {
    sources: Array<{ source: string; count: number }>;
    otherSources: { sites: number; count: number };
    internal: number;
    direct: number;
}

export interface VisitStats extends VisitSources {
    total: number;
    last7Days: number;
    last30Days: number;
    daily: Array<{ day: string; count: number }>;
}

export type VisitPeriod = '7d' | '30d' | '90d' | 'all';

export interface AuthorVisitStats extends VisitSources {
    period: VisitPeriod;
    total: number;
    previousTotal: number | null;
    timeline: { unit: 'day' | 'month'; counts: Array<{ day: string; count: number }> };
    posts: Array<{ url: string; title: string; count: number }>;
}

export interface AuthorViewsResponse {
    username: string;
    subscriberCount: number;
    visits: AuthorVisitStats;
}

export interface ViewTicket {
    ticket: string;
    key: string;
    day: string;
}
