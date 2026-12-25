// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writing or changing a programme's case (#208). Saving a case that was
// approved, sent back or withdrawn makes it a draft again, and the page says
// so before it is saved. A case waiting for approval cannot be changed here.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  CurrencyInput,
  ErrorSummary,
  FormField,
  PageHeader,
  RadioGroup,
  Select,
  Textarea,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
  useBaseCurrency,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';
import {
  currencyWords,
  formatMoney,
  formatNumber,
  type Currency,
} from '@pixel-scientists/domain/platform';

import {
  MAX_CASE_WRITING,
  programmeActivities,
  programmeCaseInputSchema,
  saveProgrammeCase,
} from '../../contracts/index.ts';
import type {
  Programme,
  ProgrammeActivity,
  ProgrammeCase,
  ProgrammeCaseChoices,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { loadCasePage } from './loaders.ts';
import { LinkButton, ManagePage, useParam } from './Page.tsx';
import { PROGRAMMES_PATH, programmePath } from './paths.ts';
import { naming, refuseUnless, topField } from './problems.ts';
import { caseStatusWords, useCaseWords } from './ProgrammeCase.tsx';

/** The boxes, first first, as problems are listed. */
const FIELDS = [
  'activity',
  'need',
  'strategicFit',
  'outcomes',
  'indicators',
  'risks',
  'sponsorId',
  'budgetHolderId',
  'budgetMinor',
  'boardDecisionId',
] as const;

const rank = (field: string) => {
  const index = FIELDS.findIndex((name) => name === topField(field));
  return index === -1 ? FIELDS.length : index;
};

interface Draft {
  activity: ProgrammeActivity;
  need: string;
  strategicFit: string;
  outcomes: string;
  indicators: string;
  risks: string;
  sponsorId: string;
  budgetHolderId: string;
  budget: unknown;
  boardDecisionId: string;
}

const draftOf = (found: ProgrammeCase, currency: Currency): Draft => ({
  activity: found.activity,
  need: found.need,
  strategicFit: found.strategicFit,
  outcomes: found.outcomes,
  indicators: found.indicators,
  risks: found.risks,
  sponsorId: found.sponsor?.membershipId ?? '',
  budgetHolderId: found.budgetHolder?.membershipId ?? '',
  budget: found.budgetMinor === null ? null : { amountMinor: found.budgetMinor, currency },
  boardDecisionId: found.boardDecision?.id ?? '',
});

/** The case's writing boxes: what each asks for. */
const writings = [
  {
    key: 'need',
    label: 'Need',
    hint: 'The problem or opportunity the programme answers, and the evidence for it.',
  },
  {
    key: 'strategicFit',
    label: 'Fit with our strategy',
    hint: 'Which of your aims it serves, and why this is the way to serve them.',
  },
  {
    key: 'outcomes',
    label: 'Outcomes',
    hint: 'What should be different when it has run.',
  },
  {
    key: 'indicators',
    label: 'How we will know (optional)',
    hint: 'The indicators you will measure the outcomes by, with targets where you have them.',
  },
  {
    key: 'risks',
    label: 'Risks (optional)',
    hint: 'What could stop it working, and what you will do about each.',
  },
] as const;

function CaseForm({
  programmeId,
  found,
  choices,
}: {
  programmeId: string;
  found: ProgrammeCase;
  choices: ProgrammeCaseChoices;
}) {
  const navigate = useNavigate();
  const words = useCaseWords();
  const currency = useBaseCurrency();
  const [initial] = useState(() => draftOf(found, currency));
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(false);
  useLeaveGuard(!saved && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (saved) navigate(programmePath(programmeId));
  }, [saved, navigate, programmeId]);

  const edit = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
  };

  // A member or decision named before keeps showing, so saving does not drop it.
  const members = [
    ...choices.members,
    ...[found.sponsor, found.budgetHolder].flatMap((named) =>
      named === null || choices.members.some((m) => m.membershipId === named.membershipId)
        ? []
        : [named],
    ),
  ].filter(
    (member, index, all) => all.findIndex((m) => m.membershipId === member.membershipId) === index,
  );
  const decisions =
    found.boardDecision !== null &&
    !choices.boardDecisions.some(({ id }) => id === found.boardDecision?.id)
      ? [found.boardDecision, ...choices.boardDecisions]
      : choices.boardDecisions;

  const opened = useOpened(found);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const pence = (draft.budget as { amountMinor?: unknown } | null)?.amountMinor;
      const budgetMinor = typeof pence === 'number' ? pence : null;
      const body = {
        activity: draft.activity,
        need: draft.need,
        strategicFit: draft.strategicFit,
        outcomes: draft.outcomes,
        indicators: draft.indicators,
        risks: draft.risks,
        sponsorId: draft.sponsorId === '' ? null : draft.sponsorId,
        budgetHolderId: draft.budgetHolderId === '' ? null : draft.budgetHolderId,
        budgetMinor,
        boardDecisionId: draft.boardDecisionId === '' ? null : draft.boardDecisionId,
      };
      const typed = draft.budget !== null && draft.budget !== undefined && budgetMinor === null;
      refuseUnless(
        programmeCaseInputSchema,
        body,
        typed
          ? [
              {
                field: 'body.budgetMinor',
                message: `Enter the budget in ${currencyWords(currency)}, like ${formatMoney({ amountMinor: 25_000_000, currency })}.`,
              },
            ]
          : [],
        rank,
      );
      await opened((options) =>
        call(saveProgrammeCase, { params: { programmeId }, body }, options),
      );
      setSaved(true);
    }),
  );

  const memberOptions = members.map((member) => (
    <option key={member.membershipId} value={member.membershipId}>
      {member.name ?? 'A member with no name on record'}
    </option>
  ));

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {(found.status === 'approved' ||
        found.status === 'rejected' ||
        found.status === 'withdrawn') && (
        <p className="rounded-lg border border-divider bg-sunken p-4 text-body text-ink">
          This case is {caseStatusWords[found.status].label.toLowerCase()}. Saving a change makes it
          a draft again, to be put forward for approval.
        </p>
      )}
      <RadioGroup
        id="activity"
        name="activity"
        legend="What kind of work is it"
        value={draft.activity}
        options={programmeActivities.map((activity) => ({
          value: activity,
          label: words.activity(activity),
        }))}
        error={form.errorFor('activity')}
        onValueChange={(activity) => {
          const found = programmeActivities.find((value) => value === activity);
          if (found !== undefined) edit({ activity: found });
        }}
      />
      {writings.map(({ key, label, hint }) => (
        <FormField
          key={key}
          id={key}
          label={label}
          hint={`${hint} Up to ${formatNumber(MAX_CASE_WRITING)} characters.`}
          error={form.errorFor(key)}
        >
          <Textarea
            rows={5}
            value={draft[key]}
            onChange={(change) => {
              edit({ [key]: change.currentTarget.value });
            }}
          />
        </FormField>
      ))}
      <div className="grid gap-5 sm:grid-cols-2">
        <FormField
          id="sponsorId"
          label="Sponsor (optional)"
          hint="Who champions it."
          error={form.errorFor('sponsorId')}
        >
          <Select
            value={draft.sponsorId}
            onChange={(change) => {
              edit({ sponsorId: change.currentTarget.value });
            }}
          >
            <option value="">No one yet</option>
            {memberOptions}
          </Select>
        </FormField>
        <FormField
          id="budgetHolderId"
          label="Budget holder (optional)"
          hint="Who answers for its spending."
          error={form.errorFor('budgetHolderId')}
        >
          <Select
            value={draft.budgetHolderId}
            onChange={(change) => {
              edit({ budgetHolderId: change.currentTarget.value });
            }}
          >
            <option value="">No one yet</option>
            {memberOptions}
          </Select>
        </FormField>
      </div>
      <FormField
        id="budgetMinor"
        label="Total budget"
        hint={`Across every round, in ${currencyWords(currency)}, your base currency.`}
        error={form.errorFor('budgetMinor')}
      >
        <CurrencyInput
          currency={currency}
          value={draft.budget}
          onChange={(budget) => {
            edit({ budget });
          }}
        />
      </FormField>
      <FormField
        id="boardDecisionId"
        label="Board decision (optional)"
        hint={
          decisions.length === 0
            ? 'Decisions recorded in Governance can be named here.'
            : 'The decision of your board or committee that backs it.'
        }
        error={form.errorFor('boardDecisionId')}
      >
        <Select
          value={draft.boardDecisionId}
          onChange={(change) => {
            edit({ boardDecisionId: change.currentTarget.value });
          }}
        >
          <option value="">None</option>
          {decisions.map((decision) => (
            <option key={decision.id} value={decision.id}>
              {decision.title} ({decision.board}, {formatDate(decision.decidedOn)})
            </option>
          ))}
        </Select>
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the case
        </Button>
        <LinkButton to={programmePath(programmeId)}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function CaseEditor({ programmeId }: { programmeId: string }) {
  const words = useCaseWords();
  const { state, retry } = useLoad(loadCasePage, programmeId);
  const programme: Programme | null = state.status === 'ready' ? state.value.programme : null;

  return (
    <>
      <PageHeader
        breadcrumbs={
          programme
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: programme.title, to: programmePath(programme.id) },
                { label: words.title },
              ]
            : undefined
        }
        title={words.title}
        description="The case the programme is approved on, before any round opens."
      />
      <WhenLoaded state={state} label={`Loading the ${words.title.toLowerCase()}`} retry={retry}>
        {({ programmeCase, choices }) =>
          programmeCase.status === 'waiting' ? (
            <p className="max-w-3xl text-body text-ink">
              This case is waiting for approval, so it cannot be changed. Whoever put it forward can
              withdraw it from the programme page.
            </p>
          ) : (
            <CaseForm programmeId={programmeId} found={programmeCase} choices={choices} />
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function CasePage() {
  return (
    <ManagePage title="Business case">
      <CaseEditor programmeId={useParam('programmeId')} />
    </ManagePage>
  );
}
