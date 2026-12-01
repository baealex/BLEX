import { createFileRoute } from '@tanstack/react-router';
import { requireAdminCapability } from '~/features/settings/guards';
import { lazy } from 'react';

export const Route = createFileRoute('/admin-settings/_layout/media')({
    beforeLoad: requireAdminCapability('canManageMedia'),
    component: lazy(() => import('~/features/settings/media-library'))
});
