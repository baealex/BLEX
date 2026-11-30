/** Readers who opened a share link, counted once per opening and kept by day and by where they came from. */
export interface VisitStats {
    total: number;
    last7Days: number;
    last30Days: number;
    /** The last 30 days on the site's calendar, oldest first, each labelled like `2026-11-25`. */
    daily: Array<{ day: string; count: number }>;
    /** The referring hosts with the most visits over all time, up to five, most visits first. */
    sources: Array<{ source: string; count: number }>;
    /** Every other referring host, counted together. */
    otherSources: { sites: number; count: number };
    /** Readers who arrived without a referrer, or after the day's limit on distinct hosts. */
    direct: number;
}
