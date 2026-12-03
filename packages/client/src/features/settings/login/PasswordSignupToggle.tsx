import { useLingui } from '@lingui/react/macro';
import { useId } from 'react';
import { Toggle } from '~/ui/toggle';

interface PasswordSignupToggleProps {
    checked: boolean;
    disabled: boolean;
    onCheckedChange: (checked: boolean) => void;
}

export function PasswordSignupToggle({ checked, disabled, onCheckedChange }: PasswordSignupToggleProps) {
    const { t } = useLingui();
    const descriptionId = useId();
    const label = t({
        id: 'settings.login.password_signup.enable',
        message: 'Allow email signup'
    });

    return (
        <div className="flex items-start justify-between gap-4 border-b border-line pb-5">
            <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-content">{label}</div>
                <p id={descriptionId} className="mt-1 text-xs leading-relaxed text-content-secondary">
                    {t({
                        id: 'settings.login.password_signup.enable_help',
                        message: 'Turn this off to require Google, GitHub, or an author invite for new accounts.'
                    })}
                </p>
            </div>
            <Toggle
                checked={checked}
                disabled={disabled}
                onCheckedChange={onCheckedChange}
                aria-label={label}
                aria-describedby={descriptionId}
            />
        </div>
    );
}
