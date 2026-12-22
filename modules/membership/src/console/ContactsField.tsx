// SPDX-License-Identifier: AGPL-3.0-or-later

import { Checkbox, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';

import { MAX_CONTACTS } from '../contracts/index.ts';
import type { Contact } from '../contracts/index.ts';
import { loadContacts } from './loaders.ts';

/**
 * Who looks after an organisation's membership: any of the people the shared
 * record says are its contacts. They see it on the portal and get its emails.
 */
export function ContactsField({
  form,
  organisationId,
  now = [],
  value,
  onChange,
}: {
  form: Pick<UseSubmit, 'errorFor'>;
  organisationId: string;
  /** Who looks after it already, so someone who has left can be taken off. */
  now?: readonly Contact[];
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const { state, retry } = useLoad(loadContacts, organisationId);
  const error = form.errorFor('contactIds');
  return (
    <fieldset id="contactIds" tabIndex={-1} className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-body font-medium text-ink">
        Who looks after the membership
      </legend>
      <p className="text-sm text-muted">
        {`Up to ${String(MAX_CONTACTS)} of the organisation’s contacts. They see it on the portal and get emails about it.`}
      </p>
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
      <WhenLoaded state={state} label="Loading its contacts" retry={retry}>
        {({ people }) => {
          const gone = now.filter(
            ({ personId }) => value.includes(personId) && !people.some(({ id }) => id === personId),
          );
          const every = [
            ...people,
            ...gone.map(({ personId, name }) => ({
              id: personId,
              name: `${name ?? 'Someone no longer on record'}, no longer a contact`,
            })),
          ];
          return every.length === 0 ? (
            <p className="text-body text-ink">
              The shared record has no contacts for this organisation. Add one in CRM, then come
              back.
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {every.map(({ id, name }) => (
                <Checkbox
                  key={id}
                  label={name}
                  checked={value.includes(id)}
                  onCheckedChange={(chosen) => {
                    onChange(chosen ? [...value, id] : value.filter((each) => each !== id));
                  }}
                />
              ))}
            </div>
          );
        }}
      </WhenLoaded>
    </fieldset>
  );
}
