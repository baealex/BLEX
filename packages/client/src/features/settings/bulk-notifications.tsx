import { useLingui } from '@lingui/react/macro';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useConfirm } from '~/hooks/useConfirm';
import { getBulkNotificationRecipients, sendBulkNotification } from '~/lib/api/admin-notifications';
import { Button } from '~/ui/button';
import { Input } from '~/ui/input';
import { SettingsHeader } from './layout';

export default function BulkNotificationsSetting() {
    const { t, i18n } = useLingui();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const [content, setContent] = useState('');
    const [url, setUrl] = useState('/');
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [sentCount, setSentCount] = useState<number | null>(null);
    const { data: recipientCount, refetch } = useSuspenseQuery({
        queryKey: ['bulk-notification-recipients'],
        queryFn: async () => {
            const { data } = await getBulkNotificationRecipients();
            if (data.status === 'DONE') return data.body.recipientCount;
            throw new Error(data.errorMessage);
        }
    });
    const sendLabel = t({ id: 'settings.bulk_notifications.send', message: 'Send notification' });

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (pending || !content.trim()) return;
        setPending(true);
        setError('');
        setSentCount(null);
        try {
            const { data: count } = await refetch({ throwOnError: true });
            if (!count) return;
            const confirmed = await confirm({
                title: sendLabel,
                message: i18n._({
                    id: 'settings.bulk_notifications.confirm',
                    message: 'Send this notification to {count, plural, one {# active user} other {# active users}}?',
                    values: { count }
                }),
                confirmText: sendLabel
            });
            if (!confirmed) return;
            const { data } = await sendBulkNotification({ content, url }).finally(() => {
                void queryClient.invalidateQueries({ queryKey: ['admin-logs'] });
            });
            if (data.status !== 'DONE') {
                setError(data.errorMessage);
                return;
            }
            setSentCount(data.body.recipientCount);
            setContent('');
            setUrl('/');
        } catch {
            setError(
                t({
                    id: 'settings.bulk_notifications.failed',
                    message: 'Could not complete the request. Check the admin log before trying again.'
                })
            );
        } finally {
            setPending(false);
        }
    };

    return (
        <div className="space-y-8">
            <SettingsHeader
                title={t({ id: 'settings.bulk_notifications.title', message: 'Bulk notifications' })}
                description={i18n._({
                    id: 'settings.bulk_notifications.recipients',
                    message: 'Active recipients ({count, number})',
                    values: { count: recipientCount }
                })}
            />
            <form className="space-y-4" onSubmit={handleSubmit}>
                <Input
                    label={t({ id: 'settings.bulk_notifications.content', message: 'Notification text' })}
                    name="content"
                    multiline
                    rows={5}
                    value={content}
                    disabled={pending}
                    required
                    onChange={(event) => setContent(event.target.value)}
                />
                <Input
                    label={t({ id: 'settings.bulk_notifications.link', message: 'Link' })}
                    name="url"
                    value={url}
                    maxLength={255}
                    disabled={pending}
                    placeholder="/"
                    onChange={(event) => setUrl(event.target.value)}
                />
                {error && (
                    <p role="alert" className="text-sm text-danger">
                        {error}
                    </p>
                )}
                {sentCount !== null && (
                    <p role="status" className="text-sm text-content-secondary">
                        {i18n._({
                            id: 'settings.bulk_notifications.sent',
                            message:
                                'Notification sent to {count, plural, one {# active user} other {# active users}}.',
                            values: { count: sentCount }
                        })}
                    </p>
                )}
                <Button type="submit" size="lg" isLoading={pending} disabled={!recipientCount || !content.trim()}>
                    {sendLabel}
                </Button>
            </form>
        </div>
    );
}
