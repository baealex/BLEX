import { createFileRoute } from '@tanstack/react-router';
import { lazy } from 'react';
import { requireEditor } from '~/features/settings/guards';

export const Route = createFileRoute('/settings/_layout/social-links')({
    beforeLoad: requireEditor,
    component: lazy(() => import('~/features/settings/social-links'))
});
