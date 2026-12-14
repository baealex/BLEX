import { useRef, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import { BellOff, ChevronRight, Clock, Send, Settings2 } from '~/ui/icons';
import { Button } from '~/components/shared';
import { toast } from '~/utils/toast';
import { SETTINGS_LIST_TITLE } from '~/styles/settingsStyles';
import { SettingsEmptyState, SettingsHeader, SettingsHeaderAction, SettingsListItem } from '../../layout';
import { markAllNotificationsAsRead, markNotificationAsRead, type NotifyItem } from '~/lib/api/settings';
import { getSafeNotificationNavigationUrl } from '../notificationNavigation';
import { navigateTo } from '~/application/navigation';
import type { TelegramStatus } from '~/lib/api/telegram';
import { useTelegramDeliveryFeedback } from '../../integration/delivery-feedback';
import { shouldInviteTelegram } from '../telegram-invitation';

interface NotificationsSectionProps {
    notifyList: NotifyItem[];
    showTelegramIntegration: boolean;
    onOpenConfig: () => void;
    telegramStatus?: TelegramStatus;
}

const NotificationsSection = ({
    notifyList,
    showTelegramIntegration,
    onOpenConfig,
    telegramStatus
}: NotificationsSectionProps) => {
    const { t } = useLingui();
    const queryClient = useQueryClient();
    const listRef = useRef<HTMLElement>(null);
    const [markingReadNotificationId, setMarkingReadNotificationId] = useState<number | null>(null);
    const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
    const deliveryFeedback = useTelegramDeliveryFeedback(telegramStatus?.delivery);
    const inviteTelegram = shouldInviteTelegram(telegramStatus);

    const requestRead = async (
        request: ReturnType<typeof markNotificationAsRead>,
        isRequested: (notify: NotifyItem) => boolean
    ) => {
        const failureMessage = t({
            id: 'settings.notifications.mark_read_failed',
            message: 'Could not mark the notification as read.'
        });
        try {
            const { data } = await request;
            if (data.status !== 'DONE') {
                toast.error(data.errorMessage || failureMessage);
                return false;
            }
            queryClient.setQueryData<{ notify: NotifyItem[] }>(
                ['notify-list'],
                (current) =>
                    current && {
                        ...current,
                        notify: current.notify.map((item) => (isRequested(item) ? { ...item, isRead: true } : item))
                    }
            );
            window.dispatchEvent(
                new CustomEvent('blex:notification-read', { detail: { unreadCount: data.body.unreadCount } })
            );
            return true;
        } catch {
            toast.error(failureMessage);
            return false;
        }
    };

    const markAsRead = async (notify: NotifyItem) => {
        if (notify.isRead) return;

        setMarkingReadNotificationId(notify.id);
        await requestRead(markNotificationAsRead(notify.id), (item) => item.id === notify.id);
        setMarkingReadNotificationId(null);
    };

    const markAllAsRead = async () => {
        const latestId = Math.max(...notifyList.map((notify) => notify.id));
        setIsMarkingAllRead(true);
        const isDone = await requestRead(markAllNotificationsAsRead(latestId), (item) => item.id <= latestId);
        setIsMarkingAllRead(false);
        if (isDone) listRef.current?.focus({ preventScroll: true });
    };

    const handleClickNotify = async (notify: NotifyItem, targetUrl: string) => {
        await markAsRead(notify);
        navigateTo(targetUrl);
    };

    return (
        <div className="space-y-8">
            <SettingsHeader
                title={t({
                    id: 'settings.notifications.title',
                    message: 'Notifications'
                })}
                actionPosition="right"
                action={
                    <SettingsHeaderAction
                        variant="secondary"
                        leftIcon={<Settings2 aria-hidden="true" className="h-4 w-4" />}
                        onClick={onOpenConfig}
                    >
                        <Trans id="settings.notifications.configure">Settings</Trans>
                    </SettingsHeaderAction>
                }
            />

            {showTelegramIntegration && (
                <SettingsListItem
                    left={
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-subtle text-content-secondary">
                            <Send aria-hidden="true" className="h-5 w-5" />
                        </div>
                    }
                    actions={
                        <Button
                            density="compact"
                            variant={inviteTelegram ? 'primary' : 'secondary'}
                            size="sm"
                            rightIcon={
                                inviteTelegram ? undefined : <ChevronRight aria-hidden="true" className="h-4 w-4" />
                            }
                            onClick={() => navigateTo('/settings/integration')}
                        >
                            {inviteTelegram ? (
                                <Trans id="settings.telegram.invite.connect">Connect</Trans>
                            ) : (
                                <Trans id="settings.telegram.delivery.check">Check status</Trans>
                            )}
                        </Button>
                    }
                >
                    <h2 className="text-base font-semibold text-content">
                        {inviteTelegram ? (
                            <Trans id="settings.telegram.invite.title">Get notifications on Telegram</Trans>
                        ) : (
                            <Trans id="settings.telegram.delivery.summary">Telegram notifications</Trans>
                        )}
                    </h2>
                    {inviteTelegram ? (
                        <p className="mt-1 text-sm leading-relaxed text-content-secondary">
                            <Trans id="settings.telegram.invite.description">
                                New posts, replies and mentions arrive right away.
                            </Trans>
                        </p>
                    ) : (
                        <p className="mt-1 text-sm leading-relaxed text-content-secondary">
                            <span className="block sm:inline">
                                {telegramStatus
                                    ? telegramStatus.isConnected
                                        ? t({
                                              id: 'settings.telegram.delivery.connected',
                                              message: 'Account connected'
                                          })
                                        : t({
                                              id: 'settings.telegram.delivery.disconnected',
                                              message: 'Account not connected'
                                          })
                                    : t({ id: 'settings.telegram.delivery.check', message: 'Check status' })}
                            </span>
                            {telegramStatus?.isConnected && (
                                <>
                                    <span aria-hidden="true" className="mx-1.5 hidden sm:inline">
                                        ·
                                    </span>
                                    <span
                                        className={`block sm:inline ${telegramStatus.delivery?.status === 'failed' || telegramStatus.delivery?.status === 'exhausted' ? 'text-danger' : ''}`}
                                    >
                                        {!telegramStatus.isConfigured
                                            ? t({
                                                  id: 'settings.telegram.delivery.unavailable',
                                                  message: 'Unavailable'
                                              })
                                            : deliveryFeedback.label}
                                    </span>
                                </>
                            )}
                        </p>
                    )}
                </SettingsListItem>
            )}

            <section
                ref={listRef}
                tabIndex={-1}
                aria-label={t({
                    id: 'settings.notifications.title',
                    message: 'Notifications'
                })}
                className="space-y-3 focus:outline-hidden"
            >
                {notifyList.some((item) => !item.isRead) && (
                    <div className="flex justify-end">
                        <Button
                            density="compact"
                            variant="ghost"
                            size="sm"
                            className="min-h-11! [@media(pointer:fine)]:min-h-9!"
                            isLoading={isMarkingAllRead}
                            onClick={() => void markAllAsRead()}
                        >
                            <Trans id="settings.notifications.mark_all_read">Mark all as read</Trans>
                        </Button>
                    </div>
                )}
                {notifyList.length > 0 ? (
                    notifyList.map((item) => {
                        const targetUrl = getSafeNotificationNavigationUrl(item.url, window.location.href);
                        const { isRead } = item;

                        return (
                            <SettingsListItem
                                key={item.id}
                                className="items-start"
                                onClick={targetUrl ? () => handleClickNotify(item, targetUrl) : undefined}
                                actions={
                                    <div className="flex-shrink-0 self-center text-content-hint">
                                        {targetUrl ? (
                                            <ChevronRight aria-hidden="true" className="h-4 w-4" />
                                        ) : !isRead ? (
                                            <Button
                                                density="compact"
                                                variant="ghost"
                                                size="sm"
                                                className="min-h-11! [@media(pointer:fine)]:min-h-9!"
                                                isLoading={markingReadNotificationId === item.id}
                                                onClick={() => markAsRead(item)}
                                            >
                                                <Trans id="settings.notifications.mark_read">Mark as read</Trans>
                                            </Button>
                                        ) : (
                                            <span className="text-xs">
                                                <Trans id="settings.notifications.link_unavailable">
                                                    Link unavailable
                                                </Trans>
                                            </span>
                                        )}
                                    </div>
                                }
                            >
                                <div
                                    className={`${SETTINGS_LIST_TITLE} ${!isRead ? 'font-semibold text-content' : 'font-medium text-content-secondary'} mb-1.5 leading-relaxed`}
                                >
                                    {item.content}
                                </div>
                                <div className="flex items-center gap-2 text-xs text-content-hint">
                                    <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                                    <span>{item.createdDate}</span>
                                    {!isRead && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[0.625rem] font-bold bg-danger-surface text-danger border border-danger-line">
                                            <Trans id="settings.notifications.new">New</Trans>
                                        </span>
                                    )}
                                </div>
                            </SettingsListItem>
                        );
                    })
                ) : (
                    <SettingsEmptyState
                        icon={<BellOff aria-hidden="true" className="h-5 w-5" />}
                        title={t({
                            id: 'settings.notifications.empty',
                            message: 'No notifications'
                        })}
                    />
                )}
            </section>
        </div>
    );
};

export default NotificationsSection;
