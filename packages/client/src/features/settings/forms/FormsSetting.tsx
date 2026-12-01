import { useMemo, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { toast } from '~/utils/toast';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, FileText, Pencil, Trash2 } from '~/ui/icons';
import { SettingsEmptyState, SettingsHeader, SettingsHeaderAction, SettingsListItem } from '../layout';
import { Button, Input, Dropdown, TiptapEditor, api } from '~/components/shared';
import { getSettingsIconClass, SETTINGS_LIST_TITLE } from '~/styles/settingsStyles';
import { useConfirm } from '~/hooks/useConfirm';
import { getForms, getForm, createForm, updateForm, deleteForm } from '~/lib/api/forms';
import { hasPublishableContent } from '~/features/editor/utils/publishChecklist';

interface FormItem {
    id: number;
    title: string;
    content?: string;
}

interface FormInputs {
    title: string;
    content: string;
}

const FormsManagement = () => {
    const { i18n, t } = useLingui();
    const formSchema = useMemo(
        () =>
            z.object({
                title: z
                    .string()
                    .max(
                        50,
                        t({
                            id: 'settings.forms.validation.title_max_length',
                            message: 'Title must be 50 characters or fewer.'
                        })
                    )
                    .refine(
                        (value) => value.trim().length > 0,
                        t({
                            id: 'settings.forms.validation.title_required',
                            message: 'Enter a title.'
                        })
                    ),
                content: z.string().refine(
                    hasPublishableContent,
                    t({
                        id: 'settings.forms.validation.content_required',
                        message: 'Enter form content.'
                    })
                )
            }),
        [t]
    );
    const { confirm } = useConfirm();
    const [showForm, setShowForm] = useState(false);
    const [editingForm, setEditingForm] = useState<FormItem | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const {
        register,
        handleSubmit,
        reset,
        getValues,
        setValue,
        formState: { errors, isSubmitted }
    } = useForm<FormInputs>({ resolver: zodResolver(formSchema) });

    const handleEditorImageUpload = async (file: File) => {
        const uploadFailed = t({
            id: 'editor.media.error.upload',
            message: 'File upload failed.'
        });
        const { data } = await api.uploadImage(file).catch(() => {
            throw new Error(uploadFailed);
        });
        if (data.status === 'DONE') return data.body.url;
        throw new Error(data.errorMessage || uploadFailed);
    };

    const { data: formsData, refetch } = useSuspenseQuery({
        queryKey: ['forms'],
        queryFn: async () => {
            const { data } = await getForms();
            if (data.status === 'DONE') {
                return data.body;
            }
            return { forms: [] };
        }
    });

    const handleDeleteForm = async (form: FormItem) => {
        const confirmed = await confirm({
            title: t({
                id: 'settings.forms.delete.title',
                message: 'Delete form'
            }),
            message: i18n._({
                id: 'settings.forms.delete.message',
                message: 'Delete “{title}”? This action cannot be undone.',
                values: { title: form.title }
            }),
            confirmText: t({
                id: 'common.delete',
                message: 'Delete'
            }),
            variant: 'danger'
        });

        if (!confirmed) return;

        try {
            const { data } = await deleteForm(form.id);

            if (data.status === 'DONE') {
                toast.success(
                    t({
                        id: 'settings.forms.delete.success',
                        message: 'Form deleted.'
                    })
                );
                refetch();
            } else {
                toast.error(
                    data.errorMessage ||
                        t({
                            id: 'settings.forms.delete.failed',
                            message: 'Could not delete the form.'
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
        }
    };

    const handleCreateForm = () => {
        setEditingForm(null);
        reset({
            title: '',
            content: ''
        });
        setShowForm(true);
    };

    const handleEditForm = async (formId: number) => {
        try {
            const { data } = await getForm(formId);
            if (data.status === 'DONE') {
                setEditingForm(data.body);
                reset({
                    title: data.body.title,
                    content: data.body.content || ''
                });
                setShowForm(true);
            } else {
                toast.error(
                    data.errorMessage ||
                        t({
                            id: 'settings.forms.load_detail_failed',
                            message: 'Could not load the form.'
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
        }
    };

    const onSubmit = async (formData: FormInputs) => {
        setIsSubmitting(true);
        try {
            if (editingForm) {
                const { data } = await updateForm(editingForm.id, {
                    title: formData.title,
                    content: formData.content,
                    contentFormat: 'html'
                });
                if (data.status === 'DONE') {
                    toast.success(
                        t({
                            id: 'settings.forms.update.success',
                            message: 'Form updated.'
                        })
                    );
                    closeForm();
                    refetch();
                } else {
                    toast.error(
                        data.errorMessage ||
                            t({
                                id: 'settings.forms.update.failed',
                                message: 'Could not update the form.'
                            })
                    );
                }
            } else {
                const { data } = await createForm({
                    title: formData.title,
                    content: formData.content,
                    contentFormat: 'html'
                });
                if (data.status === 'DONE') {
                    toast.success(
                        t({
                            id: 'settings.forms.create.success',
                            message: 'Form created.'
                        })
                    );
                    closeForm();
                    refetch();
                } else {
                    toast.error(
                        data.errorMessage ||
                            t({
                                id: 'settings.forms.create.failed',
                                message: 'Could not create the form.'
                            })
                    );
                }
            }
        } catch {
            toast.error(
                t({
                    id: 'common.network_error',
                    message: 'A network error occurred.'
                })
            );
        } finally {
            setIsSubmitting(false);
        }
    };

    const closeForm = () => {
        setShowForm(false);
        setEditingForm(null);
        reset({
            title: '',
            content: ''
        });
    };

    const forms = formsData?.forms || [];
    const createAction = (
        <SettingsHeaderAction variant="primary" onClick={handleCreateForm}>
            <Trans id="settings.forms.add">Add form</Trans>
        </SettingsHeaderAction>
    );

    return (
        <div>
            <SettingsHeader
                title={i18n._({
                    id: 'settings.forms.title_count',
                    message: 'Forms ({count})',
                    values: { count: forms.length }
                })}
                description={t({
                    id: 'settings.forms.description',
                    message:
                        'Save content you reuse in posts. In the post editor, type / and choose a form to insert it.'
                })}
                actionPosition="right"
                action={forms.length > 0 ? createAction : undefined}
            />

            {showForm && (
                <form
                    className="mb-6 bg-surface-subtle border border-line rounded-2xl p-6 animate-in fade-in-0 slide-in-from-top-2 motion-interaction"
                    onSubmit={handleSubmit(onSubmit)}
                >
                    <h3 className="text-base font-semibold text-content mb-4">
                        {editingForm
                            ? t({
                                  id: 'settings.forms.editor.edit_title',
                                  message: 'Edit form'
                              })
                            : t({
                                  id: 'settings.forms.editor.add_title',
                                  message: 'Add form'
                              })}
                    </h3>
                    <div className="space-y-4">
                        <Input
                            density="compact"
                            label={t({
                                id: 'settings.forms.fields.title',
                                message: 'Title'
                            })}
                            type="text"
                            placeholder={t({
                                id: 'settings.forms.fields.title_placeholder',
                                message: 'Enter a form title'
                            })}
                            error={errors.title?.message}
                            {...register('title')}
                        />

                        <div>
                            <p className="mb-1.5 ml-1 text-sm font-medium text-content-secondary">
                                {t({
                                    id: 'settings.forms.fields.content',
                                    message: 'Content'
                                })}
                            </p>
                            <div
                                className={`rounded-lg border bg-surface-elevated px-4 pt-2 pb-4 transition-all motion-interaction focus-within:ring-1 sm:px-6 ${
                                    errors.content?.message
                                        ? 'border-danger-line focus-within:border-danger focus-within:ring-danger'
                                        : 'border-line focus-within:border-content-hint focus-within:ring-content-hint'
                                }`}
                            >
                                <TiptapEditor
                                    key={editingForm?.id ?? 'new'}
                                    height="240px"
                                    name="templateContent"
                                    content={getValues('content')}
                                    locale={i18n.locale}
                                    ariaLabel={t({
                                        id: 'settings.forms.fields.content',
                                        message: 'Content'
                                    })}
                                    placeholder={t({
                                        id: 'settings.forms.fields.content_placeholder',
                                        message: 'Write the content to reuse'
                                    })}
                                    onChange={(html) =>
                                        setValue('content', html, { shouldDirty: true, shouldValidate: isSubmitted })
                                    }
                                    onImageUpload={handleEditorImageUpload}
                                    onImageUploadError={(errorMessage) => toast.error(errorMessage)}
                                    showTemplates={false}
                                />
                            </div>
                            {errors.content?.message && (
                                <p role="alert" className="mt-1.5 ml-1 flex items-center gap-1.5 text-sm text-danger">
                                    <AlertCircle aria-hidden className="h-3.5 w-3.5 shrink-0" />
                                    {errors.content.message}
                                </p>
                            )}
                        </div>

                        <div className="flex items-center justify-between gap-3">
                            <Button
                                density="compact"
                                type="button"
                                variant="ghost"
                                size="md"
                                className="min-h-11! [@media(pointer:fine)]:min-h-10!"
                                onClick={closeForm}
                                disabled={isSubmitting}
                            >
                                <Trans id="common.cancel">Cancel</Trans>
                            </Button>
                            <div className="flex items-center gap-3">
                                <Button
                                    density="compact"
                                    type="submit"
                                    variant="primary"
                                    size="md"
                                    className="min-h-11! [@media(pointer:fine)]:min-h-10!"
                                    isLoading={isSubmitting}
                                >
                                    {isSubmitting
                                        ? editingForm
                                            ? t({
                                                  id: 'settings.forms.update.updating',
                                                  message: 'Updating...'
                                              })
                                            : t({
                                                  id: 'settings.forms.create.creating',
                                                  message: 'Creating...'
                                              })
                                        : editingForm
                                          ? t({
                                                id: 'settings.forms.update.action',
                                                message: 'Update form'
                                            })
                                          : t({
                                                id: 'settings.forms.create.action',
                                                message: 'Create form'
                                            })}
                                </Button>
                            </div>
                        </div>
                    </div>
                </form>
            )}

            {forms.length > 0 ? (
                <div className="space-y-3">
                    {forms.map((form) => (
                        <SettingsListItem
                            key={form.id}
                            left={
                                <div className={getSettingsIconClass('default')}>
                                    <FileText aria-hidden className="h-4 w-4" />
                                </div>
                            }
                            actions={
                                <Dropdown
                                    density="compact"
                                    triggerAriaLabel={i18n._({
                                        id: 'settings.forms.open_menu',
                                        message: 'Open form menu: {title}',
                                        values: { title: form.title }
                                    })}
                                    triggerClassName="min-h-11 min-w-11 [@media(pointer:fine)]:min-h-9 [@media(pointer:fine)]:min-w-9"
                                    items={[
                                        {
                                            label: t({
                                                id: 'common.edit',
                                                message: 'Edit'
                                            }),
                                            icon: <Pencil aria-hidden className="h-4 w-4" />,
                                            onClick: () => handleEditForm(form.id)
                                        },
                                        {
                                            label: t({
                                                id: 'common.delete',
                                                message: 'Delete'
                                            }),
                                            icon: <Trash2 aria-hidden className="h-4 w-4" />,
                                            onClick: () => handleDeleteForm(form),
                                            variant: 'danger'
                                        }
                                    ]}
                                />
                            }
                        >
                            <h3 className={SETTINGS_LIST_TITLE}>{form.title}</h3>
                        </SettingsListItem>
                    ))}
                </div>
            ) : !showForm ? (
                <SettingsEmptyState
                    icon={<FileText aria-hidden className="h-5 w-5" />}
                    title={t({
                        id: 'settings.forms.empty',
                        message: 'No forms yet'
                    })}
                    action={createAction}
                />
            ) : null}
        </div>
    );
};

export default FormsManagement;
