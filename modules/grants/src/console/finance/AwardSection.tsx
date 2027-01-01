// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What happens to an award after it is made (v0.5.0): its agreement, the
// conditions that hold its instalments back, variations of it (a change of
// the award, money moved between instalments, or a writeback), money paid
// back, and closing it. Each panel is named in the funder's own words.

import { rejectionReasons } from '@pixel-scientists/domain/workflow';
import {
  asProblem,
  Button,
  CurrencyInput,
  DataTable,
  ErrorSummary,
  FormField,
  Input,
  LongText,
  Notice,
  Panel,
  RadioGroup,
  rejectionReasonLabels,
  Select,
  Stats,
  SummaryList,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  useWording,
  WhenLoaded,
  SaidNotice,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import {
  agreementInputSchema,
  agreementStates,
  closeBlockers,
  conditionStates,
  MAX_CONDITIONS,
  moneyVariationKinds,
  variationKinds,
  variationStatuses,
} from '../../contracts/index.ts';
import type {
  Award,
  Condition,
  PaymentSchedule,
  Variation,
  MoneyVariationKind,
} from '../../contracts/index.ts';
import { EndsSignatures, Signatures, signedNow } from '../agreements/Signatures.tsx';
import { SIGNATURES_BOX, SignaturesBox, signaturesIn } from '../agreements/SignaturesBox.tsx';
import { formatDate } from '../assessment/words.ts';
import { useStepUp } from '../decisions/useStepUp.tsx';
import { naming, refuseUnless, topField } from '../programme/problems.ts';
import { moneyOf, pounds, VARIATION_BOXES, variationBody, variationBoxFor } from './drafts.ts';
import {
  actOnVariation,
  askForVariation,
  closeTheAward,
  decideTheCondition,
  loadAward,
  loadPayments,
  offerTheAgreement,
  rejectTheVariation,
  reopenTheCondition,
  saveAgreement,
  saveConditions,
  takeBackTheAgreement,
} from './loaders.ts';
import { FinanceReferencePanel } from './FinanceReferencePanel.tsx';
import { RepaymentsPanel } from './RepaymentsPanel.tsx';
import { ScheduleEditor } from './PaymentsSection.tsx';
import { newDatesWords } from './terms.ts';

type RejectionReason = (typeof rejectionReasons)[number];

/** "15 October 2027" from a timestamp: the day it fell on where the organisation is, not in UTC. */
function DayOf({ at }: { at: string | null }) {
  const tenantDay = useTenantDay();
  return <>{at === null ? '' : formatDate(tenantDay(at))}</>;
}

interface Loaded {
  award: Award;
  schedule: PaymentSchedule;
}

const loadBoth = async (submissionId: string): Promise<Loaded> => {
  const [award, schedule] = await Promise.all([
    loadAward(submissionId),
    loadPayments(submissionId),
  ]);
  return { award, schedule };
};

/** Says what happened, or what went wrong, after an action on the award. */
function useOutcome() {
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const messages = (
    <>
      <SaidNotice>{notice}</SaidNotice>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
    </>
  );
  async function run<T>(action: () => Promise<T | null>, done: string): Promise<T | null> {
    setNotice('');
    setProblem('');
    try {
      const result = await action();
      if (result !== null) setNotice(done);
      return result;
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      return null;
    }
  }
  function clear() {
    setNotice('');
    setProblem('');
  }
  return { messages, run, clear };
}

/** Shows the award an action gave back, if it gave one. */
const showing =
  (setAward: (award: Award) => void) =>
  (next: Award | null): void => {
    if (next !== null) setAward(next);
  };

interface PanelProps {
  submissionId: string;
  award: Award;
  schedule: PaymentSchedule;
  setAward: (award: Award) => void;
}

/** What the award says already, beside the terms being written: the grantee reads these with them. */
function AgreedAlready({ award, schedule }: Pick<PanelProps, 'award' | 'schedule'>) {
  const days = schedule.payments.map(({ dueOn }) => dueOn).sort();
  const [first = '', last = ''] = [days[0], days.at(-1)];
  return (
    <SummaryList
      items={[
        { term: 'Award', value: pounds(award.awardMinor, award.currency) },
        {
          term: 'Payments',
          value:
            days.length === 0
              ? 'None scheduled yet'
              : days.length === 1
                ? `1, on ${formatDate(first)}`
                : `${String(days.length)}, from ${formatDate(first)} to ${formatDate(last)}`,
        },
        {
          term: 'Reports',
          value:
            award.reports.length === 0
              ? 'None due yet'
              : award.reports
                  .map(({ title, dueOn }) => `${title}, ${formatDate(dueOn)}`)
                  .join('; '),
        },
        {
          term: 'Conditions',
          value:
            award.conditions.length === 0
              ? 'None'
              : award.conditions.map(({ title }) => title).join('; '),
        },
      ]}
    />
  );
}

function AgreementPanel({ submissionId, award, schedule, setAward }: PanelProps) {
  const words = useWording();
  const canChange = useCan('grants.decisions.record');
  const agreement = award.agreement;
  const [editing, setEditing] = useState(false);
  const [terms, setTerms] = useState(agreement?.terms ?? '');
  const opened = useOpened({ updatedAt: award.changed?.agreement ?? null });
  const { signing } = award;
  const signers = String(agreement?.signaturesNeeded ?? signing.usual);
  const [signatures, setSignatures] = useState(signers);
  const outcome = useOutcome();
  const form = useSubmit(
    ['agreement-terms', SIGNATURES_BOX],
    naming(
      (field) => (field.includes('signaturesNeeded') ? SIGNATURES_BOX : 'agreement-terms'),
      async () => {
        const body = { terms, signaturesNeeded: signing.alone ? 1 : signaturesIn(signatures) };
        refuseUnless(agreementInputSchema, body, [], (field) =>
          field.includes('signaturesNeeded') ? 1 : 0,
        );
        setAward(await opened((options) => saveAgreement(submissionId, body, options)));
        setEditing(false);
      },
    ),
  );
  const closed = award.closeout !== null;
  function write(from: string) {
    outcome.clear();
    opened.again({ updatedAt: award.changed?.agreement ?? null });
    setTerms(from);
    setSignatures(signers);
    setEditing(true);
  }

  const body = (() => {
    if (editing) {
      return (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <AgreedAlready award={award} schedule={schedule} />
          <FormField
            id="agreement-terms"
            label="Terms"
            hint={
              agreement === null && award.standardTerms !== ''
                ? 'These are the programme’s standard terms. Change them to suit this award. The grantee reads them in full before accepting.'
                : 'Write the terms for this award. The grantee reads them in full before accepting.'
            }
            error={form.errorFor('agreement-terms')}
          >
            <Textarea
              rows={10}
              value={terms}
              onChange={(event) => {
                setTerms(event.currentTarget.value);
              }}
            />
          </FormField>
          {!signing.alone && (
            <SignaturesBox
              hint="At the grantee's organisation. Each signs in to the portal as themselves."
              error={form.errorFor(SIGNATURES_BOX)}
              value={signatures}
              onChange={setSignatures}
            />
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              onClick={() => {
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Save the terms
            </Button>
          </div>
        </form>
      );
    }
    if (agreement === null) {
      return (
        <>
          <p className="text-body text-muted">
            {award.released
              ? 'No agreement yet. Without one, the payments go ahead as scheduled.'
              : 'No agreement yet. Without one, the payments go ahead as scheduled once the decision is released.'}
            {!signing.alone &&
              signing.usual > 1 &&
              ` You usually ask ${String(signing.usual)} people to sign one, so you are asked before a payment goes.`}
          </p>
          {canChange && !closed && (
            <div>
              <Button
                onClick={() => {
                  write(award.standardTerms);
                }}
              >
                Write the agreement
              </Button>
            </div>
          )}
        </>
      );
    }
    return (
      <>
        <p className="flex flex-wrap items-center gap-2 text-body text-ink">
          <Tag tone={agreement.state === 'accepted' ? 'success' : 'info'}>
            {agreementStates[agreement.state]}
          </Tag>
          {agreement.state === 'offered' && (
            <span>
              Offered on <DayOf at={agreement.offeredAt} />
            </span>
          )}
          {agreement.state === 'accepted' && (
            <span>
              Accepted on <DayOf at={agreement.acceptedAt} />
            </span>
          )}
        </p>
        <div className="whitespace-pre-line rounded border border-divider p-4 text-body text-ink">
          {agreement.terms}
        </div>
        <Signatures agreement={agreement} signing={signing} currency={award.currency} />
        {agreement.state === 'offered' && (
          <p className="text-sm text-muted">
            {agreement.signaturesNeeded === 1
              ? 'No payment goes to Payments until the grantee accepts.'
              : 'No payment goes to Payments until everybody it needs has signed.'}
          </p>
        )}
        {canChange && !closed && agreement.state !== 'accepted' && (
          <div className="flex flex-wrap gap-2">
            {agreement.state === 'draft' && (
              <>
                <Button
                  onClick={() => {
                    write(agreement.terms);
                  }}
                >
                  Change the terms
                </Button>
                <Button
                  variant="primary"
                  aria-disabled={!award.released || undefined}
                  onClick={() =>
                    void outcome
                      .run(
                        () => offerTheAgreement(submissionId),
                        agreement.signaturesNeeded === 1
                          ? 'Agreement offered. The grantee can accept it in the portal.'
                          : 'Agreement offered. The grantee can sign it in the portal.',
                      )
                      .then(showing(setAward))
                  }
                >
                  Offer to the grantee
                </Button>
              </>
            )}
            {agreement.state === 'offered' && (
              <Button
                onClick={() =>
                  void outcome
                    .run(
                      () => takeBackTheAgreement(submissionId),
                      agreement.signatures.length === 0
                        ? 'Offer taken back. You can change the terms.'
                        : 'Offer taken back, with the signatures given to it. You can change the terms.',
                    )
                    .then(showing(setAward))
                }
              >
                Take back the offer
              </Button>
            )}
          </div>
        )}
        {agreement.state === 'draft' && !award.released && (
          <p className="text-sm text-muted">You can offer it once the decision is released.</p>
        )}
      </>
    );
  })();

  return (
    <Panel title={words('award.agreement')}>
      <div className="flex flex-col gap-4">
        {outcome.messages}
        {body}
      </div>
    </Panel>
  );
}

interface ConditionDraft {
  key: string;
  id?: string;
  title: string;
  /** '' for every instalment. */
  paymentId: string;
  /** '' for a condition staff decide themselves. */
  reportId: string;
}

const conditionBox = (index: number, box: string) => `condition-${String(index)}-${box}`;

function conditionBoxFor(field: string): string {
  const [, index, box = 'title'] = /^body\.conditions\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return index === undefined ? 'add-condition' : conditionBox(Number(index), box);
}

function ConditionsPanel({ submissionId, award, schedule, setAward }: PanelProps) {
  const words = useWording();
  const canChange = useCan('grants.decisions.record');
  const [drafts, setDrafts] = useState<ConditionDraft[] | null>(null);
  const opened = useOpened({ updatedAt: award.changed?.conditions ?? null });
  const nextKey = useRef(0);
  const outcome = useOutcome();
  const closed = award.closeout !== null;
  const metBy = (reportId: string | null) => {
    if (reportId === null) return 'Staff marking it met';
    const report = award.reports.find(({ id }) => id === reportId);
    return report === undefined ? 'A report no longer owed' : `Accepting ${report.title}`;
  };
  const instalment = (paymentId: string | null) => {
    if (paymentId === null) return 'Every payment';
    const index = schedule.payments.findIndex((payment) => payment.id === paymentId);
    const payment = schedule.payments[index];
    return payment === undefined
      ? 'A payment no longer scheduled'
      : `Payment ${String(index + 1)}, ${pounds(payment.amountMinor, award.currency)} due ${formatDate(payment.dueOn)}`;
  };
  const form = useSubmit(
    [
      ...(drafts ?? []).flatMap((_, index) => [
        conditionBox(index, 'title'),
        conditionBox(index, 'paymentId'),
        conditionBox(index, 'reportId'),
      ]),
      'add-condition',
    ],
    naming(conditionBoxFor, async () => {
      const conditions = (drafts ?? []).map((draft) => ({
        ...(draft.id === undefined ? {} : { id: draft.id }),
        title: draft.title,
        paymentId: draft.paymentId === '' ? null : draft.paymentId,
        reportId: draft.reportId === '' ? null : draft.reportId,
      }));
      setAward(await opened((options) => saveConditions(submissionId, { conditions }, options)));
      setDrafts(null);
    }),
  );

  const columns: readonly Column<Condition>[] = [
    { key: 'title', header: 'Condition', rowHeader: true, cell: (condition) => condition.title },
    { key: 'holds', header: 'Holds back', cell: (condition) => instalment(condition.paymentId) },
    {
      key: 'met',
      header: 'Met by',
      cell: (condition) => metBy(condition.reportId),
    },
    {
      key: 'state',
      header: 'State',
      cell: (condition) => (
        <span className="flex flex-col items-start gap-2">
          <Tag tone={condition.state === 'open' ? 'warning' : 'success'}>
            {conditionStates[condition.state]}
          </Tag>
          {canChange && !closed && (
            <span className="flex flex-wrap gap-2">
              {condition.state === 'open' ? (
                <>
                  <Button onClick={() => void decide(condition, 'met')}>
                    Mark met<span className="sr-only">: {condition.title}</span>
                  </Button>
                  <Button onClick={() => void decide(condition, 'waived')}>
                    Waive<span className="sr-only">: {condition.title}</span>
                  </Button>
                </>
              ) : (
                <Button
                  onClick={() =>
                    void outcome
                      .run(
                        () => reopenTheCondition(submissionId, condition.id),
                        'Condition reopened.',
                      )
                      .then(showing(setAward))
                  }
                >
                  Reopen<span className="sr-only">: {condition.title}</span>
                </Button>
              )}
            </span>
          )}
        </span>
      ),
    },
  ];

  async function decide(condition: Condition, how: 'met' | 'waived') {
    const next = await outcome.run(
      () => decideTheCondition(submissionId, condition.id, { outcome: how }),
      how === 'met' ? 'Condition marked met.' : 'Condition waived.',
    );
    if (next !== null) setAward(next);
  }

  function edit(key: string, patch: Partial<ConditionDraft>) {
    setDrafts((current) =>
      (current ?? []).map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)),
    );
  }

  if (drafts !== null) {
    return (
      <Panel title={words('award.conditions')}>
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <EndsSignatures signed={signedNow(award)} />
          {award.agreement?.state === 'accepted' && (
            <Notice title="The grantee has accepted the agreement with these conditions">
              If you change them, we tell the people on the application, and you both go on seeing
              what was signed.
            </Notice>
          )}
          {drafts.length === 0 ? (
            <p className="text-body text-muted">No conditions. Add one for each.</p>
          ) : (
            <ol
              role="list"
              className="flex flex-col divide-y divide-divider border-y border-divider"
            >
              {drafts.map((draft, index) => {
                const which = `condition ${String(index + 1)}`;
                return (
                  <li key={draft.key} className="flex flex-col gap-3 py-4">
                    <h3 className="text-body font-semibold text-ink">Condition {index + 1}</h3>
                    <FormField
                      id={conditionBox(index, 'title')}
                      label={
                        <>
                          What must happen<span className="sr-only"> for {which}</span>
                        </>
                      }
                      error={form.errorFor(conditionBox(index, 'title'))}
                    >
                      <Input
                        value={draft.title}
                        autoComplete="off"
                        onChange={(event) => {
                          edit(draft.key, { title: event.currentTarget.value });
                        }}
                      />
                    </FormField>
                    <FormField
                      id={conditionBox(index, 'paymentId')}
                      label={
                        <>
                          Payment it holds back<span className="sr-only"> for {which}</span>
                        </>
                      }
                      error={form.errorFor(conditionBox(index, 'paymentId'))}
                    >
                      <Select
                        value={draft.paymentId}
                        onChange={(event) => {
                          edit(draft.key, { paymentId: event.currentTarget.value });
                        }}
                      >
                        <option value="">Every payment</option>
                        {schedule.payments.map((payment) => (
                          <option key={payment.id} value={payment.id}>
                            {instalment(payment.id)}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField
                      id={conditionBox(index, 'reportId')}
                      label={
                        <>
                          Met when<span className="sr-only"> for {which}</span>
                        </>
                      }
                      hint="Accepting a progress report can meet it for you, so the payment can go once the report is in."
                      error={form.errorFor(conditionBox(index, 'reportId'))}
                    >
                      <Select
                        value={draft.reportId}
                        onChange={(event) => {
                          edit(draft.key, { reportId: event.currentTarget.value });
                        }}
                      >
                        <option value="">Staff mark it met</option>
                        {award.reports.map((report) => (
                          <option key={report.id} value={report.id}>
                            {`${report.title} is accepted (due ${formatDate(report.dueOn)})`}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <div>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setDrafts(drafts.filter((other) => other.key !== draft.key));
                        }}
                      >
                        Remove<span className="sr-only"> {which}</span>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div>
            <Button
              id="add-condition"
              aria-disabled={drafts.length >= MAX_CONDITIONS || undefined}
              onClick={() => {
                if (drafts.length >= MAX_CONDITIONS) return;
                nextKey.current += 1;
                setDrafts([
                  ...drafts,
                  {
                    key: `new-${String(nextKey.current)}`,
                    title: '',
                    paymentId: '',
                    reportId: '',
                  },
                ]);
              }}
            >
              Add a condition
            </Button>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              onClick={() => {
                setDrafts(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Save the conditions
            </Button>
          </div>
        </form>
      </Panel>
    );
  }

  return (
    <Panel title={words('award.conditions')}>
      <div className="flex flex-col gap-4">
        <p className="-mt-2 text-sm text-muted">
          A condition holds back one payment, or every payment, until you mark it met or waive it,
          or until the progress report it waits for is accepted.
        </p>
        {outcome.messages}
        {award.conditions.length === 0 ? (
          <p className="text-body text-muted">No conditions.</p>
        ) : (
          <DataTable
            caption={words('award.conditions')}
            captionHidden
            columns={columns}
            rows={award.conditions}
            rowKey={(condition) => condition.id}
          />
        )}
        {canChange && !closed && (
          <div>
            <Button
              onClick={() => {
                outcome.clear();
                opened.again({ updatedAt: award.changed?.conditions ?? null });
                setDrafts(
                  award.conditions.map((condition) => ({
                    key: condition.id,
                    id: condition.id,
                    title: condition.title,
                    paymentId: condition.paymentId ?? '',
                    reportId: condition.reportId ?? '',
                  })),
                );
              }}
            >
              {award.conditions.length === 0 ? 'Add conditions' : 'Change the conditions'}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

const reasonOptions = rejectionReasons.map((code) => ({
  value: code,
  label: rejectionReasonLabels[code],
}));

/** Each limit a variation goes past, for whoever approves it (#1074). Only the last stops anybody. */
const pastWords = (
  { maximumMinor, budget, authority }: NonNullable<Variation['past']>,
  awardMinor: number,
  currency: string,
): readonly string[] => [
  ...(maximumMinor === null
    ? []
    : [`The largest award in this round is ${pounds(maximumMinor, currency)}.`]),
  ...(budget === null
    ? []
    : [
        `The round’s awards would come to ${pounds(budget.awardedMinor, currency)}, and its budget is ${pounds(budget.budgetMinor, currency)}.`,
      ]),
  ...(authority
    ? [
        `Your delegated authority does not let you approve an award of ${pounds(awardMinor, currency)} alone.`,
      ]
    : []),
];

function VariationRow({
  submissionId,
  variation,
  setAward,
  outcome,
  currency,
}: {
  submissionId: string;
  variation: Variation;
  /** The award's currency (#144). */
  currency: string;
  setAward: (award: Award) => void;
  outcome: ReturnType<typeof useOutcome>;
}) {
  const words = useWording();
  const canApprove = useCan('grants.variations.approve');
  const canExceed = useCan('grants.variations.exceed');
  const canChange = useCan('grants.decisions.record');
  const stepUp = useStepUp();
  const [reason, setReason] = useState<RejectionReason | ''>('');
  const decidable =
    canApprove && variation.status === 'waiting' && variation.approval?.canDecide === true;
  const unchanged =
    variation.dates === null ? 'The award is unchanged.' : 'The dates are unchanged.';
  const act = (action: 'approve' | 'withdraw' | 'apply', done: string) =>
    void outcome
      .run(() => stepUp.run(() => actOnVariation(submissionId, variation.id, action)), done)
      .then(showing(setAward));

  return (
    <li className="flex flex-col gap-3 py-4">
      <h3 className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
        {words(variationKinds[variation.kind].word)}:{' '}
        {variation.dates !== null
          ? newDatesWords(variation.dates)
          : variation.kind === 'move'
            ? `the award stays ${pounds(variation.awardAfterMinor, currency)}`
            : variation.kind === 'writeback'
              ? `${pounds(variation.awardBeforeMinor - variation.awardAfterMinor, currency)} written back, leaving ${pounds(variation.awardAfterMinor, currency)}`
              : `${pounds(variation.awardBeforeMinor, currency)} to ${pounds(variation.awardAfterMinor, currency)}`}
        <Tag
          tone={
            variation.status === 'applied'
              ? 'success'
              : variation.status === 'rejected' || variation.status === 'withdrawn'
                ? 'neutral'
                : 'warning'
          }
        >
          {variationStatuses[variation.status]}
        </Tag>
      </h3>
      <LongText lines={4} label="the reason" className="text-body text-ink">
        {variation.reason}
      </LongText>
      <p className="text-sm text-muted">
        Asked for on <DayOf at={variation.createdAt} />
        {variation.dates === null
          ? `, leaving ${String(variation.payments.length)} ${variation.payments.length === 1 ? 'payment' : 'payments'}.`
          : '. The award and its payments stay as they are.'}
        {variation.approval !== null &&
          variation.status === 'waiting' &&
          ` ${String(variation.approval.approvals)} of ${String(variation.approval.requiredApprovals)} approvals.`}
      </p>
      {variation.status === 'waiting' && variation.payments.length > 0 && (
        <div>
          <h4 className="text-sm font-semibold text-ink">Payments as they would be</h4>
          <ul className="text-sm text-ink">
            {variation.payments.map((payment, index) => (
              <li key={index}>
                {pounds(payment.amountMinor, currency)} due {formatDate(payment.dueOn)}
                {payment.paidOn !== null && `, recorded as paid on ${formatDate(payment.paidOn)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {variation.past !== undefined && (
        <Notice tone="warning" title="This goes past what an award is usually held to">
          <ul className="flex flex-col gap-1">
            {pastWords(variation.past, variation.awardAfterMinor, currency).map((words) => (
              <li key={words}>{words}</li>
            ))}
          </ul>
        </Notice>
      )}
      {canApprove &&
        variation.status === 'waiting' &&
        variation.approval?.needsAuthority === true && (
          <p className="text-body text-muted">
            This needs the approval of someone who holds the delegated authority for the amount,
            which you do not.
          </p>
        )}
      {decidable && (
        <div className="flex flex-col gap-3">
          {variation.past?.authority === true && !canExceed ? (
            <p className="text-body text-ink">
              You cannot approve this. Ask an administrator who can approve variations, or someone
              whose authority covers it.
            </p>
          ) : (
            <div>
              <Button
                variant="primary"
                onClick={() => {
                  act('approve', 'Your approval is recorded.');
                }}
              >
                Approve this variation
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <FormField id={`reject-${variation.id}`} label="Or reject it, with a reason">
              <Select
                value={reason}
                onChange={(event) => {
                  const code = rejectionReasons.find((c) => c === event.currentTarget.value);
                  setReason(code ?? '');
                }}
              >
                <option value="">Choose a reason</option>
                {reasonOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>
            <Button
              aria-disabled={reason === '' || undefined}
              onClick={() => {
                if (reason === '') return;
                void outcome
                  .run(
                    () => stepUp.run(() => rejectTheVariation(submissionId, variation.id, reason)),
                    `Variation rejected. ${unchanged}`,
                  )
                  .then(showing(setAward));
              }}
            >
              Reject this variation
            </Button>
          </div>
        </div>
      )}
      {!decidable && variation.status === 'waiting' && (
        <p className="text-sm text-muted">
          {variation.mine
            ? 'Someone else approves it: you asked for it.'
            : 'It is waiting for its approvers.'}
        </p>
      )}
      {canChange && variation.mine && (
        <div className="flex flex-wrap gap-2">
          {variation.status === 'waiting' && (
            <Button
              variant="quiet"
              onClick={() => {
                act('withdraw', `Variation withdrawn. ${unchanged}`);
              }}
            >
              Withdraw it
            </Button>
          )}
          {variation.status === 'approved' && (
            <Button
              variant="primary"
              onClick={() => {
                act(
                  'apply',
                  variation.dates === null
                    ? 'Variation applied. The award and payments have changed.'
                    : 'Variation applied. The grant has its new dates.',
                );
              }}
            >
              Apply it
            </Button>
          )}
        </div>
      )}
      {stepUp.dialog}
    </li>
  );
}

function VariationsPanel({
  submissionId,
  award,
  schedule,
  setAward,
  onSchedule,
}: PanelProps & { onSchedule: () => void }) {
  const words = useWording();
  const canChange = useCan('grants.decisions.record');
  const [asking, setAsking] = useState(false);
  const [kind, setKind] = useState<MoneyVariationKind>('change');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState<unknown>(moneyOf(award.awardMinor, award.currency));
  const outcome = useOutcome();
  const agreed = award.agreement?.state === 'accepted';
  // New dates wait on their own, so they hold up no change of the money.
  const waiting = award.variations.some(
    (variation) =>
      variation.dates === null &&
      (variation.status === 'waiting' || variation.status === 'approved'),
  );
  if (!agreed && award.variations.length === 0) return null;

  const settle = (next: Award) => {
    setAward(next);
    onSchedule();
  };

  if (asking) {
    return (
      <Panel title={words('award.variation')}>
        <ScheduleEditor
          schedule={schedule}
          submit="Ask for approval"
          leadBoxes={VARIATION_BOXES}
          rename={variationBoxFor}
          lead={(errorFor) => (
            <>
              <RadioGroup
                legend="What the variation does"
                name="variation-kind"
                value={kind}
                onValueChange={(value) => {
                  const next = moneyVariationKinds.find((key) => key === value);
                  if (next === undefined) return;
                  setKind(next);
                  if (next === 'move') setAmount(moneyOf(award.awardMinor, award.currency));
                }}
                options={moneyVariationKinds.map((key) => ({
                  value: key,
                  label: words(variationKinds[key].word),
                  hint: variationKinds[key].about,
                }))}
              />
              <FormField
                id="variation-reason"
                label={kind === 'change' ? 'Why the award is changing' : 'Why'}
                hint="Approvers read this. Say what changed and what the grantee asked for."
                error={errorFor('variation-reason')}
              >
                <Textarea
                  rows={4}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.currentTarget.value);
                  }}
                />
              </FormField>
              {kind === 'move' ? (
                <p className="text-body text-ink">
                  The award stays {pounds(award.awardMinor, award.currency)}.
                </p>
              ) : (
                <FormField
                  id="variation-award"
                  label={
                    kind === 'writeback'
                      ? 'The award after the writeback'
                      : 'The award after the change'
                  }
                  hint={
                    kind === 'writeback'
                      ? `It is ${pounds(award.awardMinor, award.currency)} now. Lower the payments not yet sent to match.`
                      : `It is ${pounds(award.awardMinor, award.currency)} now.`
                  }
                  error={errorFor('variation-award')}
                  className="w-56"
                >
                  <CurrencyInput currency={award.currency} value={amount} onChange={setAmount} />
                </FormField>
              )}
              <p className="text-body text-ink">The payments after the change:</p>
            </>
          )}
          save={async (drafts) => {
            const next = await askForVariation(
              submissionId,
              variationBody(
                reason,
                kind === 'move' ? moneyOf(award.awardMinor, award.currency) : amount,
                drafts,
                kind,
              ),
            );
            setAsking(false);
            settle(next);
          }}
          onCancel={() => {
            setAsking(false);
          }}
        />
      </Panel>
    );
  }

  return (
    <Panel title={words('award.variation')}>
      <div className="flex flex-col gap-4">
        <p className="-mt-2 text-sm text-muted">
          Once the grantee has accepted the agreement, the award and its payments change only
          through a variation, which someone else approves: a change of the award, money moved
          between payments, or a writeback of money the grantee will not need. New start and end
          dates are asked for on the grant’s own page, and are approved here.
        </p>
        {outcome.messages}
        {award.variations.length === 0 ? (
          <p className="text-body text-muted">No variations.</p>
        ) : (
          <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
            {award.variations.map((variation) => (
              <VariationRow
                key={variation.id}
                submissionId={submissionId}
                variation={variation}
                currency={award.currency}
                setAward={settle}
                outcome={outcome}
              />
            ))}
          </ol>
        )}
        {canChange && agreed && award.closeout === null && !waiting && (
          <div>
            <Button
              onClick={() => {
                outcome.clear();
                setKind('change');
                setReason('');
                setAmount(moneyOf(award.awardMinor, award.currency));
                setAsking(true);
              }}
            >
              Ask for a variation
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

function CloseoutPanel({
  submissionId,
  award,
  setAward,
  onSchedule,
}: PanelProps & { onSchedule: () => void }) {
  const words = useWording();
  const canChange = useCan('grants.decisions.record');
  const [closing, setClosing] = useState(false);
  const [underspend, setUnderspend] = useState<unknown>(
    moneyOf(award.budgetUnderspendMinor, award.currency),
  );
  const [note, setNote] = useState('');
  const form = useSubmit(
    ['closeout-underspend', 'closeout-note'],
    naming(
      (field) => (topField(field) === 'note' ? 'closeout-note' : 'closeout-underspend'),
      async () => {
        const amountMinor =
          typeof underspend === 'object' && underspend !== null && 'amountMinor' in underspend
            ? Number(underspend.amountMinor)
            : underspend === null
              ? 0
              : Number.NaN;
        setAward(await closeTheAward(submissionId, { underspendMinor: amountMinor, note }));
        setClosing(false);
        onSchedule();
      },
    ),
  );

  if (award.awardMinor === null || !award.released) return null;
  const closeout = award.closeout;
  const { visitFollowUps } = award;

  return (
    <Panel title={words('award.closeout')}>
      <div className="flex flex-col gap-4">
        {closeout === null && visitFollowUps > 0 && (
          <Notice
            tone="warning"
            title={
              visitFollowUps === 1
                ? 'A follow-up from a visit has not been done'
                : `${String(visitFollowUps)} follow-ups from visits have not been done`
            }
          >
            You can still close the award. Check with whoever made the visit first.
          </Notice>
        )}
        {closeout !== null ? (
          <>
            <p className="text-body text-ink">
              Closed on <DayOf at={closeout.closedAt} />.
            </p>
            <Stats
              label="Closeout"
              items={[
                { label: 'Award', value: pounds(closeout.awardMinor, award.currency) },
                { label: 'Paid', value: pounds(closeout.paidMinor, award.currency) },
                { label: 'Released', value: pounds(closeout.releasedMinor, award.currency) },
                {
                  label: 'Underspend reported',
                  value: pounds(closeout.underspendMinor, award.currency),
                },
              ]}
            />
            {closeout.note !== '' && (
              <LongText lines={6} label="the closing note" className="text-body text-ink">
                {closeout.note}
              </LongText>
            )}
          </>
        ) : closing ? (
          <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
            <ErrorSummary key={form.attempt} errors={form.errors} />
            <p className="text-body text-ink">
              Closing removes the payments not yet made and releases{' '}
              {pounds(award.awardMinor - award.paidMinor, award.currency)} from your commitments.
              Nothing about the award changes after.
            </p>
            <FormField
              id="closeout-underspend"
              label="Underspend the grantee reported"
              hint="What they did not spend of what was paid. The budget shows this from its actual spend."
              error={form.errorFor('closeout-underspend')}
              className="w-56"
            >
              <CurrencyInput
                currency={award.currency}
                value={underspend}
                onChange={setUnderspend}
              />
            </FormField>
            <FormField
              id="closeout-note"
              label="Note (optional)"
              error={form.errorFor('closeout-note')}
            >
              <Textarea
                rows={3}
                value={note}
                onChange={(event) => {
                  setNote(event.currentTarget.value);
                }}
              />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                onClick={() => {
                  setClosing(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
                Close the award
              </Button>
            </div>
          </form>
        ) : (
          <>
            <Stats
              label="Award so far"
              items={[
                { label: 'Award', value: pounds(award.awardMinor, award.currency) },
                { label: 'Paid', value: pounds(award.paidMinor, award.currency) },
              ]}
            />
            {award.closeBlockers.length > 0 ? (
              <>
                <p className="text-body text-ink">It cannot be closed yet:</p>
                <ul className="list-disc pl-6 text-body text-ink">
                  {award.closeBlockers.map((blocker) => (
                    <li key={blocker}>{closeBlockers[blocker]}</li>
                  ))}
                </ul>
              </>
            ) : (
              canChange && (
                <div>
                  <Button
                    onClick={() => {
                      setUnderspend(moneyOf(award.budgetUnderspendMinor, award.currency));
                      setNote('');
                      setClosing(true);
                    }}
                  >
                    Close the award
                  </Button>
                </div>
              )
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

/**
 * An award's agreement, conditions, variations and closeout. `onSchedule`
 * is told when a change here changes the payment schedule.
 */
export function AwardSection({
  submissionId,
  onSchedule,
  onChanged,
  onSigned,
}: {
  submissionId: string;
  onSchedule: () => void;
  /** Told when anything else about the award changes, since a payment may wait on it. */
  onChanged: () => void;
  /** Told how many signatures a change to the grant would end now. */
  onSigned: (signed: number) => void;
}) {
  const { state, retry } = useLoad(loadBoth, submissionId);
  return (
    <WhenLoaded state={state} label="Loading the award" retry={retry}>
      {(loaded) => (
        <AwardPanels
          submissionId={submissionId}
          loaded={loaded}
          onSchedule={onSchedule}
          onChanged={onChanged}
          onSigned={onSigned}
        />
      )}
    </WhenLoaded>
  );
}

function AwardPanels({
  submissionId,
  loaded,
  onSchedule,
  onChanged,
  onSigned,
}: {
  submissionId: string;
  loaded: Loaded;
  onSchedule: () => void;
  onChanged: () => void;
  onSigned: (signed: number) => void;
}) {
  const [award, setShown] = useState(loaded.award);
  const [schedule, setSchedule] = useState(loaded.schedule);
  /** Shows the award as the API gave it back, and reads its payments again, which a change may move. */
  const setAward = (next: Award) => {
    setShown(next);
    void loadPayments(submissionId).then(setSchedule, () => undefined);
    onChanged();
  };
  const signed = signedNow(award);
  useEffect(() => {
    onSigned(signed);
  }, [onSigned, signed]);
  // The payments panel already says there is no award yet.
  if (award.awardMinor === null) return null;
  const props = { submissionId, award, schedule, setAward };
  return (
    <>
      <AgreementPanel {...props} />
      <ConditionsPanel {...props} />
      <VariationsPanel {...props} onSchedule={onSchedule} />
      <RepaymentsPanel submissionId={submissionId} award={award} setAward={setAward} />
      <CloseoutPanel {...props} onSchedule={onSchedule} />
      <FinanceReferencePanel submissionId={submissionId} award={award} setAward={setAward} />
    </>
  );
}
