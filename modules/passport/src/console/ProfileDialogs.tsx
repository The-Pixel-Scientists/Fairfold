// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The short forms the profile's page opens over itself: a person, a year's
// figures, a bank account and a detail of the organisation's own. Each adds
// one or, given one, changes it.

import { call } from '@pixel-scientists/domain/api';
import {
  isCurrency,
  minorDigitsOf,
  plainAmount,
  plainNumber,
} from '@pixel-scientists/domain/platform';
import {
  Checkbox,
  CurrencyInput,
  DateInput,
  FormField,
  Input,
  RadioGroup,
  Select,
  Textarea,
  useSubmit,
} from '@pixel-scientists/ui';
import { PersonField, useOpened } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useId, useState } from 'react';

import {
  accountsChecks,
  addBankEvidence,
  addExtraDetail,
  addProfilePerson,
  addProfileYear,
  suggestedProfileRoles,
  updateBankEvidence,
  updateExtraDetail,
  updateProfilePerson,
  updateProfileYear,
} from '../contracts/index.ts';
import type {
  AccountsCheck,
  BankEvidence,
  DocumentSummary,
  ExtraDetail,
  ProfilePerson,
  ProfileYear,
} from '../contracts/index.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { accountsWords } from './words.ts';

interface DialogProps {
  onClose: () => void;
  /** Told what to announce. */
  onSaved: (words: string) => void;
}

/** A box's id for a request's field: `body.newPerson.email` is `email`. */
const newPersonField = (field: string) =>
  /^body\.newPerson\.(\w+)$/.exec(field)?.[1] ?? topField(field);

export function PersonDialog({
  person,
  onClose,
  onSaved,
}: DialogProps & { person?: ProfilePerson }) {
  const rolesId = useId();
  const [who, setWho] = useState<'known' | 'new'>('known');
  const [found, setFound] = useState<FoundPerson | null>(null);
  const [fresh, setFresh] = useState({ givenName: '', familyName: '', email: '' });
  const [seat, setSeat] = useState({
    role: person?.role ?? '',
    isTrustee: person?.isTrustee ?? false,
    isMainContact: person?.isMainContact ?? false,
    isSignatory: person?.isSignatory ?? false,
    startedOn: person?.startedOn ?? null,
    endedOn: person?.endedOn ?? null,
  });
  const opened = useOpened(person);
  const form = useSubmit(
    ['who', 'personId', 'givenName', 'familyName', 'email', 'role', 'startedOn', 'endedOn'],
    naming(newPersonField, async () => {
      if (person !== undefined) {
        await opened((options) =>
          call(updateProfilePerson, { params: { entryId: person.id }, body: seat }, options),
        );
        onSaved('Person saved.');
        return;
      }
      await call(addProfilePerson, {
        body: {
          personId: who === 'known' ? (found?.id ?? null) : null,
          newPerson: who === 'new' ? fresh : null,
          ...seat,
        },
      });
      onSaved('Person added.');
    }),
  );
  const box = (field: keyof typeof fresh, label: string, autoComplete: string) => (
    <FormField id={field} label={label} error={form.errorFor(field)}>
      <Input
        value={fresh[field]}
        autoComplete={autoComplete}
        onChange={(event) => {
          setFresh({ ...fresh, [field]: event.currentTarget.value });
        }}
      />
    </FormField>
  );
  return (
    <FormDialog
      title={person === undefined ? 'Add a person' : `Edit ${person.name ?? 'this person'}`}
      submit="Save person"
      form={form}
      onClose={onClose}
    >
      {person === undefined && (
        <>
          <RadioGroup
            legend="Are they on record here already?"
            name="who"
            id="who"
            value={who}
            onValueChange={(value) => {
              setWho(value === 'new' ? 'new' : 'known');
            }}
            options={[
              { value: 'known', label: 'Yes, find them' },
              { value: 'new', label: 'No, add them' },
            ]}
          />
          {who === 'known' ? (
            <PersonField person={found} onChange={setFound} error={form.errorFor('personId')} />
          ) : (
            <>
              {box('givenName', 'First name', 'off')}
              {box('familyName', 'Last name', 'off')}
              {box('email', 'Email', 'off')}
            </>
          )}
        </>
      )}
      <FormField
        id="role"
        label="Role"
        hint="In your own words, such as Treasurer."
        error={form.errorFor('role')}
      >
        <Input
          value={seat.role}
          list={rolesId}
          autoComplete="off"
          onChange={(event) => {
            setSeat({ ...seat, role: event.currentTarget.value });
          }}
        />
      </FormField>
      <datalist id={rolesId}>
        {suggestedProfileRoles.map((role) => (
          <option key={role} value={role} />
        ))}
      </datalist>
      <div className="flex flex-col gap-2">
        <Checkbox
          label="They are a trustee, or whatever you call one"
          checked={seat.isTrustee}
          onCheckedChange={(isTrustee) => {
            setSeat({ ...seat, isTrustee });
          }}
        />
        <Checkbox
          label="They are the main contact for funders"
          checked={seat.isMainContact}
          onCheckedChange={(isMainContact) => {
            setSeat({ ...seat, isMainContact });
          }}
        />
        <Checkbox
          label="They can sign agreements for the organisation"
          checked={seat.isSignatory}
          onCheckedChange={(isSignatory) => {
            setSeat({ ...seat, isSignatory });
          }}
        />
      </div>
      <DateInput
        legend="When they started (optional)"
        id="startedOn"
        error={form.errorFor('startedOn')}
        value={seat.startedOn}
        onChange={(startedOn) => {
          setSeat({ ...seat, startedOn });
        }}
      />
      {person !== undefined && (
        <DateInput
          legend="When they left (optional)"
          id="endedOn"
          hint="Leave this empty while they are still with you."
          error={form.errorFor('endedOn')}
          value={seat.endedOn}
          onChange={(endedOn) => {
            setSeat({ ...seat, endedOn });
          }}
        />
      )}
    </FormDialog>
  );
}

/** Which of the profile's documents backs something up. */
function DocumentChoice({
  label,
  hint,
  documents,
  value,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  documents: readonly DocumentSummary[];
  value: string | null;
  onChange: (documentId: string | null) => void;
  error: string | undefined;
}) {
  return (
    <FormField id="documentId" label={label} hint={hint} optional error={error}>
      <Select
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.currentTarget.value === '' ? null : event.currentTarget.value);
        }}
      >
        <option value="">No document</option>
        {documents
          .filter(({ id, archived }) => !archived || id === value)
          .map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
      </Select>
    </FormField>
  );
}

const wholeOrNull = (text: string) => {
  if (text.trim() === '') return null;
  const plain = plainNumber(text.trim());
  // Anything that is not a whole number goes as one that the API refuses beside its box.
  return plain !== null && /^\d+$/.test(plain) ? Number(plain) : -1;
};
/** What an amount box holds: an amount, nothing, or whatever was typed that is not one. */
type Typed = { readonly amountMinor: number } | string | null;

const typedAmount = (value: unknown): Typed =>
  typeof value === 'string'
    ? value
    : typeof value === 'object' && value !== null && 'amountMinor' in value
      ? { amountMinor: value.amountMinor as number }
      : null;

/** An amount of nothing or more. Anything else goes as one the API refuses beside its box. */
const amount = (typed: Typed): number =>
  typed !== null && typeof typed === 'object' ? typed.amountMinor : -1;

/** Reserves can be below nothing, which an amount box passes on as it was typed. */
function reservesOf(typed: Typed, currency: string): number | null {
  if (typed === null) return null;
  if (typeof typed === 'object') return typed.amountMinor;
  const plain = plainAmount(typed.trim());
  if (plain === null || !/^-\d+(?:\.\d{1,2})?$/.test(plain)) return Number.NaN;
  return Math.round(Number(plain) * 10 ** (isCurrency(currency) ? minorDigitsOf(currency) : 2));
}

function AmountBox({
  value,
  onChange,
  currency,
}: {
  value: Typed;
  onChange: (typed: Typed) => void;
  currency: string;
}) {
  return (
    <CurrencyInput
      value={typeof value === 'object' && value !== null ? { ...value, currency } : value}
      onChange={(answer) => {
        onChange(typedAmount(answer));
      }}
      currency={currency}
    />
  );
}

export function YearDialog({
  year,
  currency,
  documents,
  onClose,
  onSaved,
}: DialogProps & {
  year?: ProfileYear;
  currency: string;
  documents: readonly DocumentSummary[];
}) {
  const [endedOn, setEndedOn] = useState<string | null>(year?.endedOn ?? null);
  const shownIn = year?.currency ?? currency;
  const held = (amountMinor: number | null = null): Typed =>
    amountMinor === null ? null : { amountMinor };
  const [income, setIncome] = useState(held(year?.incomeMinor));
  const [spending, setSpending] = useState(held(year?.spendingMinor));
  const [reserves, setReserves] = useState(held(year?.reservesMinor));
  const [employees, setEmployees] = useState(String(year?.employees ?? ''));
  const [volunteers, setVolunteers] = useState(String(year?.volunteers ?? ''));
  const [checked, setChecked] = useState<AccountsCheck>(year?.accountsChecked ?? 'not_checked');
  const [documentId, setDocumentId] = useState(year?.documentId ?? null);
  const opened = useOpened(year);
  const form = useSubmit(
    [
      'endedOn',
      'incomeMinor',
      'spendingMinor',
      'reservesMinor',
      'employees',
      'volunteers',
      'accountsChecked',
      'documentId',
    ],
    naming(topField, async () => {
      const body = {
        endedOn: endedOn ?? '',
        incomeMinor: amount(income),
        spendingMinor: amount(spending),
        reservesMinor: reservesOf(reserves, shownIn),
        employees: wholeOrNull(employees),
        volunteers: wholeOrNull(volunteers),
        accountsChecked: checked,
        documentId,
      };
      await (year === undefined
        ? call(addProfileYear, { body })
        : opened((options) =>
            call(updateProfileYear, { params: { yearId: year.id }, body }, options),
          ));
      onSaved(year === undefined ? 'Year added.' : 'Year saved.');
    }),
  );
  return (
    <FormDialog
      title={year === undefined ? 'Add a financial year' : 'Edit a financial year'}
      description="Take these from your accounts for the year."
      submit="Save year"
      form={form}
      onClose={onClose}
    >
      <DateInput
        legend="Last day of the year"
        id="endedOn"
        error={form.errorFor('endedOn')}
        value={endedOn}
        onChange={setEndedOn}
      />
      <FormField id="incomeMinor" label="Total income" error={form.errorFor('incomeMinor')}>
        <AmountBox value={income} onChange={setIncome} currency={shownIn} />
      </FormField>
      <FormField id="spendingMinor" label="Total spending" error={form.errorFor('spendingMinor')}>
        <AmountBox value={spending} onChange={setSpending} currency={shownIn} />
      </FormField>
      <FormField
        id="reservesMinor"
        label="Free reserves at the end of the year"
        hint="What you hold that no funder has tied to a purpose. It can be below 0."
        optional
        error={form.errorFor('reservesMinor')}
      >
        <AmountBox value={reserves} onChange={setReserves} currency={shownIn} />
      </FormField>
      <FormField id="employees" label="Employees" optional error={form.errorFor('employees')}>
        <Input
          className="max-w-48"
          inputMode="numeric"
          autoComplete="off"
          value={employees}
          onChange={(event) => {
            setEmployees(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="volunteers" label="Volunteers" optional error={form.errorFor('volunteers')}>
        <Input
          className="max-w-48"
          inputMode="numeric"
          autoComplete="off"
          value={volunteers}
          onChange={(event) => {
            setVolunteers(event.currentTarget.value);
          }}
        />
      </FormField>
      <RadioGroup
        legend="Who checked the accounts?"
        name="accountsChecked"
        id="accountsChecked"
        value={checked}
        onValueChange={(value) => {
          setChecked(accountsChecks.find((check) => check === value) ?? 'not_checked');
        }}
        options={accountsChecks.map((value) => ({ value, label: accountsWords[value] }))}
        error={form.errorFor('accountsChecked')}
      />
      <DocumentChoice
        label="The accounts themselves"
        hint="One of your documents."
        documents={documents}
        value={documentId}
        onChange={setDocumentId}
        error={form.errorFor('documentId')}
      />
    </FormDialog>
  );
}

export function BankDialog({
  account,
  documents,
  onClose,
  onSaved,
}: DialogProps & { account?: BankEvidence; documents: readonly DocumentSummary[] }) {
  const [draft, setDraft] = useState({
    accountName: account?.accountName ?? '',
    bankName: account?.bankName ?? '',
    lastFour: account?.lastFour ?? '',
    documentId: account?.documentId ?? null,
  });
  const opened = useOpened(account);
  const form = useSubmit(
    ['accountName', 'bankName', 'lastFour', 'documentId'],
    naming(topField, async () => {
      await (account === undefined
        ? call(addBankEvidence, { body: draft })
        : opened((options) =>
            call(updateBankEvidence, { params: { accountId: account.id }, body: draft }, options),
          ));
      onSaved(account === undefined ? 'Account added.' : 'Account saved.');
    }),
  );
  return (
    <FormDialog
      title={account === undefined ? 'Add a bank account' : 'Edit a bank account'}
      description="Never put the sort code or the whole account number here."
      submit="Save account"
      form={form}
      onClose={onClose}
    >
      <FormField id="bankName" label="Name of the bank" error={form.errorFor('bankName')}>
        <Input
          value={draft.bankName}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, bankName: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField id="accountName" label="Name on the account" error={form.errorFor('accountName')}>
        <Input
          value={draft.accountName}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, accountName: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="lastFour"
        label="Last 4 digits of the account number"
        error={form.errorFor('lastFour')}
      >
        <Input
          className="max-w-24"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          value={draft.lastFour}
          onChange={(event) => {
            setDraft({ ...draft, lastFour: event.currentTarget.value });
          }}
        />
      </FormField>
      <DocumentChoice
        label="Evidence"
        hint="Such as a bank statement, from your documents."
        documents={documents}
        value={draft.documentId}
        onChange={(documentId) => {
          setDraft({ ...draft, documentId });
        }}
        error={form.errorFor('documentId')}
      />
    </FormDialog>
  );
}

export function ExtraDialog({ detail, onClose, onSaved }: DialogProps & { detail?: ExtraDetail }) {
  const [draft, setDraft] = useState({ label: detail?.label ?? '', answer: detail?.answer ?? '' });
  const opened = useOpened(detail);
  const form = useSubmit(
    ['label', 'answer'],
    naming(topField, async () => {
      await (detail === undefined
        ? call(addExtraDetail, { body: draft })
        : opened((options) =>
            call(updateExtraDetail, { params: { detailId: detail.id }, body: draft }, options),
          ));
      onSaved(detail === undefined ? 'Detail added.' : 'Detail saved.');
    }),
  );
  return (
    <FormDialog
      title={detail === undefined ? 'Add a detail' : 'Edit a detail'}
      submit="Save detail"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="label"
        label="What it is"
        hint="Such as Social media, or How we involve the people we help."
        error={form.errorFor('label')}
      >
        <Input
          value={draft.label}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, label: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField id="answer" label="Answer" optional error={form.errorFor('answer')}>
        <Textarea
          rows={6}
          value={draft.answer}
          onChange={(event) => {
            setDraft({ ...draft, answer: event.currentTarget.value });
          }}
        />
      </FormField>
    </FormDialog>
  );
}
