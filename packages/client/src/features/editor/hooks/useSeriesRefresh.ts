import { useEffect } from 'react';
import { getSeries } from '~/lib/api/settings';
import type { Series } from '../types';

export function useSeriesRefresh(isActive: boolean, onRefresh: (series: Series[]) => void) {
    useEffect(() => {
        if (!isActive) return;
        let isCurrent = true;
        const refresh = async () => {
            try {
                const { data } = await getSeries();
                if (!isCurrent || data.status !== 'DONE' || !Array.isArray(data.body?.series)) return;
                onRefresh(
                    data.body.series.map((series) => ({ id: String(series.id), name: series.title, url: series.url }))
                );
            } catch {
                return;
            }
        };
        void refresh();
        window.addEventListener('focus', refresh);
        return () => {
            isCurrent = false;
            window.removeEventListener('focus', refresh);
        };
    }, [isActive, onRefresh]);
}
