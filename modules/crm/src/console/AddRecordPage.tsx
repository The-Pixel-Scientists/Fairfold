// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adding an organisation or a person by hand, for members who manage
// records. The details are checked against the records already there
// first: when any look like the new one, the member sees them and either
// opens one of them or adds the new record anyway. Changing a detail after
// the check means the next save checks again. A new person's email address is
// how the record is told apart, so one added without is checked by name.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeader,
  Panel,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { addRecord, findSimilarRecords } from '../contracts/index.ts';
import type { NewRecord, SimilarRecord } from '../contracts/index.ts';
import { emptyOrganisation, organisationBody, OrganisationFields } from './ChangeDetails.tsx';
import type { OrganisationField, OrganisationValues } from './ChangeDetails.tsx';
import { matchWords } from './duplicates/words.ts';
import { forStaff } from './words.ts';
import { Needs } from './Needs.tsx';
import { CRM_PATH, organisationPath, personPath } from './paths.ts';

/** Each field's id is its path in the request, so a problem the server answers lands on it. */
const organisationFieldIds = {
  name: 'input.name',
  legalForm: 'input.legalForm',
  line1: 'input.registeredAddress.line1',
  line2: 'input.registeredAddress.line2',
  town: 'input.registeredAddress.town',
  postcode: 'input.registeredAddress.postcode',
  countryCode: 'input.registeredAddress.countryCode',
  website: 'input.website',
} as const satisfies Record<OrganisationField, string>;

const personFieldIds = {
  givenName: 'input.givenName',
  familyName: 'input.familyName',
  email: 'input.email',
  phone: 'input.phone',
} as const;

type PersonValues = Record<keyof typeof personFieldIds, string>;

const emptyPerson: PersonValues = { givenName: '', familyName: '', email: '', phone: '' };

const recordPath = (record: { kind: 'organisation' | 'person'; id: string }) =>
  record.kind === 'organisation' ? organisationPath(record.id) : personPath(record.id);

const words = {
  organisation: {
    title: 'Add an organisation',
    description:
      'Add an organisation you work with. We check first for records that look like it, so you do not add one twice.',
    one: 'organisation',
  },
  person: {
    title: 'Add a person',
    description:
      'Add a person you work with. We check first for records that look like them, so you do not add one twice.',
    one: 'person',
  },
} as const;

function AddRecord({ kind }: { kind: 'organisation' | 'person' }) {
  const navigate = useNavigate();
  const [organisation, setOrganisation] = useState<OrganisationValues>(emptyOrganisation);
  const [person, setPerson] = useState<PersonValues>(emptyPerson);
  /** The records like this one, once checked; null until the current details are checked. */
  const [similar, setSimilar] = useState<readonly SimilarRecord[] | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());

  const body = (): NewRecord =>
    kind === 'organisation'
      ? {
          kind,
          input: { ...organisationBody(organisation), identifiers: [] },
        }
      : {
          kind,
          input: {
            givenName: person.givenName,
            familyName: person.familyName,
            email: person.email.trim() === '' ? null : person.email,
            ...(person.phone === '' ? {} : { phone: person.phone }),
          },
        };

  const fields =
    kind === 'organisation' ? Object.values(organisationFieldIds) : Object.values(personFieldIds);

  const form = useSubmit(fields, async () => {
    if (similar === null) {
      const found = await call(findSimilarRecords, { body: body() });
      if (found.similar.length > 0) {
        setSimilar(found.similar);
        return;
      }
    }
    const added = await call(addRecord, { body: body() }, { idempotencyKey: key });
    navigate(recordPath(added));
  });

  /** A change after the check is new details: check again, and add under a new key. */
  function changed() {
    setSimilar(null);
    setKey(crypto.randomUUID());
  }

  const setPersonField = (field: keyof PersonValues) => ({
    name: personFieldIds[field],
    value: person[field],
    onChange: (event: { currentTarget: { value: string } }) => {
      const { value } = event.currentTarget;
      setPerson((now) => ({ ...now, [field]: value }));
      changed();
    },
  });

  const { title, description, one } = words[kind];

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        breadcrumbs={[{ label: 'Organisations and people', to: CRM_PATH }, { label: title }]}
        title={title}
        description={description}
      />
      <Panel title={kind === 'organisation' ? 'The organisation' : 'The person'}>
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-5">
          <ErrorSummary
            key={form.attempt}
            errors={form.errors.map((error) => ({ ...error, message: forStaff(error.message) }))}
          />
          {kind === 'organisation' ? (
            <OrganisationFields
              ids={organisationFieldIds}
              values={organisation}
              onChange={(field, value) => {
                setOrganisation((now) => ({ ...now, [field]: value }));
                changed();
              }}
              errorFor={form.errorFor}
            />
          ) : (
            <>
              <FormField
                id={personFieldIds.givenName}
                label="First name"
                error={forStaff(form.errorFor(personFieldIds.givenName))}
              >
                <Input autoComplete="off" {...setPersonField('givenName')} />
              </FormField>
              <FormField
                id={personFieldIds.familyName}
                label="Last name"
                error={forStaff(form.errorFor(personFieldIds.familyName))}
              >
                <Input autoComplete="off" {...setPersonField('familyName')} />
              </FormField>
              <FormField
                id={personFieldIds.email}
                label="Email address"
                optional
                hint="Leave it empty if they have none. You can add one later, and until then nothing is emailed to them."
                error={form.errorFor(personFieldIds.email)}
              >
                <Input
                  type="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  {...setPersonField('email')}
                />
              </FormField>
              <FormField
                id={personFieldIds.phone}
                label="Phone number"
                optional
                error={form.errorFor(personFieldIds.phone)}
              >
                <Input
                  type="tel"
                  autoComplete="off"
                  className="max-w-xs"
                  {...setPersonField('phone')}
                />
              </FormField>
            </>
          )}
          {similar !== null && similar.length > 0 && (
            <section
              aria-labelledby="similar-heading"
              className="flex flex-col gap-3 rounded-md border border-divider bg-accent-soft p-4"
            >
              <h2 id="similar-heading" className="text-body font-semibold text-ink">
                {similar.length === 1
                  ? 'One record looks like this one'
                  : `${String(similar.length)} records look like this one`}
              </h2>
              <p className="text-body text-muted">
                Open a record to check it. If none of them is this {one}, add it anyway.
              </p>
              <ul className="flex flex-col gap-2">
                {similar.map((record) => (
                  <li key={record.id} className="flex flex-col">
                    <Link to={recordPath(record)}>{record.label}</Link>
                    <span className="text-sm text-muted">{matchWords(record.signals)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              {similar !== null && similar.length > 0 ? `Add the ${one} anyway` : `Add the ${one}`}
            </Button>
            <Link to={CRM_PATH}>Cancel</Link>
          </div>
        </form>
      </Panel>
    </div>
  );
}

/** Adding an organisation by hand. */
export function AddOrganisationPage() {
  return (
    <Needs permission="crm.records.manage">
      <AddRecord kind="organisation" />
    </Needs>
  );
}

/** Adding a person by hand. */
export function AddPersonPage() {
  return (
    <Needs permission="crm.records.manage">
      <AddRecord kind="person" />
    </Needs>
  );
}
