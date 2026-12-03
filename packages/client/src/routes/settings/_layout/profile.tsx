import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import { requireEditor } from '~/features/settings/guards';

export const Route = createFileRoute('/settings/_layout/profile')({
    beforeLoad: requireEditor,
    component: lazy(() => import('~/features/settings/profile'))
});
