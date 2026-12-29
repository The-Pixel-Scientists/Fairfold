// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The boxes about the person a case is about, on a new referral and when
// their details change. Only a first name is asked for: a person can be
// helped before they have said who they are.

import { Checkbox, DateInput, useCan } from '@pixel-scientists/ui';

import type { CaseClient, ClientInput } from '../contracts/index.ts';
import { findPeople, Finder } from './Finder.tsx';
import type { Found } from './Finder.tsx';
import { LongBox, TextBox } from './Page.tsx';

type Text = Omit<ClientInput, 'bornOn' | 'emailReminders' | 'personId'>;

export interface ClientDraft extends Text {
  bornOn: string | null;
  emailReminders: boolean;
  person: Found | null;
}

export const emptyClient: ClientDraft = {
  givenName: '',
  familyName: '',
  knownAs: '',
  pronouns: '',
  bornOn: null,
  email: '',
  emailReminders: false,
  phone: '',
  address: '',
  language: '',
  contactAdvice: '',
  emergencyContact: '',
  person: null,
};

export const draftOf = ({ person, ...client }: CaseClient): ClientDraft => ({
  givenName: client.givenName,
  familyName: client.familyName,
  knownAs: client.knownAs,
  pronouns: client.pronouns,
  bornOn: client.bornOn,
  email: client.email,
  emailReminders: client.emailReminders,
  phone: client.phone,
  address: client.address,
  language: client.language,
  contactAdvice: client.contactAdvice,
  emergencyContact: client.emergencyContact,
  person: person === null ? null : { id: person.id, label: person.name ?? 'Someone in CRM' },
});

/** What is sent. The link to CRM is left out by a member who cannot see it, so theirs never clears it. */
export const clientBody = ({ person, ...rest }: ClientDraft, seesCrm: boolean): ClientInput => ({
  ...rest,
  ...(seesCrm ? { personId: person?.id ?? null } : {}),
});

export const useSeesCrm = () => useCan('crm.records.read');

export const clientFields = [
  'givenName',
  'familyName',
  'knownAs',
  'pronouns',
  'bornOn',
  'phone',
  'email',
  'emailReminders',
  'address',
  'language',
  'contactAdvice',
  'emergencyContact',
  'personId',
] as const;

export function ClientFields({
  draft,
  onChange,
  errorFor,
}: {
  draft: ClientDraft;
  onChange: (draft: ClientDraft) => void;
  errorFor: (field: string) => string | undefined;
}) {
  const seesCrm = useSeesCrm();
  const box = (id: keyof Text, label: string, hint?: string) => ({
    id,
    label,
    value: draft[id],
    error: errorFor(id),
    onChange: (value: string) => {
      onChange({ ...draft, [id]: value });
    },
    ...(hint === undefined ? {} : { hint }),
    ...(id === 'givenName' ? {} : { optional: true }),
  });
  return (
    <>
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <TextBox {...box('givenName', 'First name')} />
        <TextBox {...box('familyName', 'Family name')} />
        <TextBox {...box('knownAs', 'What they like to be called')} />
        <TextBox {...box('pronouns', 'Pronouns')} />
      </div>
      <DateInput
        id="bornOn"
        legend="Date of birth (optional)"
        value={draft.bornOn}
        error={errorFor('bornOn')}
        onChange={(bornOn) => {
          onChange({ ...draft, bornOn });
        }}
      />
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <TextBox {...box('phone', 'Phone')} type="tel" inputMode="tel" />
        <TextBox {...box('email', 'Email')} type="email" inputMode="email" />
      </div>
      <div className="flex flex-col gap-1">
        <Checkbox
          id="emailReminders"
          label="They agreed to be emailed reminders of appointments at this address"
          aria-describedby="emailReminders-hint"
          checked={draft.emailReminders}
          onCheckedChange={(emailReminders) => {
            onChange({ ...draft, emailReminders });
          }}
        />
        <p id="emailReminders-hint" className="text-sm text-muted">
          Ask who else reads their email first. The reminder gives the day and time, never the
          service, the place or who it is with. Only a service set to send reminders sends any.
        </p>
      </div>
      <LongBox {...box('address', 'Address')} rows={3} />
      <TextBox
        {...box('language', 'Language', 'If they would like to speak or read another language.')}
      />
      <LongBox
        {...box(
          'contactAdvice',
          'How to contact them safely',
          'Such as text only, never leave a voicemail, or not after 5pm.',
        )}
        rows={2}
      />
      <LongBox
        {...box(
          'emergencyContact',
          'Who to call in an emergency',
          'Their name, number and who they are.',
        )}
        rows={2}
      />
      {seesCrm && (
        <Finder
          id="personId"
          label="The same person in CRM"
          hint="Search by name, only if they are already there. Anyone who can open this case and read CRM will see the link."
          find={findPeople}
          chosen={draft.person}
          onChange={(person) => {
            onChange({ ...draft, person });
          }}
          error={errorFor('personId')}
        />
      )}
    </>
  );
}
