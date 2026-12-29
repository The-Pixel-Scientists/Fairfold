// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a fund's donor said about an award (ADR 0133): on an application's
// page in Grants, before it is decided, and on the page that chooses the
// funds an award draws on. Staff record it, since the donor does not sign
// in. It shows where a donor is to be asked, or something is recorded.

import {
  Button,
  ChoiceField,
  ConfirmButton,
  DateField,
  FormDialog,
  Link,
  LongText,
  Panel,
  refuse,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { todayIn } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { donorAnswerLabels, donorAnswers, fundsMessages } from '../contracts/index.ts';
import type { DonorAnswer, DonorView, DonorViews } from '../contracts/index.ts';
import { addDonorView, loadDonorViews, removeDonorView } from './loaders.ts';
import { fundPath } from './paths.ts';
import { formatDate } from './words.ts';

const answerTones = {
  suggested: 'info',
  agreed: 'success',
  declined: 'warning',
  no_reply: 'neutral',
} as const satisfies Record<DonorAnswer, TagTone>;

function ViewDialog({
  awardId,
  funds,
  onClose,
  onSaved,
}: {
  awardId: string;
  funds: DonorViews['funds'];
  onClose: () => void;
  onSaved: (views: DonorViews) => void;
}) {
  const today = todayIn(useTenantTimeZone());
  const [fundId, setFundId] = useState(funds.length === 1 ? (funds[0]?.id ?? '') : '');
  const [answer, setAnswer] = useState('');
  const [on, setOn] = useState<string | null>(today);
  const [note, setNote] = useState('');
  const form = useSubmit(['fundId', 'answer', 'on', 'note'], async () => {
    if (fundId === '') refuse('fundId', fundsMessages.donorFund);
    if (on === null || on > today) refuse('on', fundsMessages.entryDay);
    onSaved(
      await addDonorView(awardId, {
        fundId,
        answer:
          donorAnswers.find((each) => each === answer) ??
          refuse('answer', fundsMessages.donorAnswer),
        on,
        note,
      }),
    );
  });
  return (
    <FormDialog
      title="Record what the donor said"
      description="Your organisation decides, whatever the donor said. This stops nothing, and warns whoever chooses the fund."
      submit="Record it"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="fundId"
        label="Fund"
        value={fundId}
        onChange={setFundId}
        none="Choose a fund"
        options={funds.map(({ id, name, donor }) => ({ value: id, label: `${name} (${donor})` }))}
      />
      <ChoiceField
        form={form}
        id="answer"
        label="What they said"
        value={answer}
        onChange={setAnswer}
        none="Choose one"
        options={donorAnswers.map((each) => ({ value: each, label: donorAnswerLabels[each] }))}
      />
      <DateField form={form} id="on" label="Day" value={on} onChange={setOn} />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        hint="Leave out names and personal details."
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function View({
  view,
  onRemove,
  onRemoved,
}: {
  view: DonorView;
  /** Null for a member who may not take it out. */
  onRemove: (() => Promise<DonorViews>) | null;
  onRemoved: (views: DonorViews) => void;
}) {
  const day = formatDate(view.on);
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1 text-body text-ink">
        <p className="wrap-anywhere">
          <Link to={fundPath(view.fund.id)}>{view.fund.name}</Link>
          {view.donor !== '' && <span className="text-muted"> ({view.donor})</span>}
        </p>
        <p className="flex flex-wrap items-center gap-2">
          <Tag tone={answerTones[view.answer]}>{donorAnswerLabels[view.answer]}</Tag>
          {view.latest && <Tag tone="neutral">Latest</Tag>}
        </p>
        <p className="text-sm text-muted">
          {day}
          {view.addedBy !== null && `, recorded by ${view.addedBy}`}
        </p>
        {view.note !== '' && <LongText label="this note">{view.note}</LongText>}
      </div>
      {onRemove !== null && (
        <ConfirmButton
          label="Take out"
          about={`what ${view.donor === '' ? 'the donor' : view.donor} said for ${view.fund.name} on ${day}`}
          title="Take out what this donor said?"
          detail="Do this if it was recorded wrongly. To record a new answer, add it and leave this one."
          submit="Take it out"
          action={onRemove}
          onDone={onRemoved}
        />
      )}
    </li>
  );
}

function Views({
  awardId,
  loaded,
  onChanged,
}: {
  awardId: string;
  loaded: DonorViews;
  onChanged: (() => void) | undefined;
}) {
  const canManage = useCan('funds.uses.manage');
  const [{ views, funds }, setFound] = useState(loaded);
  const [adding, setAdding] = useState(false);
  const action = useAction();
  // What was just taken out may have been the last, and its words still need saying.
  const [used, setUsed] = useState(false);
  if (!used && views.length === 0 && !funds.some(({ asked }) => asked)) return null;
  const changed = (found: DonorViews, words: string) => {
    setUsed(true);
    setFound(found);
    action.say(words);
    onChanged?.();
  };
  return (
    <Panel
      title="What the donor said"
      actions={
        canManage &&
        funds.length > 0 && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Record what the donor said
          </Button>
        )
      }
    >
      {action.said}
      {views.length === 0 ? (
        <p className="text-body text-muted">
          Nothing is recorded yet. Some of your funds have a donor to ask about each award.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {views.map((view) => (
            <View
              key={view.id}
              view={view}
              onRemove={canManage ? () => removeDonorView(awardId, view.id) : null}
              onRemoved={(found) => {
                changed(found, 'Taken out.');
              }}
            />
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">
        The donor gives a view. Your organisation makes the decision.
      </p>
      {adding && (
        <ViewDialog
          awardId={awardId}
          funds={funds}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(found) => {
            setAdding(false);
            changed(found, 'What the donor said is recorded.');
          }}
        />
      )}
    </Panel>
  );
}

/** What donors said about one application or award. Nothing where no donor is to be asked and nothing is recorded. */
export function DonorViewPanel({
  submissionId,
  onChanged,
}: {
  submissionId: string;
  /** What was recorded has changed, and with it what the checks on a split warn of. */
  onChanged?: () => void;
}) {
  const { state } = useLoad(loadDonorViews, submissionId);
  if (state.status !== 'ready') return null;
  return (
    <Views key={submissionId} awardId={submissionId} loaded={state.value} onChanged={onChanged} />
  );
}
