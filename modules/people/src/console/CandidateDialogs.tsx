// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff do to a candidate: move them on, offer them the job, record
// their answer and what was seen before they start, and keep a note.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Checkbox,
  CurrencyInput,
  FormField,
  Notice,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  chosen,
  counted,
  FormDialog,
  GO_AHEAD,
  GoAhead,
  named,
  naming,
  refuseFields,
  TextField,
  topField,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  makeOffer,
  moveCandidates,
  offerStatuses,
  peopleMessages,
  recordOfferCheck,
  salaryPeriods,
  settleOffer,
  updateCandidate,
} from '../contracts/index.ts';
import type {
  Candidate,
  CandidateSummary,
  OfferCheck,
  SalaryPeriod,
  Settings,
} from '../contracts/index.ts';
import { candidateName, periodWords } from './words.ts';

/** Moves one candidate or several to a stage, with why. */
export function MoveDialog({
  candidates,
  settings,
  onSaved,
  onClose,
}: {
  candidates: readonly Pick<CandidateSummary, 'id' | 'name' | 'number' | 'stage'>[];
  settings: Settings;
  onSaved: (moved: number, stage: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [stageId, setStageId] = useState('');
  const [reasonId, setReasonId] = useState('');
  const [note, setNote] = useState('');
  const [tell, setTell] = useState(true);
  const [goAhead, setGoAhead] = useState(false);
  const stage = settings.stages.find(({ id }) => id === stageId);
  const refused = stage?.kind === 'unsuccessful';
  const [only] = candidates;
  const same = candidates.every((one) => one.stage.id === only?.stage.id) ? only?.stage.id : null;
  const form = useSubmit(
    ['stageId', 'reasonId', GO_AHEAD, 'note'],
    naming(topField, async () => {
      const { moved } = await call(moveCandidates, {
        body: {
          candidateIds: candidates.map(({ id }) => id),
          stageId: chosen('stageId', stageId, peopleMessages.stage),
          reasonId: refused && reasonId !== '' ? reasonId : null,
          note,
          tell,
          goAhead,
        },
      });
      await onSaved(moved, stage?.name ?? '');
    }),
  );
  return (
    <FormDialog
      title={
        candidates.length === 1 && only !== undefined
          ? `Move ${candidateName(only)}`
          : `Move ${counted(candidates.length, 'candidate', 'candidates')}`
      }
      {...(candidates.length === 1 && only !== undefined
        ? { description: `At “${only.stage.name}” now.` }
        : {})}
      submit="Move"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="stageId"
        label="Stage"
        value={stageId}
        onChange={(value) => {
          setStageId(value);
          setGoAhead(false);
        }}
        options={named(settings.stages.filter(({ id }) => id !== same))}
        {...(stage === undefined || stage.portalWords === ''
          ? {}
          : { hint: `They will read: “${stage.portalWords}”` })}
      />
      {stage?.kind === 'offer' && (
        <Notice title="This does not make an offer">
          To offer them the job, open their page and choose “Offer the job”. That moves them here as
          well.
        </Notice>
      )}
      {refused && (
        <ChoiceField
          form={form}
          id="reasonId"
          label="Why they are not being taken further"
          hint="Staff and the figures use this. The candidate can ask for a copy of what is held about them."
          value={reasonId}
          onChange={setReasonId}
          options={named(settings.lists.filter(({ list }) => list === 'reason'))}
        />
      )}
      <AreaField
        form={form}
        id="note"
        label="What decided it (optional)"
        hint="Kept as the record of the choice. The portal does not show it."
        rows={3}
        value={note}
        onChange={setNote}
      />
      {settings.rules.emailsCandidates && (
        <Checkbox
          label="Email those who applied on the portal that there is news"
          checked={tell}
          onCheckedChange={setTell}
        />
      )}
      <GoAhead form={form} label="Move them anyway" checked={goAhead} onChange={setGoAhead} />
    </FormDialog>
  );
}

interface DialogProps {
  candidate: Candidate;
  onSaved: (candidate: Candidate) => void;
  onClose: () => void;
}

const isPeriod = (value: string): value is SalaryPeriod =>
  salaryPeriods.some((known) => known === value);

export function OfferDialog({
  candidate,
  settings,
  onSaved,
  onClose,
}: DialogProps & { settings: Settings }) {
  const [draft, setDraft] = useState<{
    salary: unknown;
    salaryPer: SalaryPeriod;
    startsOn: string;
    replyBy: string;
    terms: string;
    why: string;
    tell: boolean;
  }>({
    salary: null,
    salaryPer: 'year',
    startsOn: '',
    replyBy: '',
    terms: '',
    why: '',
    tell: true,
  });
  const set = (key: 'startsOn' | 'replyBy' | 'terms' | 'why') => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const form = useSubmit(
    ['salaryMinor', 'salaryPer', 'startsOn', 'replyBy', 'terms', 'why'],
    naming(topField, async () => {
      const { salary } = draft;
      const typed = salary !== null && salary !== undefined && salary !== '';
      const amount =
        typed && typeof salary === 'object' && 'amountMinor' in salary
          ? Number(salary.amountMinor)
          : null;
      refuseFields([
        ...(typed && amount === null
          ? [{ field: 'salaryMinor', message: peopleMessages.salary }]
          : []),
        ...(draft.why.trim() === ''
          ? [{ field: 'why', message: 'Say why you are offering them the job.' }]
          : []),
      ]);
      onSaved(
        await call(makeOffer, {
          params: { candidateId: candidate.id },
          body: {
            salaryMinor: amount,
            salaryPer: draft.salaryPer,
            startsOn: draft.startsOn === '' ? null : draft.startsOn,
            replyBy: draft.replyBy === '' ? null : draft.replyBy,
            terms: draft.terms,
            why: draft.why,
            tell: draft.tell,
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={`Offer ${candidateName(candidate)} the job`}
      description={
        candidate.source === 'portal'
          ? 'They read the offer on the portal and answer it there. You can also record their answer.'
          : 'They did not apply on the portal, so tell them yourself, then record their answer here.'
      }
      submit="Make offer"
      form={form}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="salaryMinor" label="Pay (optional)" error={form.errorFor('salaryMinor')}>
          <CurrencyInput
            currency={settings.currency}
            value={draft.salary}
            onChange={(salary) => {
              setDraft({ ...draft, salary });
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
        <TextField
          form={form}
          id="startsOn"
          type="date"
          label="Starts on (optional)"
          value={draft.startsOn}
          onChange={set('startsOn')}
        />
        <TextField
          form={form}
          id="replyBy"
          type="date"
          label="Reply by (optional)"
          value={draft.replyBy}
          onChange={set('replyBy')}
        />
      </div>
      <AreaField
        form={form}
        id="terms"
        label="What the offer says (optional)"
        hint="They read this. Say what it depends on, such as references."
        value={draft.terms}
        onChange={set('terms')}
      />
      <AreaField
        form={form}
        id="why"
        label="Why them"
        hint="The record of your choice. The portal does not show it."
        rows={3}
        value={draft.why}
        onChange={set('why')}
      />
      {settings.rules.emailsCandidates && candidate.source === 'portal' && (
        <Checkbox
          label="Email them that there is news"
          checked={draft.tell}
          onCheckedChange={(tell) => {
            setDraft({ ...draft, tell });
          }}
        />
      )}
    </FormDialog>
  );
}

const answerWords = {
  accepted: 'They accepted',
  declined: 'They declined',
  withdrawn: 'We are withdrawing it',
} as const;

/** Records the answer to an offer, or withdraws it. One already accepted can only be withdrawn. */
export function AnswerDialog({ candidate, onSaved, onClose }: DialogProps) {
  const accepted = candidate.offers.some(({ status }) => status === 'accepted');
  const [status, setStatus] = useState(accepted ? 'withdrawn' : '');
  const [note, setNote] = useState('');
  const form = useSubmit(
    ['status', 'note'],
    naming(topField, async () => {
      const to = offerStatuses.find((known) => known === status);
      if (to === undefined || to === 'made') {
        refuseFields([{ field: 'status', message: peopleMessages.offerStatus }]);
        return;
      }
      onSaved(
        await call(settleOffer, {
          params: { candidateId: candidate.id },
          body: { status: to, note },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={accepted ? 'Withdraw this offer?' : 'Record what happened to the offer'}
      description={
        accepted
          ? 'They accepted it. Tell them yourself before you withdraw it, and take advice if you are not sure.'
          : 'Their stage does not change by itself. Move them on afterwards.'
      }
      submit={accepted ? 'Withdraw offer' : 'Record'}
      tone={accepted ? 'danger' : 'primary'}
      form={form}
      onClose={onClose}
    >
      {!accepted && (
        <ChoiceField
          form={form}
          id="status"
          label="What happened"
          value={status}
          onChange={setStatus}
          options={Object.entries(answerWords).map(([value, label]) => ({ value, label }))}
        />
      )}
      <AreaField
        form={form}
        id="note"
        label="Note (optional)"
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** Records that something was seen before they start: that, when and its level, and never what it says. */
export function CheckDialog({
  candidate,
  check,
  onSaved,
  onClose,
}: DialogProps & { check: OfferCheck }) {
  const today = todayIn(useTenantTimeZone());
  const [seenOn, setSeenOn] = useState(check.seenOn ?? today);
  const [level, setLevel] = useState(check.level);
  const opened = useOpened(check);
  const form = useSubmit(
    ['seenOn', 'level'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            recordOfferCheck,
            {
              params: { candidateId: candidate.id, itemId: check.itemId },
              body: { seenOn: seenOn === '' ? null : seenOn, level },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog
      title={`Record “${check.name}”`}
      description="Record that you have seen it, not what it says. Never copy a certificate or its number here."
      submit="Save"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="seenOn"
        type="date"
        label="Day you saw it"
        hint="Empty records that it has not been seen."
        max={today}
        value={seenOn}
        onChange={setSeenOn}
      />
      <TextField
        form={form}
        id="level"
        label="Level (optional)"
        hint="Such as basic or enhanced."
        value={level}
        onChange={setLevel}
      />
    </FormDialog>
  );
}

export function DetailsDialog({
  candidate,
  settings,
  onSaved,
  onClose,
}: DialogProps & { settings: Settings }) {
  const [heardId, setHeardId] = useState(candidate.heard?.id ?? '');
  const [note, setNote] = useState(candidate.note);
  const opened = useOpened(candidate);
  const form = useSubmit(
    ['heardId', 'note'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            updateCandidate,
            {
              params: { candidateId: candidate.id },
              body: { heardId: heardId === '' ? null : heardId, note },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog title="Change details" submit="Save" form={form} onClose={onClose}>
      <ChoiceField
        form={form}
        id="heardId"
        label="Where they heard of the job"
        none="Not said"
        value={heardId}
        onChange={setHeardId}
        options={named(
          settings.lists.filter(({ list }) => list === 'heard'),
          candidate.heard,
        )}
      />
      <AreaField
        form={form}
        id="note"
        label="Working note"
        hint="Staff read this, and the panel does not while names are hidden. The candidate can ask for a copy."
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}
