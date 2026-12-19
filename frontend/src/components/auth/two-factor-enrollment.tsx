'use client';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ReauthenticateInputSchema,
  type ReauthenticateInput,
} from '@lexon/contracts';
import { authClient } from '../../lib/auth-client';
import { createIdentityClient } from '../../lib/identity-client';
import { AuthCard } from './auth-card';
import { FormInput, authFailure } from './form-input';
import { FieldGroup } from '../ui/field';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { PendingButton } from '../forms/pending-button';
import { useSubmissionLock } from '../forms/use-submission-lock';
import { AuthenticationCodeForm } from './authentication-code-form';
import { RecoveryCodes } from './recovery-codes';
import { QrCode } from './qr-code';
export function TwoFactorEnrollment({
  onComplete,
  presentation = 'card',
  headingLevel = 1,
  showBrandFooter = true,
}: {
  onComplete: () => Promise<void>;
  presentation?: 'card' | 'page';
  headingLevel?: 1 | 2 | 3;
  showBrandFooter?: boolean;
}) {
  const [setup, setSetup] = useState<{
    totpURI: string;
    backupCodes: string[];
  } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [failure, setFailure] = useState('');
  const submission = useSubmissionLock();
  const form = useForm<ReauthenticateInput>({
    resolver: zodResolver(ReauthenticateInputSchema),
    defaultValues: { password: '' },
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
  if (codes)
    return (
      <RecoveryCodes
        codes={codes}
        headingLevel={headingLevel}
        showBrandFooter={showBrandFooter}
        onDismiss={() => {
          setCodes(null);
          void onComplete();
        }}
      />
    );
  if (setup) {
    const uri = new URL(setup.totpURI);
    return (
      <AuthCard
        presentation={presentation}
        showBrandFooter={showBrandFooter}
        title="Connect your authenticator"
        headingLevel={headingLevel}
        description="Scan this code with your authenticator app, then enter its six-digit verification code."
      >
        <div className="flex flex-col items-center gap-3">
          <QrCode
            value={setup.totpURI}
            label="QR code for authenticator setup"
          />
          <p className="text-center text-sm text-muted-foreground">
            {uri.searchParams.get('issuer') ?? 'Lexon'} ·{' '}
            {decodeURIComponent(
              uri.pathname.slice(1).split(':', 2).at(-1) ??
                uri.pathname.slice(1),
            )}
          </p>
        </div>
        <details className="rounded-lg border border-border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">
            Cannot scan? Enter the setup key manually
          </summary>
          <dl className="mt-3 grid gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Issuer</dt>
              <dd>{uri.searchParams.get('issuer') ?? 'Lexon'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Account</dt>
              <dd>{decodeURIComponent(uri.pathname.slice(1))}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Setup key</dt>
              <dd>
                <code className="mt-1 block rounded-md bg-muted px-2 py-1 font-mono text-[13px] break-all">
                  {uri.searchParams.get('secret')}
                </code>
              </dd>
            </div>
          </dl>
        </details>
        <AuthenticationCodeForm
          onSubmit={async (input) => {
            const result = await authClient.twoFactor.verifyTotp(input);
            if (result.error) throw new Error('Verification failed');
            setCodes(setup.backupCodes);
            setSetup(null);
          }}
        />
      </AuthCard>
    );
  }
  return (
    <AuthCard
      presentation={presentation}
      showBrandFooter={showBrandFooter}
      title="Two-factor authentication"
      headingLevel={headingLevel}
      description="Protect your account with an authenticator app."
    >
      <form
        noValidate
        method="post"
        onSubmit={form.handleSubmit((input) =>
          submission.run(async () => {
            setFailure('');
            try {
              await createIdentityClient({ baseUrl: '/api' }).reauthenticate(
                input,
              );
              const result = await authClient.twoFactor.enable({
                password: input.password,
              });
              if (result.error || !result.data || !('totpURI' in result.data)) {
                setFailure(authFailure(result.error));
                return;
              }
              setSetup({
                totpURI: result.data.totpURI,
                backupCodes: result.data.backupCodes,
              });
              form.reset();
            } catch {
              setFailure(
                'Unable to start enrollment. Reauthenticate and try again.',
              );
            }
          }),
        )}
      >
        <FieldGroup>
          {failure ? (
            <Alert role="alert" variant="destructive">
              <AlertTitle>Unable to start enrollment</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}
          <FormInput
            label="Enrollment password"
            type="password"
            autoComplete="current-password"
            registration={form.register('password')}
            error={form.formState.errors.password}
          />
          <PendingButton
            type="submit"
            pending={submission.pending}
            pendingLabel="Setting up authenticator…"
          >
            Set up authenticator
          </PendingButton>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
