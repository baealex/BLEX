/** Readers who opened a share link, counted once per opening and kept by day and by where they came from. */
export interface VisitStats {
    total: number;
    last7Days: number;
    last30Days: number;
    /** The last 30 days on the site's calendar, oldest first, each labelled like `2026-11-25`. */
    daily: Array<{ day: string; count: number }>;
    /** Referring hosts, most visits first. An empty source counts readers who arrived without a referrer. */
    sources: Array<{ source: string; count: number }>;
}
