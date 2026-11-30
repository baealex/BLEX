import { discoveryPageDataId } from '~/application/route-data';
import { createSearchPageData } from '~/features/discovery/discovery-page-data';
import { renderTreeDocument } from '~/features/discovery/layout';
import { SearchPage } from '~/features/discovery/search-page';
import type { PageProps } from '@blex/contracts/pages';

export default function renderPage(props: PageProps['search']): string {
    const data = createSearchPageData(props);
    return renderTreeDocument(props.meta, <SearchPage data={data} />, discoveryPageDataId, data);
}
