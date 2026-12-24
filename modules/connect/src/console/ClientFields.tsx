// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The form for an API client: its name, what it may read, what it may
// change, whether it may use personal data, and how often it may ask. The
// same fields make a client and change one.

import type { Permission } from '@pixel-scientists/domain/platform';
import { clientChangePermissions, clientReadFor } from '@pixel-scientists/domain/platform';
import { CheckboxGroup, FormField, Input, RadioGroup } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  DEFAULT_CLIENT_REQUESTS_PER_MINUTE,
  MAX_CLIENT_REQUESTS_PER_MINUTE,
} from '../contracts/index.ts';
import type { Client, ClientInput } from '../contracts/index.ts';
import { text, texts, wholeNumber } from './parts.tsx';
import { ceilingOptions, changeOptions, readOptions } from './words.ts';

/** The form's fields, in order, for its error summary. */
export const clientFields = ['name', 'permissions', 'ceiling', 'requestsPerMinute'] as const;

/** What the form holds. The contract refuses anything that is not one of its choices, in words. */
export const clientFrom = (form: FormData): ClientInput =>
  ({
    name: text(form, 'name'),
    permissions: [...texts(form, 'reads'), ...texts(form, 'changes')],
    ceiling: text(form, 'ceiling'),
    requestsPerMinute: wholeNumber(form, 'requestsPerMinute'),
  }) as ClientInput;

const changes = (id: Permission): boolean => clientChangePermissions.includes(id);

/** The reads a client needs beside the changes chosen: a change answers with the record. */
const readsFor = (chosen: readonly string[]): string[] =>
  chosen.flatMap((id) => clientReadFor(id as Permission) ?? []);

export function ClientFields({
  errorFor,
  client,
}: {
  errorFor: (field: string) => string | undefined;
  /** The client being changed, or none for a new one. */
  client?: Client;
}) {
  const held = client?.permissions ?? [];
  const [reading, setReading] = useState<string[]>(held.filter((id) => !changes(id)));
  const [changing, setChanging] = useState<string[]>(held.filter(changes));
  const [ceiling, setCeiling] = useState<string>(client?.ceiling ?? 'internal');
  return (
    <>
      <FormField
        label="Name"
        id="name"
        hint="What the client is, such as your finance system. Do not name a person."
        error={errorFor('name')}
      >
        <Input name="name" maxLength={100} autoComplete="off" defaultValue={client?.name} />
      </FormField>
      <CheckboxGroup
        legend="What it may read"
        id="permissions"
        name="reads"
        values={reading}
        onValuesChange={setReading}
        options={readOptions}
        error={errorFor('permissions')}
      />
      <CheckboxGroup
        legend="What it may create and change"
        id="changes"
        name="changes"
        values={changing}
        onValuesChange={(chosen) => {
          setChanging(chosen);
          setReading([...new Set([...reading, ...readsFor(chosen)])]);
        }}
        options={changeOptions}
        hint="Leave these clear for a client that only reads. No client can award, pay, decide, delete a record or change who has access. Choosing a kind of record here also lets the client read it."
      />
      <RadioGroup
        legend="Personal data"
        id="ceiling"
        name="ceiling"
        value={ceiling}
        onValueChange={setCeiling}
        options={ceilingOptions}
        error={errorFor('ceiling')}
      />
      <FormField
        label="Requests a minute"
        id="requestsPerMinute"
        hint={`Up to ${String(MAX_CLIENT_REQUESTS_PER_MINUTE)}. A request over it is refused with a message saying so, and the client can try again a minute later.`}
        error={errorFor('requestsPerMinute')}
      >
        <Input
          name="requestsPerMinute"
          inputMode="numeric"
          defaultValue={String(client?.requestsPerMinute ?? DEFAULT_CLIENT_REQUESTS_PER_MINUTE)}
          autoComplete="off"
          className="max-w-32"
        />
      </FormField>
    </>
  );
}
