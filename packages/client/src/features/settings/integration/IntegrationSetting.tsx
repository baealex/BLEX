import { useState, useEffect, useRef } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { toast } from '~/utils/toast';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import { AlertTriangle, Check, CirclePause, Clock, Loader2, Plug, Send, Unlink } from '~/ui/icons';
import { SettingsHeader } from '../layout';
import { Button, Card } from '~/components/shared';
import { useConfirm } from '~/hooks/useConfirm';
import {
    getTelegramStatus,
    testTelegram,
    disconnectTelegram as disconnectTelegramAPI,
    TELEGRAM_CONNECT_LINK_QUERY_KEY
} from '~/lib/api/telegram';
import TelegramConnectCard from './components/TelegramConnectCard';
import { useTelegramDeliveryFeedback } from './delivery-feedback';
import { formatDateTime } from '~/i18n/formatters';
import { normalizeLocale } from '~/i18n/locale';

const IntegrationSettings = () => {
    const { t, i18n } = useLingui();
    const [isDisconnecting, setIsDisconnecting] = useState(false);
    const [isTesting, setIsTesting] = useState(false);
    const [testError, setTestError] = useState('');
    const [focusResult, setFocusResult] = useState(false);
    const [now, setNow] = useState(Date.now());
    const resultRef = useRef<HTMLParagraphElement>(null);
    const testButtonRef = useRef<HTMLButtonElement>(null);
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();

    const { data: telegramData, refetch } = useSuspenseQuery({
        queryKey: ['telegram-integration'],
        refetchOnMount: 'always',
        refetchInterval: (query) =>
            ['sending', 'retrying'].includes(query.state.data?.delivery?.status ?? '') || !query.state.data?.isConnected
                ? 5000
                : 30000,
        queryFn: async () => {
            const { data } = await getTelegramStatus();
            if (data.status === 'DONE') {
                return data.body;
            }
            throw new Error(
                data.errorMessage ||
                    t({
                        id: 'settings.telegram.load_failed',
                        message: 'Could not load Telegram integration details.'
                    })
            );
        }
    });

    const isConnected = telegramData?.isConnected === true;
    const isConfigured = telegramData?.isConfigured === true;
    const botUsername = telegramData?.botUsername ?? '';
    const delivery = telegramData.delivery;
    const feedback = useTelegramDeliveryFeedback(delivery);
    const sending = delivery?.status === 'sending';
    const remaining = Math.max(0, Math.ceil((Date.parse(telegramData.nextTestAt ?? '') - now) / 1000)) || 0;
    const unavailable = !isConnected || !isConfigured;
    const resultIcon =
        sending || delivery?.status === 'retrying' ? (
            <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
        ) : delivery?.status === 'sent' ? (
            <Check aria-hidden="true" className="h-3.5 w-3.5" />
        ) : delivery?.status === 'failed' || delivery?.status === 'exhausted' ? (
            <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
        ) : (
            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
        );
    const noDate = t({ id: 'settings.telegram.delivery.no_date', message: 'None' });
    const date = (value: string | null | undefined) =>
        value ? formatDateTime(value, normalizeLocale(i18n.locale), noDate) : noDate;

    useEffect(() => {
        setNow(Date.now());
        if (!telegramData.nextTestAt || Date.parse(telegramData.nextTestAt) <= Date.now()) return;
        const target = Date.parse(telegramData.nextTestAt);
        const timer = setInterval(() => {
            setNow(Date.now());
            if (Date.now() >= target) clearInterval(timer);
        }, 1000);
        return () => clearInterval(timer);
    }, [telegramData.nextTestAt]);

    useEffect(() => {
        if (!focusResult || isTesting) return;
        setFocusResult(false);
        if (document.activeElement === document.body || document.activeElement === testButtonRef.current)
            resultRef.current?.focus();
    }, [focusResult, isTesting]);

    const sendTest = async () => {
        if (isTesting || unavailable || remaining > 0 || sending) return;
        setIsTesting(true);
        setTestError('');
        try {
            const { data } = await testTelegram();
            if (data.status === 'DONE') {
                queryClient.setQueryData(['telegram-integration'], data.body);
                setNow(Date.now());
            } else {
                setTestError(
                    data.errorMessage ||
                        t({ id: 'settings.telegram.test.failed', message: 'Could not send a test notification.' })
                );
            }
        } catch (error) {
            const response = (error as { response?: { data?: { errorMessage?: string } } }).response;
            setTestError(
                response?.data?.errorMessage ||
                    t({ id: 'settings.telegram.test.failed', message: 'Could not send a test notification.' })
            );
        } finally {
            setIsTesting(false);
            setFocusResult(true);
            void refetch();
        }
    };

    const disconnectTelegram = async () => {
        const confirmed = await confirm({
            title: t({
                id: 'settings.telegram.disconnect.title',
                message: 'Disconnect Telegram'
            }),
            message: t({
                id: 'settings.telegram.disconnect.message',
                message: 'Disconnect your Telegram account?'
            }),
            confirmText: t({
                id: 'settings.telegram.disconnect.action',
                message: 'Disconnect'
            }),
            variant: 'danger'
        });

        if (!confirmed) return;

        setIsDisconnecting(true);
        try {
            const { data } = await disconnectTelegramAPI();
            if (data.status === 'DONE') {
                toast.success(
                    t({
                        id: 'settings.telegram.disconnect.success',
                        message: 'Telegram disconnected.'
                    })
                );
                queryClient.removeQueries({ queryKey: TELEGRAM_CONNECT_LINK_QUERY_KEY });
                refetch();
            } else if (data.errorCode === 'ALREADY_DISCONNECTED') {
                toast.info(
                    t({
                        id: 'settings.telegram.disconnect.already',
                        message: 'Telegram is already disconnected.'
                    })
                );
                refetch();
            } else {
                toast.error(
                    data.errorMessage ||
                        t({
                            id: 'settings.telegram.disconnect.failed',
                            message: 'Could not disconnect Telegram.'
                        })
                );
            }
        } catch {
            toast.error(
                t({
                    id: 'common.network_error',
                    message: 'A network error occurred.'
                })
            );
        } finally {
            setIsDisconnecting(false);
        }
    };

    return (
        <div className="space-y-8">
            <SettingsHeader
                title={t({
                    id: 'settings.telegram.title',
                    message: 'Telegram integration'
                })}
                description={t({
                    id: 'settings.telegram.delivery.description',
                    message: 'Check your connection and recent notification delivery results.'
                })}
            />

            {isConnected ? (
                <Card
                    title={t({
                        id: 'settings.telegram.status.title',
                        message: 'Connection status'
                    })}
                    icon={<Plug aria-hidden className="h-4 w-4" />}
                >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                        <div className="flex items-center gap-4 flex-1">
                            <div className="flex items-center justify-center w-12 h-12 rounded-xl flex-shrink-0 bg-action">
                                <Check aria-hidden className="h-4 w-4 text-content-inverted" />
                            </div>
                            <div>
                                <h4 className="text-base font-semibold text-content">
                                    {t({
                                        id: 'settings.telegram.status.connected',
                                        message: 'Connected'
                                    })}
                                </h4>
                                <p className="text-sm text-content-secondary mt-1">
                                    {botUsername
                                        ? `@${botUsername}`
                                        : t({
                                              id: 'settings.telegram.delivery.account_connected',
                                              message: 'Your Telegram account is connected.'
                                          })}
                                </p>
                            </div>
                        </div>
                        <Button
                            density="compact"
                            variant="secondary"
                            size="sm"
                            isLoading={isDisconnecting}
                            leftIcon={!isDisconnecting ? <Unlink aria-hidden className="h-4 w-4" /> : undefined}
                            onClick={disconnectTelegram}
                            className="flex-shrink-0 self-end sm:self-auto"
                        >
                            {isDisconnecting
                                ? t({
                                      id: 'settings.telegram.disconnect.disconnecting',
                                      message: 'Disconnecting...'
                                  })
                                : t({
                                      id: 'settings.telegram.disconnect.action',
                                      message: 'Disconnect'
                                  })}
                        </Button>
                    </div>
                    <div className="mt-6 flex items-center justify-between gap-4 border-t border-line pt-4">
                        <span className="text-sm text-content-secondary">
                            <Trans id="settings.telegram.delivery.site">Site notification delivery</Trans>
                        </span>
                        <span
                            className={`inline-flex items-center gap-1.5 text-sm ${isConfigured ? 'text-content' : 'text-warning'}`}
                        >
                            {isConfigured ? (
                                <Check aria-hidden="true" className="h-4 w-4" />
                            ) : (
                                <CirclePause aria-hidden="true" className="h-4 w-4" />
                            )}
                            {!telegramData.isEnabled
                                ? t({ id: 'settings.telegram.delivery.paused', message: 'Delivery paused' })
                                : isConfigured
                                  ? t({ id: 'settings.telegram.delivery.enabled', message: 'On' })
                                  : t({ id: 'settings.telegram.delivery.unavailable', message: 'Unavailable' })}
                        </span>
                    </div>
                </Card>
            ) : !isConfigured ? (
                <Navigate to="/settings/notify" replace />
            ) : (
                <TelegramConnectCard botUsername={botUsername} />
            )}
            {isConnected && (
                <Card
                    title={t({ id: 'settings.telegram.delivery.recent', message: 'Recent delivery' })}
                    icon={<Clock aria-hidden="true" className="h-4 w-4" />}
                >
                    <dl className="divide-y divide-line">
                        <div className="grid gap-1 pb-4 sm:grid-cols-[128px_minmax(0,1fr)] sm:items-center sm:gap-4">
                            <dt className="text-sm font-medium text-content-secondary">
                                <Trans id="settings.telegram.delivery.result">Delivery result</Trans>
                            </dt>
                            <dd className="text-sm text-content sm:text-right">
                                <span
                                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold ${feedback.tone}`}
                                >
                                    {resultIcon}
                                    {feedback.label}
                                </span>
                            </dd>
                        </div>
                        <div className="grid gap-1 py-4 sm:grid-cols-[128px_minmax(0,1fr)] sm:items-center sm:gap-4">
                            <dt className="text-sm font-medium text-content-secondary">
                                <Trans id="settings.telegram.delivery.last_attempt">Last attempt</Trans>
                            </dt>
                            <dd className="text-sm text-content sm:text-right">
                                {date(delivery?.lastAttemptAt)}
                                {delivery && <> · {feedback.kind}</>}
                            </dd>
                        </div>
                        <div className="grid gap-1 pt-4 sm:grid-cols-[128px_minmax(0,1fr)] sm:items-center sm:gap-4">
                            <dt className="text-sm font-medium text-content-secondary">
                                <Trans id="settings.telegram.delivery.last_success">Last success</Trans>
                            </dt>
                            <dd className="text-sm text-content sm:text-right">{date(delivery?.lastSuccessAt)}</dd>
                        </div>
                    </dl>
                    <p
                        ref={resultRef}
                        tabIndex={-1}
                        role="status"
                        className={`mt-4 text-sm leading-relaxed ${testError || delivery?.status === 'failed' || delivery?.status === 'exhausted' ? 'text-danger' : 'text-content-secondary'}`}
                    >
                        {testError ||
                            (!isConfigured
                                ? t({
                                      id: 'settings.telegram.delivery.paused_description',
                                      message:
                                          'Site Telegram delivery is unavailable. Your account connection is retained.'
                                  })
                                : feedback.description)}
                    </p>
                    {delivery?.status === 'retrying' && delivery.retryAt && (
                        <p className="mt-2 text-xs text-content-secondary">
                            <Trans id="settings.telegram.delivery.next_retry">Next retry</Trans>:{' '}
                            {date(delivery.retryAt)}
                        </p>
                    )}
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs leading-relaxed text-content-secondary">
                            <Trans id="settings.telegram.test.description">
                                Sends one test notification to your connected account.
                            </Trans>
                        </p>
                        <Button
                            ref={testButtonRef}
                            density="compact"
                            size="sm"
                            className="self-end sm:self-auto"
                            disabled={unavailable || isDisconnecting || sending || remaining > 0}
                            isLoading={isTesting}
                            leftIcon={<Send aria-hidden="true" className="h-4 w-4" />}
                            onClick={() => void sendTest()}
                        >
                            {isTesting
                                ? t({ id: 'settings.telegram.test.sending', message: 'Sending test…' })
                                : remaining > 0
                                  ? i18n._({
                                        id: 'settings.telegram.test.wait',
                                        message: 'Try again in {seconds}s',
                                        values: { seconds: remaining }
                                    })
                                  : t({ id: 'settings.telegram.test.action', message: 'Send test notification' })}
                        </Button>
                    </div>
                </Card>
            )}
        </div>
    );
};

export default IntegrationSettings;
