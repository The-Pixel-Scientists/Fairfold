// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The job itself: what a new vacancy starts from, and what changes later.
// Who chooses, and on what, is set on the vacancy's own page.

import { call } from '@pixel-scientists/domain/api';
import { instantAt, localAt } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  CurrencyInput,
  ErrorSummary,
  FormField,
  Notice,
  Panel,
  useLeaveGuard,
  useNavigate,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  LinkButton,
  named,
  naming,
  refuseFields,
  TextField,
  topField,
  typedNumber,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { createVacancy, peopleMessages, salaryPeriods, updateVacancy } from '../contracts/index.ts';
import type { SalaryPeriod, Vacancy, VacancyChoices, VacancyInput } from '../contracts/index.ts';
import { VACANCIES_PATH, vacancyPath } from './paths.ts';
import { periodWords } from './words.ts';

/** The files a job may ask for: not at all, if they have one, or always. */
type Asked = '' | 'optional' | 'required';

const isPeriod = (value: string): value is SalaryPeriod =>
  salaryPeriods.some((known) => known === value);

const inCurrency = (amountMinor: number | null | undefined, currency: string): unknown =>
  typeof amountMinor === 'number' ? { amountMinor, currency } : null;

/** What a money box holds as minor units. Words that are not an amount are refused beside it. */
function minorOf(field: string, value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && 'amountMinor' in value) return Number(value.amountMinor);
  refuseFields([{ field, message: peopleMessages.salary }]);
  return null;
}

/** What the form starts with: the vacancy as it is, or an empty one. */
function draftOf(vacancy: Vacancy | undefined, choices: VacancyChoices, timeZone: string) {
  const asked = new Map(vacancy?.documents.map(({ itemId, required }) => [itemId, required]));
  return {
    title: vacancy?.title ?? '',
    reference: vacancy?.reference ?? '',
    summary: vacancy?.summary ?? '',
    description: vacancy?.description ?? '',
    place: vacancy?.place ?? '',
    hours: vacancy?.hours ?? '',
    contractId: vacancy?.contract?.id ?? '',
    salaryNote: vacancy?.salaryNote ?? '',
    posts: String(vacancy?.posts ?? 1),
    businessCase: vacancy?.businessCase ?? '',
    closesAt:
      vacancy?.closesAt === null || vacancy === undefined
        ? ''
        : localAt(timeZone, new Date(vacancy.closesAt)),
    formId: vacancy?.form?.id ?? '',
    leadId: vacancy?.lead?.id ?? '',
    salaryPer: vacancy?.salaryPer ?? 'year',
    from: inCurrency(vacancy?.salaryFromMinor, choices.currency),
    to: inCurrency(vacancy?.salaryToMinor, choices.currency),
    documents: Object.fromEntries(
      choices.documents.map(({ id }): [string, Asked] => {
        const required = asked.get(id);
        return [id, required === undefined ? '' : required ? 'required' : 'optional'];
      }),
    ),
  };
}

type Draft = ReturnType<typeof draftOf>;
type Words = {
  [K in keyof Draft]: Draft[K] extends string ? (string extends Draft[K] ? K : never) : never;
}[keyof Draft];

const orNull = (id: string): string | null => (id === '' ? null : id);

function inputOf(draft: Draft, timeZone: string): VacancyInput {
  const closes = draft.closesAt === '' ? null : instantAt(timeZone, draft.closesAt);
  if (closes === null && draft.closesAt !== '') {
    refuseFields([{ field: 'closesAt', message: peopleMessages.closesAt }]);
  }
  return {
    title: draft.title,
    reference: draft.reference,
    summary: draft.summary,
    description: draft.description,
    place: draft.place,
    hours: draft.hours,
    contractId: orNull(draft.contractId),
    salaryFromMinor: minorOf('salaryFromMinor', draft.from),
    salaryToMinor: minorOf('salaryToMinor', draft.to),
    salaryPer: draft.salaryPer,
    salaryNote: draft.salaryNote,
    posts: typedNumber(draft.posts),
    businessCase: draft.businessCase,
    closesAt: closes === null ? null : closes.toISOString(),
    formId: orNull(draft.formId),
    leadId: orNull(draft.leadId),
    documents: Object.entries(draft.documents).flatMap(([itemId, asked]) =>
      asked === '' ? [] : [{ itemId, required: asked === 'required' }],
    ),
  };
}

export function VacancyForm({ vacancy, choices }: { vacancy?: Vacancy; choices: VacancyChoices }) {
  const navigate = useNavigate();
  const timeZone = useTenantTimeZone();
  const [initial] = useState(() => draftOf(vacancy, choices, timeZone));
  const [draft, setDraft] = useState(initial);
  const [done, setDone] = useState(false);
  useLeaveGuard(!done && draft !== initial);
  const set = (key: Words) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  // Once advertised, how a job was approved and the form people have answered are fixed.
  const advertised = vacancy !== undefined && vacancy.openedAt !== null;
  const form = useSubmit(
    [
      'title',
      'reference',
      'posts',
      'businessCase',
      'leadId',
      'summary',
      'description',
      'place',
      'hours',
      'contractId',
      'salaryFromMinor',
      'salaryToMinor',
      'salaryPer',
      'salaryNote',
      'closesAt',
      'formId',
      'documents',
    ],
    naming(topField, async () => {
      const body = inputOf(draft, timeZone);
      const saved = await (vacancy === undefined
        ? call(createVacancy, { body })
        : call(updateVacancy, { params: { vacancyId: vacancy.id }, body }));
      setDone(true);
      navigate(vacancyPath(saved.id));
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {vacancy?.status === 'approved' && vacancy.needsApproval && (
        <Notice title="This vacancy is approved">
          If you change how many posts there are, the pay or the contract, it goes back to a draft
          and needs approving again.
        </Notice>
      )}
      <Panel title="The post">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="title"
            label="Job title"
            value={draft.title}
            onChange={set('title')}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              form={form}
              id="reference"
              label="Your reference (optional)"
              value={draft.reference}
              onChange={set('reference')}
            />
            <TextField
              form={form}
              id="posts"
              type="number"
              label="How many posts"
              value={draft.posts}
              onChange={set('posts')}
            />
          </div>
          <ChoiceField
            form={form}
            id="leadId"
            label="Who runs it (optional)"
            hint="Staff see their name. The advert does not show it."
            none="No one yet"
            value={draft.leadId}
            onChange={set('leadId')}
            options={named(choices.leads)}
          />
          {!advertised && (
            <AreaField
              form={form}
              id="businessCase"
              label="Why the post is needed"
              hint="Whoever approves it reads this. It is never published."
              value={draft.businessCase}
              onChange={set('businessCase')}
            />
          )}
        </div>
      </Panel>
      <Panel title="What the advert says">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="summary"
            label="In a sentence"
            hint="Shown in the list of jobs. You need this before you advertise."
            value={draft.summary}
            onChange={set('summary')}
          />
          <AreaField
            form={form}
            id="description"
            label="About the job"
            hint="What the person will do, who they will work with and what you offer. What you are looking for is added from your criteria."
            rows={12}
            value={draft.description}
            onChange={set('description')}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              form={form}
              id="place"
              label="Where (optional)"
              value={draft.place}
              onChange={set('place')}
            />
            <TextField
              form={form}
              id="hours"
              label="Hours (optional)"
              hint="Such as “21 hours over three days”."
              value={draft.hours}
              onChange={set('hours')}
            />
          </div>
          <ChoiceField
            form={form}
            id="contractId"
            label="Contract (optional)"
            none="Not said"
            value={draft.contractId}
            onChange={set('contractId')}
            options={named(choices.contracts)}
          />
        </div>
      </Panel>
      <Panel title="Pay">
        <div className="flex flex-col gap-5">
          <div className="grid gap-5 sm:grid-cols-3">
            <FormField
              id="salaryFromMinor"
              label="From (optional)"
              error={form.errorFor('salaryFromMinor')}
            >
              <CurrencyInput
                currency={choices.currency}
                value={draft.from}
                onChange={(from) => {
                  setDraft({ ...draft, from });
                }}
              />
            </FormField>
            <FormField
              id="salaryToMinor"
              label="To (optional)"
              error={form.errorFor('salaryToMinor')}
            >
              <CurrencyInput
                currency={choices.currency}
                value={draft.to}
                onChange={(to) => {
                  setDraft({ ...draft, to });
                }}
              />
            </FormField>
            <ChoiceField
              form={form}
              id="salaryPer"
              label="For"
              none={null}
              value={draft.salaryPer}
              onChange={(value) => {
                if (isPeriod(value)) setDraft({ ...draft, salaryPer: value });
              }}
              options={salaryPeriods.map((value) => ({ value, label: periodWords[value] }))}
            />
          </div>
          <TextField
            form={form}
            id="salaryNote"
            label="Anything to add about pay (optional)"
            hint="Such as “pro rata” or your pension contribution."
            value={draft.salaryNote}
            onChange={set('salaryNote')}
          />
        </div>
      </Panel>
      <Panel title="Applying">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="closesAt"
            type="datetime-local"
            label="Applications close (optional)"
            hint="In your organisation’s time zone. Nobody can apply after this. Leave it empty to close the job yourself."
            className="max-w-64"
            value={draft.closesAt}
            onChange={set('closesAt')}
          />
          {!advertised && (
            <ChoiceField
              form={form}
              id="formId"
              label="Questions to answer (optional)"
              hint="A published form that people answer when signed in. Without one, they send a message saying why they are applying."
              none="No form: ask for a message"
              value={draft.formId}
              onChange={set('formId')}
              options={named(choices.forms)}
            />
          )}
          {choices.documents.length > 0 && (
            <fieldset id="documents" tabIndex={-1} className="flex flex-col gap-3">
              <legend className="mb-2 text-body font-medium text-ink">Files to send</legend>
              {choices.documents.map(({ id, name }) => {
                const asked = draft.documents[id] ?? '';
                const ask = (next: Asked) => {
                  setDraft({ ...draft, documents: { ...draft.documents, [id]: next } });
                };
                return (
                  <div key={id} className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <Checkbox
                      label={`Ask for: ${name}`}
                      checked={asked !== ''}
                      onCheckedChange={(on) => {
                        ask(on ? 'optional' : '');
                      }}
                    />
                    {asked !== '' && (
                      <Checkbox
                        label={`${name} is needed`}
                        checked={asked === 'required'}
                        onCheckedChange={(on) => {
                          ask(on ? 'required' : 'optional');
                        }}
                      />
                    )}
                  </div>
                );
              })}
              <p className="text-sm text-muted">
                While names are hidden the panel is not shown files, because a file usually says who
                sent it.
              </p>
            </fieldset>
          )}
        </div>
      </Panel>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {vacancy === undefined ? 'Save as a draft' : 'Save changes'}
        </Button>
        <LinkButton to={vacancy === undefined ? VACANCIES_PATH : vacancyPath(vacancy.id)}>
          Cancel
        </LinkButton>
      </div>
    </form>
  );
}
