// SPDX-License-Identifier: AGPL-3.0-or-later

import { homeCountry } from '@pixel-scientists/domain/platform';
import {
  askForOrganisationChange,
  changeRequestStates,
  createOrganisation,
  getMyOrganisation,
  getMyOrganisationChange,
  organisationChangeFields,
  withdrawOrganisationChange,
  countryChoices,
  identifierSchemeIds,
  identifierSchemes,
  isKnownScheme,
  MAX_IDENTIFIERS,
  legalForms,
  updateMyOrganisation,
} from '@pixel-scientists/party/contracts';
import type {
  IdentifierScheme,
  LegalForm,
  OrganisationInput,
  PortalChangeStatus,
  PortalOrganisation,
} from '@pixel-scientists/party/contracts';
import {
  Button,
  ErrorSummary,
  FieldGroup,
  FormField,
  Input,
  Select,
  useNavigate,
  useParams,
  useSearch,
  useSubmit,
} from '@pixel-scientists/ui';
import type { SearchSchema, UseSubmit } from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { SubmitButton } from '../auth/fields.tsx';
import { Screen } from '../auth/Screen.tsx';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import { ORGANISATIONS_PATH, startApplicationPath } from '../paths.ts';
import { useDraft, useOpenedDraft } from './drafts.ts';
import { KeptNote, ReadPage, RestoredNotice, homeCrumb } from './parts.tsx';
import { savedPath } from './Saved.tsx';
import { useRead } from './useRead.ts';

interface Row {
  scheme: IdentifierScheme;
  identifier: string;
}

interface Values {
  name: string;
  /** Empty until chosen. */
  legalForm: string;
  identifiers: Row[];
  line1: string;
  line2: string;
  town: string;
  postcode: string;
  countryCode: string;
  website: string;
}

const blank = (): Values => ({
  name: '',
  legalForm: '',
  identifiers: [],
  line1: '',
  line2: '',
  town: '',
  postcode: '',
  countryCode: homeCountry(),
  website: '',
});

function valuesOf(organisation: PortalOrganisation): Values {
  const { registeredAddress: address } = organisation;
  return {
    name: organisation.name,
    legalForm: organisation.legalForm,
    identifiers: organisation.identifiers,
    line1: address.line1,
    line2: address.line2 ?? '',
    town: address.town,
    postcode: address.postcode,
    countryCode: address.countryCode,
    website: organisation.website ?? '',
  };
}

/** The contract's input. An empty `legalForm` is refused by the contract, in its own words. */
function inputOf(values: Values): OrganisationInput {
  const { line1, line2, town, postcode, countryCode } = values;
  return {
    name: values.name,
    legalForm: values.legalForm as LegalForm,
    identifiers: values.identifiers,
    registeredAddress: { line1, line2, town, postcode, countryCode },
    website: values.website,
  };
}

const countryOptions = countryChoices;

/** The id and name of each text field: where its problem lies in the contract's input. */
const id = {
  name: 'name',
  legalForm: 'legalForm',
  line1: 'registeredAddress.line1',
  line2: 'registeredAddress.line2',
  town: 'registeredAddress.town',
  postcode: 'registeredAddress.postcode',
  countryCode: 'registeredAddress.countryCode',
  website: 'website',
} as const;

/** WebKit lets the chosen option's text run past a narrow select and widen the page; paint containment stops that. */
const CLIP = 'contain-paint';

const ADD_NUMBER_ID = 'add-number';
const schemeId = (index: number) => `identifiers.${String(index)}.scheme`;
const numberId = (index: number) => `identifiers.${String(index)}.identifier`;

/** Every field the form can show, in page order, so a problem with the whole form links to the first. */
function fieldsFor(rows: readonly Row[]): string[] {
  return [
    id.name,
    id.legalForm,
    ...rows.flatMap((_, index) => [schemeId(index), numberId(index)]),
    id.line1,
    id.line2,
    id.town,
    id.postcode,
    id.countryCode,
    id.website,
  ];
}

interface RowsProps {
  rows: readonly Row[];
  /** The types of the numbers the funder has already, which only the funder can take away. */
  held: readonly string[];
  form: UseSubmit;
  onChange: (rows: Row[]) => void;
  /** Called with the id to focus once the page has drawn the change. */
  focusAfter: (id: string) => void;
}

/** The select's value for a register outside the UK, whose code is typed. */
const OTHER = 'other';

/** The registration numbers: one type and number each, at most one of each type. */
function RegistrationNumbers({ rows, held, form, onChange, focusAfter }: RowsProps) {
  const used = new Set<string>(rows.map((row) => row.scheme));
  const unused = identifierSchemeIds.find((scheme) => !used.has(scheme));
  const setRow = (index: number, row: Row) => {
    onChange(rows.map((old, at) => (at === index ? row : old)));
  };

  return (
    <FieldGroup
      legend="Registration numbers"
      hint="Add your charity or company number if you have one. If you do not, leave this empty."
    >
      <div className="flex flex-col gap-6">
        {rows.map((row, index) => {
          const other = !isKnownScheme(row.scheme);
          const kept = held.includes(row.scheme);
          return (
            <FieldGroup key={index} legend={`Number ${String(index + 1)}`}>
              <div className="flex flex-col gap-5">
                {kept && (
                  <p id={schemeId(index)} className="text-body text-ink">
                    {isKnownScheme(row.scheme)
                      ? identifierSchemes[row.scheme].label
                      : `Register code ${row.scheme}`}
                  </p>
                )}
                {!kept && (
                  <FormField
                    id={other ? `${schemeId(index)}-type` : schemeId(index)}
                    label="Type of number"
                    error={other ? undefined : form.errorFor(schemeId(index))}
                  >
                    <Select
                      className={CLIP}
                      name={`${schemeId(index)}-type`}
                      value={other ? OTHER : row.scheme}
                      onChange={(event) => {
                        const chosen = event.currentTarget.value;
                        setRow(index, {
                          ...row,
                          scheme: (chosen === OTHER ? '' : chosen) as IdentifierScheme,
                        });
                      }}
                    >
                      {identifierSchemeIds
                        .filter((scheme) => scheme === row.scheme || !used.has(scheme))
                        .map((scheme) => (
                          <option key={scheme} value={scheme}>
                            {identifierSchemes[scheme].label}
                          </option>
                        ))}
                      <option value={OTHER}>A register outside the UK</option>
                    </Select>
                  </FormField>
                )}
                {!kept && other && (
                  <FormField
                    id={schemeId(index)}
                    label="Register code"
                    hint="The register's code on org-id.guide, such as US-EIN for a US tax number."
                    error={form.errorFor(schemeId(index))}
                  >
                    <Input
                      name={schemeId(index)}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      className="max-w-xs"
                      value={row.scheme}
                      onChange={(event) => {
                        setRow(index, {
                          ...row,
                          scheme: event.currentTarget.value as IdentifierScheme,
                        });
                      }}
                    />
                  </FormField>
                )}
                <FormField
                  id={numberId(index)}
                  label="Number"
                  error={form.errorFor(numberId(index))}
                >
                  <Input
                    name={numberId(index)}
                    autoComplete="off"
                    spellCheck={false}
                    value={row.identifier}
                    onChange={(event) => {
                      setRow(index, { ...row, identifier: event.currentTarget.value });
                    }}
                  />
                </FormField>
                {kept ? (
                  <p className="text-sm text-muted">
                    You can change this number here. To take it away, ask the funder.
                  </p>
                ) : (
                  <div>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        focusAfter(ADD_NUMBER_ID);
                        onChange(rows.filter((_, at) => at !== index));
                      }}
                    >
                      Remove <span className="sr-only">number {index + 1}</span>
                    </Button>
                  </div>
                )}
              </div>
            </FieldGroup>
          );
        })}
        {rows.length < MAX_IDENTIFIERS && (
          <div>
            <Button
              id={ADD_NUMBER_ID}
              onClick={() => {
                focusAfter(
                  unused === undefined ? `${schemeId(rows.length)}-type` : schemeId(rows.length),
                );
                onChange([...rows, { scheme: unused ?? ('' as IdentifierScheme), identifier: '' }]);
              }}
            >
              {rows.length === 0 ? 'Add a charity or company number' : 'Add another number'}
            </Button>
          </div>
        )}
      </div>
    </FieldGroup>
  );
}

// `?for=<round id>`: the applicant came from a round's "Who is applying?"
// page. Only an id is taken, and only into that page's path, so the address
// cannot send anyone elsewhere.
const ROUND_ID = /^[A-Za-z0-9-]{1,64}$/;
const forRoundSchema: SearchSchema<string | null> = {
  safeParse(input) {
    const { for: round } = input as Record<string, string | string[] | undefined>;
    return {
      success: true,
      data: typeof round === 'string' && ROUND_ID.test(round) ? round : null,
    };
  },
};

function useForRound(): string | null {
  const result = useSearch(forRoundSchema);
  return result.success ? result.data : null;
}

function OrganisationForm({
  organisationId,
  saved,
  updatedAt,
  asking = false,
}: {
  /** Set to change an organisation; left out to add one. */
  organisationId?: string;
  saved: Values;
  /** When the organisation last changed; left out to add one. */
  updatedAt?: string;
  /** The organisation has applied, so a change is asked for, not made. */
  asking?: boolean;
}) {
  const navigate = useNavigate();
  const adding = organisationId === undefined;
  const forRound = useForRound();
  const draft = useDraft(
    adding ? 'organisation' : `organisation:${organisationId}`,
    saved,
    updatedAt,
  );
  const opened = useOpenedDraft(draft);
  const { values } = draft;

  const form = useSubmit(fieldsFor(asking ? [] : values.identifiers), async () => {
    const body = inputOf(values);
    const details = {
      name: body.name,
      legalForm: body.legalForm,
      registeredAddress: body.registeredAddress,
      website: body.website,
    };
    if (adding) await callApi(createOrganisation, { body });
    else if (asking) {
      await callApi(askForOrganisationChange, { params: { organisationId }, body: details });
    } else {
      await opened((options) =>
        callApi(updateMyOrganisation, { params: { organisationId }, body }, options),
      );
    }
    draft.discard();
    navigate(
      savedPath(
        adding && forRound !== null ? startApplicationPath(forRound) : ORGANISATIONS_PATH,
        adding
          ? 'organisation-added'
          : asking
            ? 'organisation-change-asked'
            : 'organisation-changed',
      ),
    );
  });

  // The row that was just added or removed takes focus once it has been drawn.
  const focusId = useRef<string | null>(null);
  useEffect(() => {
    if (focusId.current === null) return;
    document.getElementById(focusId.current)?.focus();
    focusId.current = null;
  });

  const set = (field: keyof typeof id) => ({
    name: id[field],
    value: values[field],
    onChange: (event: { currentTarget: { value: string } }) => {
      draft.change({ ...values, [field]: event.currentTarget.value });
    },
  });

  return (
    <>
      {draft.restored && <RestoredNotice />}
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-8">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField id={id.name} label="Organisation name" error={form.errorFor(id.name)}>
          <Input autoComplete="organization" {...set('name')} />
        </FormField>
        <FormField
          id={id.legalForm}
          label="Type of organisation"
          hint="Choose the closest match."
          error={form.errorFor(id.legalForm)}
        >
          <Select className={CLIP} {...set('legalForm')}>
            <option value="">Choose one</option>
            {Object.entries(legalForms).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        {asking ? (
          <p className="max-w-prose text-body">
            To change a charity or company number, send the funder a message from one of your
            applications.
          </p>
        ) : (
          <RegistrationNumbers
            rows={values.identifiers}
            held={adding ? [] : saved.identifiers.map(({ scheme }) => scheme)}
            form={form}
            onChange={(identifiers) => {
              draft.change({ ...values, identifiers });
            }}
            focusAfter={(id) => {
              focusId.current = id;
            }}
          />
        )}
        <FieldGroup
          legend="Registered address"
          hint="The address your organisation is registered at. If it is not registered, use its main address."
        >
          <div className="flex flex-col gap-5">
            <FormField id={id.line1} label="Address line 1" error={form.errorFor(id.line1)}>
              <Input {...set('line1')} />
            </FormField>
            <FormField
              id={id.line2}
              label="Address line 2"
              optional
              error={form.errorFor(id.line2)}
            >
              <Input {...set('line2')} />
            </FormField>
            <FormField id={id.town} label="Town or city" error={form.errorFor(id.town)}>
              <Input className="max-w-xs" {...set('town')} />
            </FormField>
            <FormField id={id.postcode} label="Postcode" error={form.errorFor(id.postcode)}>
              <Input className="max-w-40" autoCapitalize="characters" {...set('postcode')} />
            </FormField>
            <FormField id={id.countryCode} label="Country" error={form.errorFor(id.countryCode)}>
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
          id={id.website}
          label="Website"
          optional
          hint="Start with https://, like https://example.org."
          error={form.errorFor(id.website)}
        >
          <Input
            type="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            {...set('website')}
          />
        </FormField>
        <SubmitButton
          pending={form.pending}
          label={adding ? 'Add organisation' : asking ? 'Ask for this change' : 'Save changes'}
          pendingLabel="Saving…"
        />
        <KeptNote />
      </form>
    </>
  );
}

const crumbs = (title: string) => [
  homeCrumb,
  { label: 'Your organisations', to: ORGANISATIONS_PATH },
  { label: title },
];

function AddOrganisation() {
  const title = 'Add your organisation';
  const [saved] = useState(blank);
  return (
    <PageColumn>
      <PageIntro title={title} breadcrumbs={crumbs(title)}>
        <p>
          Tell us about the charity or group you are applying for. Have its address ready, and its
          charity or company number if it has one.
        </p>
      </PageIntro>
      <OrganisationForm saved={saved} />
    </PageColumn>
  );
}

/** What the applicant last asked for, and where it stands. */
function AskedFor({
  organisationId,
  status,
  onWithdrawn,
}: {
  organisationId: string;
  status: PortalChangeStatus;
  onWithdrawn: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const { latest } = status;
  if (latest === null || latest.state === 'withdrawn') return null;
  const fields = latest.changedFields.map((field) => organisationChangeFields[field]).join(', ');
  return (
    <section
      aria-labelledby="asked-for"
      className="flex max-w-prose flex-col gap-2 rounded-md border border-divider bg-accent-soft p-4 text-body text-ink"
    >
      <h2 id="asked-for" className="font-semibold">
        Your last ask: {changeRequestStates[latest.state].toLowerCase()}
      </h2>
      <p>You asked to change: {fields}.</p>
      {latest.state === 'declined' && latest.reason !== '' && (
        <p>
          The funder said: <span className="whitespace-pre-line">{latest.reason}</span>
        </p>
      )}
      {latest.state === 'pending' && (
        <div>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              callApi(withdrawOrganisationChange, { params: { organisationId } })
                .then(onWithdrawn)
                .catch(() => {
                  setBusy(false);
                });
            }}
          >
            Withdraw this ask
          </Button>
        </div>
      )}
    </section>
  );
}

/** The form starts from the change still waiting, if there is one, else from the record. */
function startFrom(organisation: PortalOrganisation, status: PortalChangeStatus): Values {
  const values = valuesOf(organisation);
  const asked = status.latest?.state === 'pending' ? status.latest.proposed : null;
  if (asked === null) return values;
  return {
    ...values,
    name: asked.name,
    legalForm: asked.legalForm,
    line1: asked.registeredAddress.line1,
    line2: asked.registeredAddress.line2 ?? '',
    town: asked.registeredAddress.town,
    postcode: asked.registeredAddress.postcode,
    countryCode: asked.registeredAddress.countryCode,
    website: asked.website ?? '',
  };
}

function ChangeOrganisation({ organisationId }: { organisationId: string }) {
  const read = useCallback(async () => {
    const organisation = await callApi(getMyOrganisation, { params: { organisationId } });
    const status = await callApi(getMyOrganisationChange, { params: { organisationId } });
    return [organisation, status] as const;
  }, [organisationId]);
  const { read: state, retry } = useRead(read);
  const asking = state.status === 'ready' && state.data[1].needsApproval;
  const title = asking ? 'Ask to change organisation details' : 'Change organisation details';
  return (
    <ReadPage
      title={title}
      breadcrumbs={crumbs(title)}
      intro={
        asking ? (
          <p>
            Your organisation has applied, so the funder checks changes to its details first. Change
            anything that is wrong, then ask. We will show you here once it is decided.
          </p>
        ) : (
          <p>Change anything that is wrong, then save.</p>
        )
      }
      read={state}
      retry={retry}
      missing={{
        text: 'We cannot find this organisation. It may belong to someone else.',
        to: ORGANISATIONS_PATH,
        link: 'Go to your organisations',
      }}
    >
      {([organisation, status]) => (
        <div className="flex flex-col gap-8">
          <AskedFor organisationId={organisationId} status={status} onWithdrawn={retry} />
          <OrganisationForm
            organisationId={organisationId}
            saved={startFrom(organisation, status)}
            updatedAt={organisation.updatedAt}
            asking={status.needsApproval}
          />
        </div>
      )}
    </ReadPage>
  );
}

function Organisation() {
  const { organisationId } = useParams();
  return organisationId === undefined ? (
    <AddOrganisation />
  ) : (
    <ChangeOrganisation organisationId={organisationId} />
  );
}

/** Adds an organisation at `/organisations/new`, and changes one at `/organisations/:organisationId`. */
export default function OrganisationPage() {
  return (
    <Screen kind="applicant">
      <Organisation />
    </Screen>
  );
}
