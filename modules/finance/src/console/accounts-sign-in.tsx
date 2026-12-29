// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signing in to an accounts package that asks a person to, such as
// QuickBooks Online (ADR 0120). The member goes to the package, picks their
// company there, and comes back to AccountsConnectedPage.

import {
  Button,
  CopyButton,
  FormField,
  Input,
  Notice,
  useStepUp,
  useAction,
} from '@pixel-scientists/ui';

import { accountsPackages } from '../contracts/index.ts';
import type { AccountsLink } from '../contracts/index.ts';
import { leaveFor } from './leave.ts';
import { startSignIn } from './loaders.ts';

/** Where the package sends a member back to, which it has to be told first. */
export function ReturnAddress({ address }: { address: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body text-ink">
        Give your app this redirect address. It has to match exactly.
      </p>
      <p className="flex flex-wrap items-center gap-2">
        <code className="rounded-sm bg-sunken px-2 py-1 text-sm break-all">{address}</code>
        <CopyButton what="redirect address" value={address} />
      </p>
    </div>
  );
}

/** Sends the member to the package to sign in. The address comes from the server. */
export function SignInButton({ link, again = false }: { link: AccountsLink; again?: boolean }) {
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const { label } = accountsPackages[link.package];
  return (
    <>
      <Button
        variant={again ? 'secondary' : 'primary'}
        onClick={() =>
          void action.run(startSignIn, ({ address }) => {
            leaveFor(address);
            return `Taking you to ${label}.`;
          })
        }
      >
        Sign in to {label}
        {again && ' again'}
      </Button>
      {action.said}
      {stepUp.dialog}
    </>
  );
}

/** What to do where no one has signed in yet, or the sign-in has ended. */
export function SignIn({
  link,
  returnTo,
  canManage,
}: {
  link: AccountsLink;
  returnTo: string;
  canManage: boolean;
}) {
  const { label } = accountsPackages[link.package];
  return (
    <Notice tone="warning" title={`Sign in to ${label} to carry on`}>
      {canManage ? (
        <div className="flex flex-col gap-4">
          <p>
            Sign in as someone who looks after your organisation's accounts there, and choose the
            company these records belong in. You come back here afterwards.
          </p>
          <ReturnAddress address={returnTo} />
          <div>
            <SignInButton link={link} />
          </div>
        </div>
      ) : (
        <p>An administrator, or someone who looks after finance, can do this.</p>
      )}
    </Notice>
  );
}

/** The user a package's app signs in as, with the company they belong to. */
export function SignInAsField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <FormField
      id="signInAs"
      label={accountsPackages.intacct.userLabel}
      hint="The user, then the company, such as fairfold@your-company. Add |entity to work in one entity."
      error={error}
    >
      <Input
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}
