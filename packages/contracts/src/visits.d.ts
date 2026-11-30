export interface VisitStats {
    total: number;
    last7Days: number;
    last30Days: number;
    daily: Array<{ day: string; count: number }>;
    sources: Array<{ source: string; count: number }>;
    otherSources: { sites: number; count: number };
    internal: number;
    direct: number;
}

export interface ViewTicket {
    ticket: string;
    key: string;
    day: string;
}
