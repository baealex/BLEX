import { useLingui } from '@lingui/react/macro';
import type { TelegramDeliveryInfo } from '@blex/contracts/telegram';

export function useTelegramDeliveryFeedback(delivery: TelegramDeliveryInfo | null | undefined) {
    const { t } = useLingui();
    const status = delivery?.status;
    const label =
        status === 'sent'
            ? t({ id: 'settings.telegram.delivery.sent', message: 'Delivery completed' })
            : status === 'sending'
              ? t({ id: 'settings.telegram.delivery.sending', message: 'Sending' })
              : status === 'retrying'
                ? t({ id: 'settings.telegram.delivery.retrying', message: 'Retrying' })
                : status === 'failed' || status === 'exhausted'
                  ? t({ id: 'settings.telegram.delivery.failed', message: 'Delivery failed' })
                  : t({ id: 'settings.telegram.delivery.empty', message: 'No delivery records' });
    const tone =
        status === 'sent'
            ? 'bg-success-surface text-success'
            : status === 'retrying'
              ? 'bg-warning-surface text-warning'
              : status === 'failed' || status === 'exhausted'
                ? 'bg-danger-surface text-danger'
                : 'bg-surface-subtle text-content-secondary';
    const kind =
        delivery?.kind === 'test'
            ? t({ id: 'settings.telegram.delivery.kind.test', message: 'Test notification' })
            : delivery?.kind === 'subscriber.new'
              ? t({ id: 'settings.telegram.delivery.kind.subscriber', message: 'New subscriber notification' })
              : delivery?.kind === 'post.published'
                ? t({ id: 'settings.telegram.delivery.kind.post', message: 'New post notification' })
                : delivery?.kind === 'post.liked' || delivery?.kind === 'comment.liked'
                  ? t({ id: 'settings.telegram.delivery.kind.like', message: 'Like notification' })
                  : delivery?.kind === 'post.commented' || delivery?.kind === 'comment.replied'
                    ? t({ id: 'settings.telegram.delivery.kind.comment', message: 'Comment notification' })
                    : delivery?.kind === 'comment.mentioned'
                      ? t({ id: 'settings.telegram.delivery.kind.mention', message: 'Mention notification' })
                      : t({ id: 'settings.telegram.delivery.kind.notification', message: 'Notification' });
    const reason = () => {
        if (status === 'sent')
            return t({
                id: 'settings.telegram.delivery.sent_description',
                message: 'Telegram accepted the message. Check the bot conversation in Telegram.'
            });
        if (status === 'sending')
            return t({
                id: 'settings.telegram.delivery.sending_description',
                message: 'Waiting for the delivery result.'
            });
        switch (delivery?.failureKind) {
            case 'blocked':
                return t({
                    id: 'settings.telegram.delivery.blocked',
                    message: 'Unblock the BLEX bot in Telegram and try again.'
                });
            case 'authentication':
            case 'configuration':
                return t({
                    id: 'settings.telegram.delivery.configuration',
                    message: 'The site Telegram bot needs attention. Contact the site administrator.'
                });
            case 'destination':
            case 'permission':
                return t({
                    id: 'settings.telegram.delivery.destination',
                    message:
                        'Telegram could not send to this account. Check the bot conversation or reconnect your account.'
                });
            case 'rate-limit':
                return t({
                    id: 'settings.telegram.delivery.rate_limit',
                    message: 'Telegram is limiting requests. Wait before sending another test.'
                });
            case 'network':
                return t({
                    id: 'settings.telegram.delivery.network',
                    message:
                        'The server could not confirm delivery because of a connection problem. Check Telegram before retrying.'
                });
            case 'server':
                return t({
                    id: 'settings.telegram.delivery.server',
                    message: 'Telegram could not process the request. Try again later.'
                });
            case 'unknown':
                return t({
                    id: 'settings.telegram.delivery.unknown',
                    message: 'The delivery result could not be confirmed. Check Telegram before retrying.'
                });
            default:
                return t({
                    id: 'settings.telegram.delivery.empty_description',
                    message: 'No delivery records yet. Send a test notification to check the connection.'
                });
        }
    };
    const description = reason();
    const retryMessage =
        status === 'exhausted'
            ? t({
                  id: 'settings.telegram.delivery.exhausted',
                  message: 'Delivery failed after repeated attempts. Send a test notification to check the connection.'
              })
            : status === 'retrying'
              ? t({
                    id: 'settings.telegram.delivery.retrying_description',
                    message: 'Delivery is being retried after a temporary problem.'
                })
              : '';
    return { label, tone, kind, description: retryMessage ? `${retryMessage} ${description}` : description };
}
