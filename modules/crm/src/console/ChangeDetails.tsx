// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changing a record from its crm page, for members who manage records
// (`party.records.manage`): an organisation's details, a person's name and
// phone number, and an organisation's identifiers. Each form opens in its
// panel, sends the change through party's record routes and, once saved,
// the page reads the record again, so its value history shows the change.
// An email address can be added, or corrected while the person has no account.
// With one it is not changed here: it is how they sign in.

import { call } from '@pixel-scientists/domain/api';
import { homeCountry } from '@pixel-scientists/domain/platform';
import {
  addIdentifier,
  countryChoices,
  identifierSchemeIds,
  identifierSchemes,
  legalForms,
  updateOrganisation,
  updatePerson,
} from '@pixel-scientists/party/contracts';
import type {
  ConsoleOrganisation,
  ConsolePerson,
  IdentifierScheme,
  LegalForm,
} from '@pixel-scientists/party/contracts';
import {
  Button,
  ErrorSummary,
  FieldGroup,
  FormField,
  Input,
  Select,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import { forStaff } from './words.ts';

const countryOptions = countryChoices;

/** WebKit lets the chosen option's text run past a narrow select and widen the page; paint containment stops that. */
const CLIP = 'contain-paint';

export const organisationIds = {
  name: 'name',
  legalForm: 'legalForm',
  line1: 'registeredAddress.line1',
  line2: 'registeredAddress.line2',
  town: 'registeredAddress.town',
  postcode: 'registeredAddress.postcode',
  countryCode: 'registeredAddress.countryCode',
  website: 'website',
} as const;

export type OrganisationValues = Record<keyof typeof organisationIds, string>;

function organisationValues(organisation: ConsoleOrganisation): OrganisationValues {
  const { registeredAddress: address } = organisation;
  return {
    name: organisation.name,
    legalForm: organisation.legalForm,
    line1: address.line1,
    line2: address.line2 ?? '',
    town: address.town,
    postcode: address.postcode,
    countryCode: address.countryCode,
    website: organisation.website ?? '',
  };
}

export type OrganisationField = keyof typeof organisationIds;

/** A new organisation's starting values: a charity in our own country until staff say otherwise. */
export const emptyOrganisation = (): OrganisationValues => ({
  name: '',
  legalForm: 'registered_charity',
  line1: '',
  line2: '',
  town: '',
  postcode: '',
  countryCode: homeCountry(),
  website: '',
});

/** The body party takes for an organisation's details, leaving out what is blank and optional. */
export function organisationBody(values: OrganisationValues) {
  const { line1, line2, town, postcode, countryCode } = values;
  return {
    name: values.name,
    legalForm: values.legalForm as LegalForm,
    registeredAddress: {
      line1,
      ...(line2 === '' ? {} : { line2 }),
      town,
      postcode,
      countryCode,
    },
    ...(values.website === '' ? {} : { website: values.website }),
  };
}

/** An organisation's name, legal form, registered address and website, for changing or adding one. */
export function OrganisationFields({
  ids,
  values,
  onChange,
  errorFor,
}: {
  /** Each field's id and name, which is also the path of a problem the server answers about it. */
  ids: Readonly<Record<OrganisationField, string>>;
  values: OrganisationValues;
  onChange: (field: OrganisationField, value: string) => void;
  errorFor: (id: string) => string | undefined;
}) {
  const set = (field: OrganisationField) => ({
    name: ids[field],
    value: values[field],
    onChange: (event: { currentTarget: { value: string } }) => {
      onChange(field, event.currentTarget.value);
    },
  });
  return (
    <>
      <FormField id={ids.name} label="Name" error={errorFor(ids.name)}>
        <Input autoComplete="off" {...set('name')} />
      </FormField>
      <FormField id={ids.legalForm} label="Legal form" error={errorFor(ids.legalForm)}>
        <Select className={CLIP} {...set('legalForm')}>
          {Object.entries(legalForms).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </FormField>
      <FieldGroup legend="Registered address">
        <div className="flex flex-col gap-5">
          <FormField id={ids.line1} label="Address line 1" error={errorFor(ids.line1)}>
            <Input {...set('line1')} />
          </FormField>
          <FormField id={ids.line2} label="Address line 2" optional error={errorFor(ids.line2)}>
            <Input {...set('line2')} />
          </FormField>
          <FormField id={ids.town} label="Town or city" error={errorFor(ids.town)}>
            <Input className="max-w-xs" {...set('town')} />
          </FormField>
          <FormField id={ids.postcode} label="Postcode" error={errorFor(ids.postcode)}>
            <Input className="max-w-40" autoCapitalize="characters" {...set('postcode')} />
          </FormField>
          <FormField id={ids.countryCode} label="Country" error={errorFor(ids.countryCode)}>
            <Select className={CLIP} {...set('countryCode')}>
              {countryOptions(values.countryCode).map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      </FieldGroup>
      <FormField
        id={ids.website}
        label="Website"
        optional
        hint="Start with https://, like https://example.org."
        error={errorFor(ids.website)}
      >
        <Input type="url" autoCapitalize="none" spellCheck={false} {...set('website')} />
      </FormField>
    </>
  );
}

interface FormProps<T> {
  readonly record: T;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** An organisation's name, legal form, registered address and website. */
export function OrganisationDetailsForm({
  record,
  onSaved,
  onCancel,
}: FormProps<ConsoleOrganisation>) {
  const [values, setValues] = useState(() => organisationValues(record));
  const opened = useOpened(record);
  const form = useSubmit(Object.values(organisationIds), async () => {
    await opened((options) =>
      call(
        updateOrganisation,
        {
          params: { organisationId: record.id },
          body: organisationBody(values),
        },
        options,
      ),
    );
    onSaved();
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <OrganisationFields
        ids={organisationIds}
        values={values}
        onChange={(field, value) => {
          setValues((now) => ({ ...now, [field]: value }));
        }}
        errorFor={form.errorFor}
      />
      <Actions pending={form.pending} onCancel={onCancel} />
    </form>
  );
}

const personIds = {
  givenName: 'givenName',
  familyName: 'familyName',
  email: 'email',
  phone: 'phone',
} as const;

/** A person's name and phone number, and their email address unless they sign in with it. */
export function PersonDetailsForm({ record, onSaved, onCancel }: FormProps<ConsolePerson>) {
  const correctable = record.email === null || record.hasAccount === false;
  const [values, setValues] = useState({
    givenName: record.givenName ?? '',
    familyName: record.familyName ?? '',
    email: record.email ?? '',
    phone: record.phone ?? '',
  });
  const opened = useOpened(record);
  const form = useSubmit(Object.values(personIds), async () => {
    await opened((options) =>
      call(
        updatePerson,
        {
          params: { personId: record.id },
          body: {
            givenName: values.givenName,
            familyName: values.familyName,
            // An address is corrected here, never taken away.
            ...(correctable && (values.email.trim() !== '' || record.email !== null)
              ? { email: values.email }
              : {}),
            ...(values.phone === '' ? {} : { phone: values.phone }),
          },
        },
        options,
      ),
    );
    onSaved();
  });

  const set = (field: keyof typeof personIds) => ({
    name: personIds[field],
    value: values[field],
    onChange: (event: { currentTarget: { value: string } }) => {
      const { value } = event.currentTarget;
      setValues((now) => ({ ...now, [field]: value }));
    },
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-5">
      <ErrorSummary
        key={form.attempt}
        errors={form.errors.map((error) => ({ ...error, message: forStaff(error.message) }))}
      />
      <FormField
        id={personIds.givenName}
        label="First name"
        error={forStaff(form.errorFor('givenName'))}
      >
        <Input autoComplete="off" {...set('givenName')} />
      </FormField>
      <FormField
        id={personIds.familyName}
        label="Last name"
        error={forStaff(form.errorFor('familyName'))}
      >
        <Input autoComplete="off" {...set('familyName')} />
      </FormField>
      {correctable && (
        <FormField
          id={personIds.email}
          label="Email address"
          optional={record.email === null}
          hint="They have no account here, so check it with them. Once they have one, only they can change it."
          error={form.errorFor('email')}
        >
          <Input
            type="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            {...set('email')}
          />
        </FormField>
      )}
      <FormField id={personIds.phone} label="Phone number" optional error={form.errorFor('phone')}>
        <Input type="tel" autoComplete="off" className="max-w-xs" {...set('phone')} />
      </FormField>
      <Actions pending={form.pending} onCancel={onCancel} />
    </form>
  );
}

const identifierIds = { scheme: 'scheme', identifier: 'identifier' } as const;

/** The select's value for a register outside the UK, whose code is typed. */
const OTHER = 'other';

/** One more identifier for an organisation, unverified until someone checks it. */
export function AddIdentifierForm({
  organisationId,
  taken,
  onSaved,
  onCancel,
}: {
  organisationId: string;
  /** The registers the organisation already has a number on, which take no second one. */
  taken: readonly IdentifierScheme[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const free = identifierSchemeIds.filter((scheme) => !taken.includes(scheme));
  const [scheme, setScheme] = useState<string>(free[0] ?? OTHER);
  const [code, setCode] = useState('');
  const [identifier, setIdentifier] = useState('');
  const other = scheme === OTHER;
  const key = useRef(crypto.randomUUID());
  const form = useSubmit(Object.values(identifierIds), async () => {
    await call(
      addIdentifier,
      {
        params: { organisationId },
        body: { scheme: other ? code : scheme, identifier },
      },
      { idempotencyKey: key.current },
    );
    key.current = crypto.randomUUID();
    onSaved();
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id={other ? 'scheme-type' : identifierIds.scheme}
        label="Register"
        error={other ? undefined : form.errorFor('scheme')}
      >
        <Select
          className={CLIP}
          name="scheme-type"
          value={scheme}
          onChange={(event) => {
            setScheme(event.currentTarget.value);
          }}
        >
          {free.map((id) => (
            <option key={id} value={id}>
              {identifierSchemes[id].label}
            </option>
          ))}
          <option value={OTHER}>A register outside the UK</option>
        </Select>
      </FormField>
      {other && (
        <FormField
          id={identifierIds.scheme}
          label="Register code"
          hint="The register's code on org-id.guide, such as US-EIN for a US tax number."
          error={form.errorFor('scheme')}
        >
          <Input
            name="scheme"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="max-w-xs"
            value={code}
            onChange={(event) => {
              setCode(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
      <FormField
        id={identifierIds.identifier}
        label="Number"
        hint="As the register shows it. It stays unverified until someone checks it."
        error={form.errorFor('identifier')}
      >
        <Input
          name="identifier"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="max-w-xs"
          value={identifier}
          onChange={(event) => {
            setIdentifier(event.currentTarget.value);
          }}
        />
      </FormField>
      <Actions pending={form.pending} onCancel={onCancel} label="Add identifier" />
    </form>
  );
}

export function Actions({
  pending,
  onCancel,
  label = 'Save changes',
}: {
  pending: boolean;
  onCancel: () => void;
  label?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
        {pending ? 'Saving…' : label}
      </Button>
      <Button onClick={onCancel}>Cancel</Button>
    </div>
  );
}
