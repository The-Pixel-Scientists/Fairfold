// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Risks and safeguarding concerns. One is ended with a reason and never
// deleted, and one that is changed keeps what it said before, so what was
// known and when can always be read back.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  DateInput,
  Disclosure,
  EmptyState,
  Panel,
  RadioGroup,
  Tag,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addCaseFlag,
  endCaseFlag,
  flagLevels,
  isLive,
  updateCaseFlag,
} from '../../contracts/index.ts';
import type { CaseFlag, FlagLevel } from '../../contracts/index.ts';
import { lastField, naming } from '../forms.ts';
import { FormDialog, LongBox, nameOf, RowButton, SelectBox } from '../Page.tsx';
import { dueWords, flagWords, formatDay, formatMoment, labelOf, offered } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

function FlagDialog({
  record,
  choices,
  flag,
  onChanged,
  onClose,
}: PartProps & { flag: CaseFlag | null; onClose: () => void }) {
  const opened = useOpened(flag);
  const [kind, setKind] = useState(flag?.kind ?? '');
  const [level, setLevel] = useState<FlagLevel | ''>(flag?.level ?? '');
  const [detail, setDetail] = useState(flag?.detail ?? '');
  const [reviewOn, setReviewOn] = useState(flag?.reviewOn ?? null);
  const form = useSubmit(
    ['kind', 'level', 'detail', 'reviewOn'],
    naming(lastField, async () => {
      // An empty level is refused by the contract, beside its question.
      const body = { kind, level: level as FlagLevel, detail, reviewOn };
      onChanged(
        flag === null
          ? await call(addCaseFlag, { params: { caseId: record.id }, body })
          : await opened((options) =>
              call(
                updateCaseFlag,
                { params: { caseId: record.id, flagId: flag.id }, body },
                options,
              ),
            ),
      );
      onClose();
    }),
  );
  return (
    <FormDialog
      title={flag === null ? 'Raise a concern' : 'Change this concern'}
      description="This records it for whoever opens the case. It tells nobody. If someone is in danger now, call the emergency services, then your safeguarding lead."
      submit={flag === null ? 'Raise it' : 'Save concern'}
      form={form}
      onClose={onClose}
    >
      <SelectBox
        id="kind"
        label="Kind of concern"
        value={kind}
        none="Choose one"
        options={offered(choices.lists, 'flagKinds', flag?.kind).map(({ code, label }) => ({
          value: code,
          label,
        }))}
        error={form.errorFor('kind')}
        onChange={setKind}
      />
      <RadioGroup
        id="level"
        name="level"
        legend="How serious it is"
        value={level}
        onValueChange={(next) => {
          setLevel(next as FlagLevel);
        }}
        options={flagLevels.map((value) => ({
          value,
          label: flagWords[value].label,
          hint: flagWords[value].hint,
        }))}
        error={form.errorFor('level')}
      />
      <LongBox
        id="detail"
        label="What it is and what to do about it"
        hint="Anything but “To note” shows at the top of the case, so say first what the next person must do."
        rows={5}
        value={detail}
        error={form.errorFor('detail')}
        onChange={setDetail}
      />
      <DateInput
        id="reviewOn"
        legend="Look at it again on (optional)"
        value={reviewOn}
        error={form.errorFor('reviewOn')}
        onChange={setReviewOn}
      />
    </FormDialog>
  );
}

function EndDialog({
  record,
  flag,
  onChanged,
  onClose,
}: PartProps & { flag: CaseFlag; onClose: () => void }) {
  const [note, setNote] = useState('');
  const form = useSubmit(
    ['note'],
    naming(lastField, async () => {
      onChanged(
        await call(endCaseFlag, {
          params: { caseId: record.id, flagId: flag.id },
          body: { note },
        }),
      );
      onClose();
    }),
  );
  return (
    <FormDialog
      title="End this concern"
      description="It stays on the case with the reason you give. It cannot be opened again, but you can raise a new one."
      submit="End it"
      form={form}
      onClose={onClose}
    >
      <LongBox
        id="note"
        label="Why it has ended"
        value={note}
        error={form.errorFor('note')}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function Concern({
  flag,
  part,
  onAsk,
}: {
  flag: CaseFlag;
  part: PartProps;
  onAsk: ((kind: 'change' | 'end') => void) | null;
}) {
  const zone = useTenantTimeZone();
  const today = todayIn(zone);
  const title = labelOf(part.choices.lists, 'flagKinds', flag.kind);
  const review = flag.reviewOn === null ? null : dueWords(flag.reviewOn, today);
  const ended = flag.endedOn !== null;
  const [changed] = flag.earlier;
  return (
    <Panel
      title={title}
      actions={
        <>
          <Tag tone={ended ? 'neutral' : flagWords[flag.level].tone}>
            {ended ? `Ended ${formatDay(flag.endedOn ?? '')}` : flagWords[flag.level].label}
          </Tag>
          {onAsk !== null && !ended && (
            <>
              <RowButton
                label="Change"
                target={title}
                onClick={() => {
                  onAsk('change');
                }}
              />
              <RowButton
                label="End"
                target={title}
                onClick={() => {
                  onAsk('end');
                }}
              />
            </>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <p className="max-w-prose whitespace-pre-line wrap-anywhere text-body text-ink">
          {flag.detail}
        </p>
        <p className="text-sm text-muted">
          {`Raised by ${nameOf(flag.raisedBy)}, ${formatMoment(flag.raisedAt, zone)}`}
          {changed !== undefined &&
            `. Changed by ${nameOf(changed.changedBy)}, ${formatMoment(changed.changedAt, zone)}`}
        </p>
        {flag.earlier.length > 0 && (
          <Disclosure label="What it said before">
            <ul role="list" className="flex flex-col divide-y divide-divider">
              {flag.earlier.map((said) => (
                <li key={said.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                  <span className="font-medium text-ink">
                    {`${labelOf(part.choices.lists, 'flagKinds', said.kind)}, ${flagWords[said.level].label.toLowerCase()}`}
                  </span>
                  <span className="whitespace-pre-line wrap-anywhere text-ink">{said.detail}</span>
                  <span className="text-sm text-muted">
                    {`Until ${nameOf(said.changedBy)} changed it, ${formatMoment(said.changedAt, zone)}`}
                  </span>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
        {!ended && review !== null && (
          <p className="text-sm text-muted">
            {review.late ? (
              <Tag tone="warning">{`Look at it again: ${review.text}`}</Tag>
            ) : (
              `Look at it again: ${review.text.replace(/^D/, 'd')}`
            )}
          </p>
        )}
        {ended && (
          <p className="text-sm whitespace-pre-line text-muted">
            {`${nameOf(flag.endedBy)} ended it: ${flag.endNote}`}
          </p>
        )}
      </div>
    </Panel>
  );
}

export function Concerns(part: PartProps) {
  const { record } = part;
  const [asked, setAsked] = useState<{ kind: 'change' | 'end'; flag: CaseFlag | null } | null>(
    null,
  );
  const may = record.can.work && isLive(record.state);
  const close = () => {
    setAsked(null);
  };
  const raise = may && (
    <Button
      variant="primary"
      onClick={() => {
        setAsked({ kind: 'change', flag: null });
      }}
    >
      Raise a concern
    </Button>
  );
  const open = record.flags.filter(({ endedOn }) => endedOn === null);
  const ended = record.flags.filter(({ endedOn }) => endedOn !== null);
  return (
    <div className="flex flex-col gap-4">
      {record.flags.length === 0 ? (
        <EmptyState title="No concerns raised" action={raise}>
          <p>Raise one as soon as you are worried. You do not need to be sure.</p>
        </EmptyState>
      ) : (
        <>
          {raise && <div>{raise}</div>}
          {[...open, ...ended].map((flag) => (
            <Concern
              key={flag.id}
              flag={flag}
              part={part}
              onAsk={
                may
                  ? (kind) => {
                      setAsked({ kind, flag });
                    }
                  : null
              }
            />
          ))}
        </>
      )}
      {asked?.kind === 'change' && <FlagDialog {...part} flag={asked.flag} onClose={close} />}
      {asked?.kind === 'end' && asked.flag !== null && (
        <EndDialog {...part} flag={asked.flag} onClose={close} />
      )}
    </div>
  );
}
