import { Suspense, type ReactNode } from 'react';
import { SiteHeader, type SiteHeaderProps } from '../appearance/shell.js';

export interface ApplicationView {
    header: SiteHeaderProps | null;
    html: string;
    contentKey?: string;
    content?: ReactNode;
}

export function ApplicationFrame({ view }: { view: ApplicationView }) {
    return (
        <>
            {view.header && <SiteHeader {...view.header} />}
            {view.content === undefined ? (
                <div
                    key={view.contentKey}
                    id="blex-route-content"
                    className="contents"
                    dangerouslySetInnerHTML={{ __html: view.html }}
                />
            ) : (
                <div key={view.contentKey} id="blex-route-content" className="contents">
                    <Suspense fallback={null}>{view.content}</Suspense>
                </div>
            )}
        </>
    );
}
