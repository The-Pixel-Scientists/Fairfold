// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own name. An account made from an invitation has only an email
// address, so until its owner says who they are here, colleagues see no name
// on what they do. Home asks for it, and the preferences page changes it.

import { changeOwnName, getOwnName, type OwnName } from '@pixel-scientists/domain/auth';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Notice,
  WhenLoaded,
  buttonClassName,
  formText,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { PREFERENCES_PATH } from './paths.ts';

const loadName = () => callApi(getOwnName, {});

function NameForm({ first }: { first: OwnName }) {
  const [done, setDone] = useState(false);
  const form = useSubmit(['givenName', 'familyName'], async (data) => {
    setDone(false);
    await callApi(changeOwnName, {
      body: { givenName: formText(data, 'givenName'), familyName: formText(data, 'familyName') },
    });
    setDone(true);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4 sm:max-w-md">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="givenName" label="First name" error={form.errorFor('givenName')}>
        <Input name="givenName" autoComplete="given-name" defaultValue={first.givenName ?? ''} />
      </FormField>
      <FormField id="familyName" label="Last name" error={form.errorFor('familyName')}>
        <Input name="familyName" autoComplete="family-name" defaultValue={first.familyName ?? ''} />
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" aria-disabled={form.pending || undefined}>
          Save name
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done && 'Name saved.'}
        </p>
      </div>
    </form>
  );
}

export function OwnNameForm() {
  const { state, retry } = useLoad(loadName);
  return (
    <WhenLoaded state={state} label="Loading your name" retry={retry}>
      {(name) => <NameForm first={name} />}
    </WhenLoaded>
  );
}

/** Asks for a name while there is none. A name that could not be read is not asked for. */
export function AskForName() {
  const { state } = useLoad(loadName);
  if (state.status !== 'ready') return null;
  const { givenName, familyName } = state.value;
  if (givenName !== null || familyName !== null) return null;
  return (
    <Notice
      title="Your colleagues cannot see your name yet"
      action={
        <Link to={PREFERENCES_PATH} className={buttonClassName('secondary')}>
          Add your name
        </Link>
      }
    >
      Add it so they know who made a note, wrote a review or gave an approval.
    </Notice>
  );
}
