// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { countryChoices } from '@pixel-scientists/domain/platform';
import {
  Button,
  DateInput,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  Select,
  Textarea,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { updateProfile } from '../contracts/index.ts';
import type { ProfileDetails, ProfileInput } from '../contracts/index.ts';
import { loadProfile } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { PASSPORT_PATH, PROFILE_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';

type Text = Exclude<keyof ProfileInput, 'foundedOn' | 'country'>;

interface Box {
  readonly field: Text;
  readonly label: string;
  readonly hint?: string;
  readonly rows?: number;
  readonly optional?: boolean;
  readonly autoComplete?: string;
  readonly short?: boolean;
}

const about: readonly Box[] = [
  { field: 'name', label: 'Name', autoComplete: 'organization' },
  {
    field: 'otherName',
    label: 'Also known as',
    hint: 'Any name you work under.',
    optional: true,
  },
  {
    field: 'legalForm',
    label: 'Kind of organisation',
    hint: 'Such as Charitable incorporated organisation, or Community group.',
    optional: true,
  },
  { field: 'charityNumber', label: 'Charity number', optional: true, short: true },
  { field: 'companyNumber', label: 'Company number', optional: true, short: true },
];

const work: readonly Box[] = [
  {
    field: 'purpose',
    label: 'What you are for',
    hint: 'Your aims, in a few sentences.',
    rows: 4,
    optional: true,
  },
  { field: 'activities', label: 'What you do', rows: 6, optional: true },
  { field: 'beneficiaries', label: 'Who you help', rows: 4, optional: true },
  {
    field: 'worksIn',
    label: 'Where you work',
    hint: 'Such as Bradford and Keighley.',
    optional: true,
  },
];

const reach: readonly Box[] = [
  { field: 'email', label: 'Email', autoComplete: 'email', optional: true },
  { field: 'phone', label: 'Phone', autoComplete: 'tel', optional: true, short: true },
  { field: 'website', label: 'Website', hint: 'Starting with https://', optional: true },
  { field: 'addressLine1', label: 'Address line 1', autoComplete: 'address-line1', optional: true },
  { field: 'addressLine2', label: 'Address line 2', autoComplete: 'address-line2', optional: true },
  { field: 'town', label: 'Town or city', autoComplete: 'address-level2', optional: true },
  {
    field: 'postcode',
    label: 'Postcode',
    autoComplete: 'postal-code',
    optional: true,
    short: true,
  },
];

const FIELDS = [
  ...about.map(({ field }) => field),
  'foundedOn',
  ...work.map(({ field }) => field),
  ...reach.map(({ field }) => field),
  'country',
];

const drafted = (details: ProfileDetails): ProfileInput => ({
  name: details.name,
  otherName: details.otherName ?? '',
  legalForm: details.legalForm ?? '',
  charityNumber: details.charityNumber ?? '',
  companyNumber: details.companyNumber ?? '',
  foundedOn: details.foundedOn,
  purpose: details.purpose ?? '',
  activities: details.activities ?? '',
  beneficiaries: details.beneficiaries ?? '',
  worksIn: details.worksIn ?? '',
  email: details.email ?? '',
  phone: details.phone ?? '',
  website: details.website ?? '',
  addressLine1: details.addressLine1 ?? '',
  addressLine2: details.addressLine2 ?? '',
  town: details.town ?? '',
  postcode: details.postcode ?? '',
  country: details.country,
});

function EditForm({ details }: { details: ProfileDetails }) {
  const navigate = useNavigate();
  const [initial] = useState(() => drafted(details));
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(false);
  useLeaveGuard(!saved && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (saved) navigate(PROFILE_PATH);
  }, [saved, navigate]);

  const opened = useOpened(details);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      await opened((options) => call(updateProfile, { body: draft }, options));
      setSaved(true);
    }),
  );
  const boxes = (list: readonly Box[]) =>
    list.map(({ field, label, hint, rows, optional, autoComplete, short }) => (
      <FormField
        key={field}
        id={field}
        label={label}
        {...(hint === undefined ? {} : { hint })}
        {...(optional === undefined ? {} : { optional })}
        error={form.errorFor(field)}
      >
        {rows === undefined ? (
          <Input
            {...(short && { className: 'max-w-60' })}
            value={draft[field]}
            autoComplete={autoComplete ?? 'off'}
            onChange={(event) => {
              setDraft({ ...draft, [field]: event.currentTarget.value });
            }}
          />
        ) : (
          <Textarea
            rows={rows}
            value={draft[field]}
            onChange={(event) => {
              setDraft({ ...draft, [field]: event.currentTarget.value });
            }}
          />
        )}
      </FormField>
    ));

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="About your organisation">
        {boxes(about)}
        <DateInput
          legend="When it was founded (optional)"
          id="foundedOn"
          error={form.errorFor('foundedOn')}
          value={draft.foundedOn}
          onChange={(foundedOn) => {
            setDraft({ ...draft, foundedOn });
          }}
        />
      </Panel>
      <Panel title="Your work">{boxes(work)}</Panel>
      <Panel title="How to reach you">
        {boxes(reach)}
        <FormField id="country" label="Country" error={form.errorFor('country')}>
          <Select
            value={draft.country}
            onChange={(event) => {
              setDraft({ ...draft, country: event.currentTarget.value });
            }}
          >
            {countryChoices(draft.country).map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
        </FormField>
      </Panel>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save details
        </Button>
        <LinkButton to={PROFILE_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Page() {
  const { state, retry } = useLoad(loadProfile);
  return (
    <>
      <PageHeader
        title="Edit details"
        description="What you change here is used from now on. Anything already shared stays as the funder was given it."
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Our profile', to: PROFILE_PATH },
          { label: 'Edit details' },
        ]}
      />
      <WhenLoaded state={state} label="Loading your details" retry={retry}>
        {({ details }) =>
          details === null ? (
            <EmptyState
              title="There is no profile yet"
              action={<LinkButton to={PASSPORT_PATH}>Go to the overview</LinkButton>}
            >
              <p>Start it from the overview.</p>
            </EmptyState>
          ) : (
            <EditForm details={details} />
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function EditProfilePage() {
  return (
    <Gate permission="passport.profile.manage" title="Edit details">
      <Page />
    </Gate>
  );
}
