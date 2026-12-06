import { useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import NotificationsSection from './components/NotificationsSection';
import NotifyConfigModal from './components/NotifyConfigModal';
import { getNotifications, getNotifyConfig, type Activity } from '~/lib/api/settings';

export type { Activity };

interface SettingsRouterContext {
    canUseTelegramIntegration: boolean;
}

const NotifySetting = () => {
    const { t } = useLingui();
    const [isOpenConfig, setIsOpenConfig] = useState(false);
    const router = useRouter();
    const { canUseTelegramIntegration } = router.options.context as SettingsRouterContext;

    const { data: notifyData } = useSuspenseQuery({
        queryKey: ['notify-list'],
        refetchOnMount: 'always',
        queryFn: async () => {
            const { data } = await getNotifications();
            if (data.status === 'DONE') {
                return data.body;
            }
            throw new Error(
                t({
                    id: 'settings.notifications.load_failed',
                    message: 'Could not load notifications.'
                })
            );
        }
    });

    const {
        data: notifyConfig,
        isLoading: isConfigLoading,
        isError: isConfigError,
        refetch: refetchConfig
    } = useQuery({
        queryKey: ['notify-config'],
        queryFn: async () => {
            const { data } = await getNotifyConfig();
            if (data.status === 'DONE') {
                return data.body.config;
            }
            throw new Error(
                t({
                    id: 'settings.notifications.config.load_failed',
                    message: 'Could not load notification settings.'
                })
            );
        },
        enabled: isOpenConfig
    });

    const notifyList = notifyData?.notify || [];

    return (
        <div className="space-y-6">
            <NotificationsSection
                notifyList={notifyList}
                showTelegramIntegration={canUseTelegramIntegration && !notifyData.isTelegramSync}
                onOpenConfig={() => setIsOpenConfig(true)}
            />

            <NotifyConfigModal
                isOpen={isOpenConfig}
                onClose={() => setIsOpenConfig(false)}
                notifyConfig={notifyConfig}
                isLoading={isConfigLoading}
                isError={isConfigError}
                refetch={refetchConfig}
            />
        </div>
    );
};

export default NotifySetting;
