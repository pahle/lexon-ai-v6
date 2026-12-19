'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  OrganizationSettingsInputSchema,
  type OrganizationSettingsInput,
  type OrganizationDeletionJob,
  type OrganizationSummary,
} from '@lexon/contracts';
import {
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from '../ui/field';
import { Input } from '../ui/input';
import { Switch } from '../ui/switch';
import { Checkbox } from '../ui/checkbox';
import { FormAlert } from '../forms/form-alert';
import { PendingButton } from '../forms/pending-button';
import { useSubmissionLock } from '../forms/use-submission-lock';
import { lifecycleApi } from '@/lib/lifecycle-api';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import {
  IdentityClientError,
  SLUG_TAKEN_MESSAGE,
} from '../../lib/identity-client';
import { identityApi, identityMessage, saveFailureMessage } from './page-state';
import {
  SettingsField,
  SettingsHeading,
  settingsDescriptionClass,
  settingsLabelClass,
} from '../settings/settings-section';

export function OrganizationSettings({
  organization,
}: {
  organization: OrganizationSummary;
  embeddedInSettings?: boolean;
}) {
  const [current, setCurrent] = useState(organization);
  const [failure, setFailure] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [deleteIrreversible, setDeleteIrreversible] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteStarted, setDeleteStarted] = useState(false);
  const deletionVisible =
    organization.kind === 'team' && organization.role === 'owner';
  const [deletionJob, setDeletionJob] =
    useState<OrganizationDeletionJob | null>(null);
  const submission = useSubmissionLock();
  const form = useForm<OrganizationSettingsInput>({
    resolver: zodResolver(OrganizationSettingsInputSchema),
    defaultValues: { name: organization.name, slug: organization.slug },
  });

  useEffect(() => {
    setCurrent(organization);
    form.reset({ name: organization.name, slug: organization.slug });
    setFailure('');
  }, [form, organization]);

  useEffect(() => {
    if (!deletionVisible) {
      setDeletionJob(null);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      void lifecycleApi
        .organizationDeletionStatus(organization.id)
        .then((result) => {
          if (!active) return;
          setDeletionJob(result.job);
          if (
            result.job?.status === 'queued' ||
            result.job?.status === 'running'
          )
            timer = setTimeout(load, 2000);
        })
        .catch(() => undefined);
    };
    load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [deleteStarted, deletionVisible, organization.id]);

  async function requestDeletion() {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await lifecycleApi.requestOrganizationDeletion(organization.id, {
        organizationName: current.name,
        confirmIrreversible: true,
      });
      setDeleteStarted(true);
    } catch {
      setDeleteError('Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  }

  if (organization.kind === 'personal' || organization.role !== 'owner') {
    return (
      <p className="text-sm text-muted-foreground">
        Only team owners can change organization settings. Personal cannot be
        renamed.
      </p>
    );
  }

  async function saveDetails(input: OrganizationSettingsInput) {
    setFailure('');
    await submission.run(async () => {
      try {
        const updated = await identityApi.updateOrganization(
          organization.id,
          input,
        );
        setCurrent(updated);
        form.reset({ name: updated.name, slug: updated.slug });
        toast.success('Organization settings saved.');
      } catch (error) {
        if (
          error instanceof IdentityClientError &&
          error.code === 'ORG_SLUG_TAKEN'
        ) {
          // Only the rejected value reverts; the other typed values stay.
          form.setValue('slug', current.slug);
          form.setError('slug', { message: SLUG_TAKEN_MESSAGE });
          return;
        }
        setFailure(saveFailureMessage('the organization settings', error));
      }
    });
  }

  async function updateTwoFactor(require2fa: boolean) {
    setFailure('');
    await submission.run(async () => {
      try {
        setCurrent(
          await identityApi.updateOrganization(organization.id, { require2fa }),
        );
        toast.success('Organization security setting saved.');
      } catch (error) {
        setFailure(identityMessage(error));
      }
    });
  }

  return (
    <section
      aria-labelledby="organization-general-heading"
      className="flex flex-col gap-3"
    >
      <SettingsHeading
        id="organization-general-heading"
        title="General"
        description={`Settings for everyone in ${current.name}.`}
      />
      {failure ? <FormAlert>{failure}</FormAlert> : null}
      <form noValidate onSubmit={form.handleSubmit(saveDetails)}>
        <FieldGroup className="gap-0">
          <SettingsField data-invalid={!!form.formState.errors.name}>
            <FieldContent className="gap-0">
              <FieldLabel
                htmlFor="organization-name"
                className={settingsLabelClass}
              >
                Organization name
              </FieldLabel>
              <FieldDescription className={settingsDescriptionClass}>
                Shown in the organization switcher.
              </FieldDescription>
            </FieldContent>
            <FieldContent className="flex-none gap-1 md:items-end">
              <Input
                id="organization-name"
                aria-invalid={!!form.formState.errors.name}
                aria-describedby={
                  form.formState.errors.name
                    ? 'organization-name-error'
                    : undefined
                }
                {...form.register('name')}
                className="w-full md:w-[280px] md:max-w-[280px]"
              />
              {form.formState.errors.name ? (
                <FieldError id="organization-name-error">
                  {form.formState.errors.name.message}
                </FieldError>
              ) : null}
            </FieldContent>
          </SettingsField>
          <SettingsField data-invalid={!!form.formState.errors.slug}>
            <FieldContent className="gap-0">
              <FieldLabel
                htmlFor="organization-slug"
                className={settingsLabelClass}
              >
                Slug
              </FieldLabel>
              <FieldDescription className={settingsDescriptionClass}>
                Used in links. Lowercase letters, numbers, and hyphens.
              </FieldDescription>
            </FieldContent>
            <FieldContent className="flex-none gap-1 md:items-end md:text-right">
              <Input
                id="organization-slug"
                aria-invalid={!!form.formState.errors.slug}
                aria-describedby={
                  form.formState.errors.slug
                    ? 'organization-slug-error'
                    : undefined
                }
                {...form.register('slug')}
                className="w-full md:w-[280px] md:max-w-[280px]"
              />
              {form.formState.errors.slug ? (
                <FieldError id="organization-slug-error">
                  {form.formState.errors.slug.message}
                </FieldError>
              ) : null}
            </FieldContent>
          </SettingsField>
          <SettingsField inline>
            <FieldContent className="gap-0">
              <FieldTitle className={settingsLabelClass}>
                Require two-step verification
              </FieldTitle>
              <FieldDescription className={settingsDescriptionClass}>
                Members without it must set it up before they can open this
                workspace.
              </FieldDescription>
            </FieldContent>
            <FieldContent className="flex-none">
              <Switch
                aria-label="Require two-factor authentication"
                checked={current.require2fa}
                disabled={submission.pending}
                onCheckedChange={(checked) => void updateTwoFactor(checked)}
              />
            </FieldContent>
          </SettingsField>
          <div className="flex justify-end pt-4">
            <PendingButton
              className="bg-clip-border [&_.invisible]:hidden"
              type="submit"
              pending={submission.pending}
              pendingLabel="Saving…"
            >
              Save changes
            </PendingButton>
          </div>
        </FieldGroup>
      </form>
      <div className="pt-5 pb-2 font-semibold text-destructive">
        Danger zone
      </div>
      {deletionJob?.status === 'queued' || deletionJob?.status === 'running' ? (
        <Alert role="status">
          <AlertTitle>
            {deletionJob.status === 'queued'
              ? 'Deletion queued'
              : 'Deletion running'}
          </AlertTitle>
          <AlertDescription>
            The workspace becomes unavailable when deletion completes.
            Encryption-key destruction is verified before completion.
          </AlertDescription>
        </Alert>
      ) : null}
      {deletionJob?.status === 'failed' ? (
        <Alert role="alert" variant="destructive">
          <AlertTitle>Deletion failed</AlertTitle>
          <AlertDescription>
            Deletion stopped before completion. Retry deletion or contact
            support if it fails again.
          </AlertDescription>
        </Alert>
      ) : null}
      {deletionJob?.status === 'failed' && deletionJob.errorCode ? (
        <details className="text-[13px] text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">
            Technical details
          </summary>
          <code className="mt-1 block font-mono break-all">
            {deletionJob.errorCode}
          </code>
        </details>
      ) : null}
      <SettingsField inline>
        <FieldContent className="gap-0">
          <FieldTitle className="text-sm font-medium text-destructive">
            Delete organization
          </FieldTitle>
          <FieldDescription className={settingsDescriptionClass}>
            Permanently deletes organization data. Owners can request an export
            first.
          </FieldDescription>
        </FieldContent>
        <FieldContent className="flex-none">
          <Button
            variant="outline"
            className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={
              deletionJob?.status === 'queued' ||
              deletionJob?.status === 'running'
            }
            onClick={() => setDeleteOpen(true)}
          >
            Delete organization
          </Button>
        </FieldContent>
      </SettingsField>
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent elevated>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteStarted
                ? 'Deleting organization'
                : deletionJob?.status === 'failed'
                  ? 'Organization deletion is not complete'
                  : `Delete ${current.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteStarted
                ? 'Deleting organization data. The workspace is unavailable while deletion is in progress; if deletion stops, it can be retried.'
                : deletionJob?.status === 'failed'
                  ? 'Deletion stopped before completion. The organization remains unavailable. Retry deletion or contact support if it fails again.'
                  : 'This permanently deletes documents, chats, workflows, settings, and stored files in this organization. The workspace becomes unavailable immediately, and backup copies expire under the documented retention window.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteStarted ? (
            <div className="flex items-center gap-2.5 text-sm">
              <Spinner aria-hidden="true" />
              <span>Deleting organization data…</span>
            </div>
          ) : deletionJob?.status === 'failed' ? null : (
            <div className="grid gap-3">
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href="/workspace?settings=audit" />}
              >
                Request export first
              </Button>
              <label className="grid gap-2 text-sm font-medium">
                Type {current.name} to confirm
                <Input
                  value={deleteName}
                  onChange={(event) => setDeleteName(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <Checkbox
                  checked={deleteIrreversible}
                  onCheckedChange={(checked) =>
                    setDeleteIrreversible(checked === true)
                  }
                />
                I understand this cannot be undone.
              </label>
            </div>
          )}
          {deleteError ? (
            <Alert role="alert" variant="destructive">
              <AlertTitle>Unable to delete organization</AlertTitle>
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          ) : null}
          {deleteStarted ? null : deletionJob?.status === 'failed' ? (
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteBusy}>Close</AlertDialogCancel>
              <Button
                disabled={deleteBusy}
                onClick={() => void requestDeletion()}
              >
                {deleteBusy ? 'Retrying…' : 'Retry verification'}
              </Button>
            </AlertDialogFooter>
          ) : (
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteBusy}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={
                  deleteName !== current.name ||
                  !deleteIrreversible ||
                  deleteBusy
                }
                onClick={(event) => {
                  event.preventDefault();
                  void requestDeletion();
                }}
              >
                {deleteBusy ? 'Deleting organization…' : 'Delete organization'}
              </AlertDialogAction>
            </AlertDialogFooter>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
