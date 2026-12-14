import { useLingui } from '@lingui/react/macro';
import { formatDateTime } from '~/i18n/formatters';
import { normalizeLocale } from '~/i18n/locale';
import type { PostRevisionSummary } from '~/lib/api/posts';

export const useRevisionText = () => {
    const { i18n, t } = useLingui();
    const changeTypes = {
        edit: t({
            id: 'editor.revisions.change_type.edit',
            message: 'Before edit'
        }),
        restore: t({
            id: 'editor.revisions.change_type.restore',
            message: 'Before restore'
        }),
        legacy: t({
            id: 'editor.revisions.change_type.legacy',
            message: 'Legacy format'
        })
    };
    const untitled = t({
        id: 'editor.common.untitled',
        message: 'Untitled'
    });
    return (revision: PostRevisionSummary) => ({
        title: revision.title || untitled,
        changeType: changeTypes[revision.changeType],
        createdDate: formatDateTime(revision.createdDate, normalizeLocale(i18n.locale), revision.createdDate)
    });
};
