import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import type { ManagedUser, ManagedUserRole } from '@blex/contracts/admin';
import { Select } from '~/components/shared';
import { getDocumentTimeZone, normalizeLocale } from '~/i18n/locale';
import { ChevronDown } from '~/ui/icons';
import { MemberActions } from './MemberActions';

export const roleItems: Array<{ value: ManagedUserRole; label: MessageDescriptor }> = [
    {
        value: 'READER',
        label: msg({
            id: 'settings.users.role.reader',
            message: 'Reader'
        })
    },
    {
        value: 'EDITOR',
        label: msg({
            id: 'settings.users.role.author',
            message: 'Author'
        })
    }
];

export const formatDate = (value: string | null, locale: string) => {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;

    return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeZone: getDocumentTimeZone()
    }).format(date);
};

const getUserStatusMessage = (user: ManagedUser): MessageDescriptor => {
    if (!user.isActive) {
        return msg({
            id: 'settings.users.status.inactive',
            message: 'Inactive'
        });
    }
    if (user.isSuperuser) {
        return msg({
            id: 'settings.users.status.superuser',
            message: 'Superuser'
        });
    }
    if (user.isStaff) {
        return msg({
            id: 'settings.users.status.administrator',
            message: 'Administrator'
        });
    }
    return msg({
        id: 'settings.users.status.active',
        message: 'Active'
    });
};

export const hasMemberActions = (user: ManagedUser) =>
    user.canChangeStatus || user.canDelete || user.canResetPassword || user.canResetTwoFactor;

export const UserStatusBadge = ({ user }: { user: ManagedUser }) => {
    const { i18n } = useLingui();
    const label = i18n._(getUserStatusMessage(user));
    const classes = !user.isActive
        ? 'bg-danger-surface text-danger'
        : user.isSuperuser
          ? 'bg-warning-surface text-warning'
          : user.isStaff
            ? 'bg-surface-subtle text-content-secondary'
            : 'bg-success-surface text-success';

    return <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${classes}`}>{label}</span>;
};

interface MobileUserRowProps {
    user: ManagedUser;
    isExpanded: boolean;
    isRoleUpdating: boolean;
    onToggle: () => void;
    onRoleChange: (role: ManagedUserRole) => void;
}

export const MobileUserRow = ({ user, isExpanded, isRoleUpdating, onToggle, onRoleChange }: MobileUserRowProps) => {
    const { i18n, t } = useLingui();
    const localizedRoleItems = roleItems.map((item) => ({
        value: item.value,
        label: i18n._(item.label)
    }));
    const getRoleLabel = (role: ManagedUserRole) =>
        localizedRoleItems.find((item) => item.value === role)?.label ?? role;
    const detailsId = `managed-user-details-${user.id}`;
    const toggleId = `managed-user-toggle-${user.id}`;
    const userStatusLabel = i18n._(getUserStatusMessage(user));
    const detailsAction = isExpanded
        ? t({
              id: 'settings.users.details.collapse',
              message: 'collapse'
          })
        : t({
              id: 'settings.users.details.expand',
              message: 'expand'
          });

    return (
        <div className="md:hidden">
            <button
                id={toggleId}
                type="button"
                aria-expanded={isExpanded}
                aria-controls={detailsId}
                aria-label={i18n._({
                    id: 'settings.users.details.toggle_label',
                    message: '{username}, {status}, {role}, {action} details',
                    values: {
                        username: user.username,
                        status: userStatusLabel,
                        role: getRoleLabel(user.role),
                        action: detailsAction
                    }
                })}
                onClick={onToggle}
                className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle active:bg-surface-subtle motion-reduce:transition-none"
            >
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-content">{user.username}</span>
                    <span className="mt-1 flex min-w-0 items-center gap-2">
                        {user.name && (
                            <span className="min-w-0 truncate text-xs text-content-secondary">{user.name}</span>
                        )}
                        <UserStatusBadge user={user} />
                    </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                    <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-content-secondary">
                        {getRoleLabel(user.role)}
                    </span>
                    <ChevronDown
                        aria-hidden="true"
                        className={`h-4 w-4 text-content-hint transition-transform motion-reduce:transition-none ${isExpanded ? 'rotate-180' : ''}`}
                    />
                </span>
            </button>

            {isExpanded && (
                <section
                    id={detailsId}
                    aria-labelledby={toggleId}
                    className="border-t border-line bg-surface-subtle/40 px-4 py-4"
                >
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                        <div className="col-span-2 min-w-0">
                            <dt className="text-xs font-medium text-content-hint">
                                <Trans id="settings.users.field.email">Email</Trans>
                            </dt>
                            <dd className="mt-1 truncate text-sm text-content-secondary">
                                {user.email ||
                                    t({
                                        id: 'settings.users.field.no_email',
                                        message: 'No email address'
                                    })}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-xs font-medium text-content-hint">
                                <Trans id="settings.users.field.posts">Posts</Trans>
                            </dt>
                            <dd className="mt-1 text-sm font-medium text-content">{user.postCount}</dd>
                        </div>
                        <div>
                            <dt className="text-xs font-medium text-content-hint">
                                <Trans id="settings.users.field.joined">Joined</Trans>
                            </dt>
                            <dd className="mt-1 text-sm font-medium text-content">
                                {formatDate(user.dateJoined, normalizeLocale(i18n.locale))}
                            </dd>
                        </div>
                    </dl>

                    <div className="mt-4 border-t border-line pt-4">
                        <p className="mb-2 text-xs font-medium text-content-hint">
                            <Trans id="settings.users.field.role">Role</Trans>
                        </p>
                        {user.canChangeRole ? (
                            <Select
                                density="compact"
                                value={user.role}
                                ariaLabel={i18n._({
                                    id: 'settings.users.role.select_aria',
                                    message: 'Change role for {username}',
                                    values: { username: user.username }
                                })}
                                onValueChange={(value) => onRoleChange(value as ManagedUserRole)}
                                items={localizedRoleItems}
                                className="min-h-11 py-2"
                                disabled={isRoleUpdating}
                            />
                        ) : (
                            <p className="flex min-h-11 items-center text-sm font-medium text-content">
                                {getRoleLabel(user.role)}
                            </p>
                        )}
                    </div>

                    <MemberActions user={user} />
                </section>
            )}
        </div>
    );
};
