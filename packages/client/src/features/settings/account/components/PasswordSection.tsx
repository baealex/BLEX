import { useMemo } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useForm } from 'react-hook-form';
import { KeyRound, Save } from '~/ui/icons';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Card, Input } from '~/components/shared';
import { checkPasswordRules } from '~/features/auth/ui/password-rules';
import type { AccountFormSubmitResult } from '../types';

interface PasswordFormInputs {
    newPassword: string;
    confirmPassword: string;
    revokeTokens: boolean;
}

interface PasswordSectionProps {
    isLoading: boolean;
    onSubmit: (password: string, revokeTokens: boolean) => Promise<AccountFormSubmitResult>;
}

const PasswordSection = ({ isLoading, onSubmit }: PasswordSectionProps) => {
    const { t } = useLingui();
    const passwordSchema = useMemo(
        () =>
            z
                .object({
                    newPassword: z.string().superRefine((password, context) => {
                        const rules = checkPasswordRules(password, []);
                        if (!rules.longEnough) {
                            context.addIssue({
                                code: 'custom',
                                message: t({
                                    id: 'settings.account.password.validation.min_length',
                                    message: 'Password must be at least 8 characters.'
                                })
                            });
                        }
                        if (!rules.notOnlyNumbers) {
                            context.addIssue({
                                code: 'custom',
                                message: t({
                                    id: 'settings.account.password.validation.only_numbers',
                                    message: 'The password cannot contain only numbers.'
                                })
                            });
                        }
                    }),
                    confirmPassword: z.string(),
                    revokeTokens: z.boolean()
                })
                .refine((data) => data.newPassword === data.confirmPassword, {
                    message: t({
                        id: 'settings.account.password.validation.mismatch',
                        message: 'Passwords do not match.'
                    }),
                    path: ['confirmPassword']
                }),
        [t]
    );
    const {
        register,
        handleSubmit,
        reset,
        setError,
        formState: { errors, isDirty, isValid }
    } = useForm<PasswordFormInputs>({
        resolver: zodResolver(passwordSchema),
        defaultValues: {
            newPassword: '',
            confirmPassword: '',
            revokeTokens: false
        },
        mode: 'onChange'
    });

    const handleFormSubmit = async (formData: PasswordFormInputs) => {
        const result = await onSubmit(formData.newPassword, formData.revokeTokens);

        if (result.success) {
            reset();
        } else if (result.error) {
            setError('newPassword', {
                type: 'server',
                message: result.error
            });
        }
    };

    return (
        <form
            aria-label={t({
                id: 'settings.account.password.change',
                message: 'Change password'
            })}
            onSubmit={handleSubmit(handleFormSubmit)}
        >
            <Card
                title={t({
                    id: 'settings.account.password.change',
                    message: 'Change password'
                })}
                icon={<KeyRound className="h-5 w-5" />}
                className="mb-6"
            >
                <div className="mb-4">
                    <Input
                        density="compact"
                        label={t({
                            id: 'settings.account.password.new',
                            message: 'New password'
                        })}
                        type="password"
                        autoComplete="new-password"
                        placeholder={t({
                            id: 'settings.account.password.new',
                            message: 'New password'
                        })}
                        helperText={t({
                            id: 'settings.account.password.helper',
                            message:
                                'Use at least 8 characters. Avoid only numbers, common passwords, and anything close to your username or email.'
                        })}
                        error={errors.newPassword?.message}
                        {...register('newPassword')}
                    />
                </div>
                <div className="mb-6">
                    <Input
                        density="compact"
                        label={t({
                            id: 'settings.account.password.confirm',
                            message: 'Confirm password'
                        })}
                        type="password"
                        autoComplete="new-password"
                        placeholder={t({
                            id: 'settings.account.password.confirm',
                            message: 'Confirm password'
                        })}
                        error={errors.confirmPassword?.message}
                        {...register('confirmPassword')}
                    />
                </div>
                <label className="mb-4 flex min-h-11 items-center gap-3 text-sm text-content-secondary">
                    <input type="checkbox" className="size-4 accent-action" {...register('revokeTokens')} />
                    {t({
                        id: 'settings.account.password.revoke_tokens',
                        message: 'Also revoke all developer API tokens'
                    })}
                </label>
                <div className="flex justify-end">
                    <Button
                        density="compact"
                        type="submit"
                        variant="primary"
                        size="md"
                        className="min-h-11! [@media(pointer:fine)]:min-h-10!"
                        disabled={!isDirty || !isValid}
                        isLoading={isLoading}
                        leftIcon={!isLoading ? <Save className="h-4 w-4" /> : undefined}
                    >
                        {isLoading
                            ? t({
                                  id: 'settings.account.password.changing',
                                  message: 'Changing...'
                              })
                            : t({
                                  id: 'settings.account.password.change',
                                  message: 'Change password'
                              })}
                    </Button>
                </div>
            </Card>
        </form>
    );
};

export default PasswordSection;
