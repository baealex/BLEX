/** Visits to a post or a share, kept by day and by where readers came from. */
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
    /** Readers who came from another page of this site. */
    internal: number;
    /** Readers who arrived without a referrer, or after the day's limit on distinct hosts. */
    direct: number;
}

/**
 * What a page gives the browser so a reader who stays counts once that day. The server signs the ticket
 * with the page and where the reader came from; the browser sends it back after the reader has stayed.
 */
export interface ViewTicket {
    ticket: string;
    /** What the browser remembers as counted, such as `post:writer/first-post`. */
    key: string;
    /** The site's calendar day the ticket counts for, like `2026-12-01`. */
    day: string;
}
