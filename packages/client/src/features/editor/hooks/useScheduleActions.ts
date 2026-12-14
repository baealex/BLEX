import { useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useConfirm } from '~/hooks/useConfirm';
import { cancelPostSchedule, publishScheduledPostNow } from '~/lib/api/posts';
import { toast } from '~/utils/toast';

interface ScheduleActionsOptions {
    username: string;
    postUrl: string;
    isPrivate: boolean;
    canStart: () => boolean;
    setIsSubmitting: (isSubmitting: boolean) => void;
    leaveTo: (path: string) => void;
}

export const useScheduleActions = ({
    username,
    postUrl,
    isPrivate,
    canStart,
    setIsSubmitting,
    leaveTo
}: ScheduleActionsOptions) => {
    const { t } = useLingui();
    const { confirm } = useConfirm();
    const [pendingAction, setPendingAction] = useState<'cancel' | 'publish-now' | null>(null);

    const cancelSchedule = async () => {
        if (!canStart()) return;

        const title = t({
            id: 'editor.schedule.cancel',
            message: 'Cancel schedule'
        });
        const confirmed = await confirm({
            title,
            message: t({
                id: 'editor.schedule.cancel_description',
                message:
                    'Cancel the schedule and return this post to drafts. Its content and settings will be preserved, and it will no longer appear publicly.'
            }),
            confirmText: title
        });
        if (!confirmed) return;

        const failed = t({
            id: 'editor.schedule.error.cancel',
            message: 'Could not cancel the schedule.'
        });
        setPendingAction('cancel');
        setIsSubmitting(true);
        try {
            const { data } = await cancelPostSchedule(username, postUrl);
            if (data.status === 'ERROR') toast.error(data.errorMessage || failed);
            else leaveTo(`/write?draft=${encodeURIComponent(data.body.url)}`);
        } catch {
            toast.error(failed);
        } finally {
            setPendingAction(null);
            setIsSubmitting(false);
        }
    };

    const publishNow = async () => {
        if (!canStart()) return;

        const title = t({
            id: 'editor.schedule.publish_now',
            message: 'Publish now'
        });
        const confirmed = await confirm({
            title,
            message: isPrivate
                ? t({
                      id: 'editor.schedule.publish_now_private_description',
                      message:
                          'Publish now as a private post without waiting for the scheduled time. Only the author will be able to view it.'
                  })
                : t({
                      id: 'editor.schedule.publish_now_public_description',
                      message:
                          'Publish publicly now without waiting for the scheduled time. Connected notification channels will also receive the publication update.'
                  }),
            confirmText: title
        });
        if (!confirmed) return;

        const failed = t({
            id: 'editor.schedule.error.publish_now',
            message: 'Could not publish the post now.'
        });
        setPendingAction('publish-now');
        setIsSubmitting(true);
        try {
            const { data } = await publishScheduledPostNow(username, postUrl);
            if (data.status === 'ERROR') toast.error(data.errorMessage || failed);
            else leaveTo(`/@${encodeURIComponent(username)}/${encodeURIComponent(data.body.url)}`);
        } catch {
            toast.error(failed);
        } finally {
            setPendingAction(null);
            setIsSubmitting(false);
        }
    };

    return { pendingAction, cancelSchedule, publishNow };
};
