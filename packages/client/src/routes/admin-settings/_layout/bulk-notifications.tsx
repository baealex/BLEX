import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import { requireAdminCapability } from '~/features/settings/guards';

export const Route = createFileRoute('/admin-settings/_layout/bulk-notifications')({
    beforeLoad: requireAdminCapability('canSendBulkNotifications'),
    component: lazy(() => import('~/features/settings/bulk-notifications'))
});
