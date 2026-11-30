import { useEffect, useEffectEvent } from 'react';
import { useLingui } from '@lingui/react/macro';
import { applicationHistory } from '~/application/history';
import { useConfirm } from '~/hooks/useConfirm';

interface LeaveWarningOptions {
    warns: () => boolean;
    beforeLeave?: () => void;
}

export const useLeaveWarning = ({ warns, beforeLeave }: LeaveWarningOptions) => {
    const { t } = useLingui();
    const { confirm } = useConfirm();

    const staysOnPage = useEffectEvent(async () => {
        beforeLeave?.();
        if (!warns()) return false;
        const leaves = await confirm({
            title: t({
                id: 'editor.unsaved.title',
                message: 'Unsaved changes'
            }),
            message: t({
                id: 'editor.unsaved.leave_description',
                message: 'Your changes have not been saved. Leave this page?'
            }),
            confirmText: t({
                id: 'editor.unsaved.leave',
                message: 'Leave'
            }),
            variant: 'danger'
        });
        return !leaves;
    });
    const warnsNow = useEffectEvent(warns);

    useEffect(
        () =>
            applicationHistory().block({
                blockerFn: () => staysOnPage(),
                enableBeforeUnload: () => warnsNow()
            }),
        []
    );
};
