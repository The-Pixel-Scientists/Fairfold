// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many people must approve each approval step, as the organisation sets
// it (ADR 0038, ADR 0052). Each tool ships its steps with a number and the
// fewest it allows; the organisation picks any number from there up. A change
// is the workflow's next version, needs a recent sign-in, and applies to
// requests made from then on. Where a rule in Governance decides a step
// instead, the page says so and what it asks (#1154).

import { formatMoney, formatNumber, messages } from '@pixel-scientists/domain/platform';
import { readApprovalSettings, setApprovers } from '@pixel-scientists/domain/workflow';
import type {
  ApprovalSettings,
  ApprovalStepSetting,
  WorkflowSetting,
} from '@pixel-scientists/domain/workflow';
import { PAYMENT_RUN_STEP, PAYMENT_RUN_WORKFLOW } from '@pixel-scientists/finance/contracts';
import { Button, FormField, Link, Select, asProblem, SaidNotice } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { useMay } from '../../shell/onlyWhen.tsx';
import { useStepUp } from '../team/useStepUp.tsx';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

const people = (count: number) => `${formatNumber(count)} ${count === 1 ? 'person' : 'people'}`;

/** The step whose approvers must not all have approved the bank details it pays (ADR 0043). */
const PAYMENT_RUN = `${PAYMENT_RUN_WORKFLOW}.${PAYMENT_RUN_STEP}`;
const PAYMENT_RUN_HINT =
  'One of them must be someone who did not enter or approve the payees’ bank details. If the same 2 people approve both, the payment file cannot be released, so give at least 3 people a role that approves payments. ';

/** The numbers a step may take, fewest first. */
const choices = (step: ApprovalStepSetting): number[] =>
  Array.from(
    { length: step.maxApprovers - step.minApprovers + 1 },
    (_, index) => step.minApprovers + index,
  );

type Authority = NonNullable<ApprovalStepSetting['authority']>;

/** What the rules ask at each amount, a sentence each. */
function rulesWords({ bands, currency }: Authority): string {
  const last = bands.at(-1);
  if (last === undefined) return 'Every rule for it has ended, so nobody can approve it.';
  const money = (amountMinor: number) => formatMoney({ amountMinor, currency });
  const sentences = bands.map(({ upToMinor, approvers }, index) => {
    const before = bands[index - 1]?.upToMinor ?? null;
    const amount =
      upToMinor !== null
        ? `Up to ${money(upToMinor)}`
        : before !== null
          ? `Above ${money(before)}`
          : 'Whatever the amount';
    return approvers === null
      ? `${amount} it is a board’s decision, and the number here applies.`
      : `${amount} it needs ${people(approvers)}.`;
  });
  return [
    ...sentences,
    ...(last.upToMinor === null ? [] : [`Nobody can approve more than ${money(last.upToMinor)}.`]),
  ].join(' ');
}

/** That a rule in Governance decides, not the number above. */
function RulesNote({ authority }: { authority: Authority }) {
  const mayOpen = useMay('governance', 'governance.records.read');
  return (
    <p className="mt-2 text-body text-ink">
      Your delegated authority in Governance decides this, not the number here.{' '}
      {rulesWords(authority)}{' '}
      {mayOpen && <Link to="/governance/delegations">Open delegated authority</Link>}
    </p>
  );
}

/** That fewer people may approve than the number asks for, so nothing would ever be approved (#1161). */
function TooFewNote({ step, chosen }: { step: ApprovalStepSetting; chosen: number }) {
  const { holders } = step;
  const short = step.authority === undefined && holders !== undefined && chosen > holders;
  return (
    <div role="status">
      {short && (
        <p className="mt-2 text-body font-medium text-danger">
          {holders === 0
            ? 'Nobody has a role that lets them approve this, so nothing asked for can be approved.'
            : `Only ${people(holders)} ${holders === 1 ? 'has a role that lets them' : 'have a role that lets them'} approve this, so a request that needs ${people(chosen)} can never be approved.`}{' '}
          Give more people a role that can, or choose a smaller number. Whatever you choose, a
          request already waiting keeps the number it was asked under.
        </p>
      )}
    </div>
  );
}

function StepRow({
  workflow,
  step,
  asked,
  pending,
  save,
}: {
  workflow: string;
  step: ApprovalStepSetting;
  /** What they chose for it just before hearing that a colleague had changed it. */
  asked: number | undefined;
  pending: boolean;
  save: (approvers: number) => void;
}) {
  const id = `${workflow}.${step.id}`;
  const [chosen, setChosen] = useState(asked ?? step.approvers);
  return (
    <li className="py-3">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save(chosen);
        }}
      >
        {/* The hint runs the card's width; the choice of 1 to 5 needs no more than a short box. */}
        <FormField
          id={id}
          label={step.label}
          hint={`${id === PAYMENT_RUN ? PAYMENT_RUN_HINT : ''}${step.authority === undefined ? `Needs ${people(step.approvers)} now` : `Set to ${people(step.approvers)}`}. It came set to ${String(step.shippedApprovers)}, and the fewest allowed is ${String(step.minApprovers)}.`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <Select
              name={id}
              value={String(chosen)}
              className="max-w-48"
              onChange={(event) => {
                setChosen(Number(event.currentTarget.value));
              }}
            >
              {choices(step).map((count) => (
                <option key={count} value={count}>
                  {people(count)}
                </option>
              ))}
            </Select>
            <Button type="submit" aria-disabled={pending || undefined}>
              Save{' '}
              <span className="sr-only">
                how many people must approve: {step.label.toLowerCase()}
              </span>
            </Button>
          </div>
        </FormField>
        <TooFewNote step={step} chosen={chosen} />
        {step.authority !== undefined && <RulesNote authority={step.authority} />}
      </form>
    </li>
  );
}

const loadSettings = () => callApi(readApprovalSettings, {});

function Steps({ initial }: { initial: ApprovalSettings }) {
  const [settings, setSettings] = useState(initial);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const [refused, setRefused] = useState<{ row: string; approvers: number } | null>(null);
  const stepUp = useStepUp();

  async function save(workflow: WorkflowSetting, step: ApprovalStepSetting, approvers: number) {
    const { key, updatedAt } = workflow;
    if (pending) return;
    setPending(true);
    setProblem(null);
    setDone('');
    setRefused(null);
    try {
      const answer = await stepUp.run(() =>
        callApi(
          setApprovers,
          { body: { key, stepId: step.id, approvers } },
          updatedAt === undefined ? {} : { openedAt: updatedAt },
        ),
      );
      if (answer !== null) {
        setSettings(answer);
        setDone(
          step.authority === undefined
            ? `Saved. “${step.label}” now needs ${people(approvers)}.`
            : `Saved. “${step.label}” is set to ${people(approvers)}, but your delegated authority still decides it.`,
        );
      }
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? messages.serviceFailed);
      // Show the number as it is now beside the one they chose, which they can still save.
      if (hasChanged(error)) {
        const now = await loadSettings().catch(() => null);
        if (now !== null) {
          setRefused({ row: `${key}.${step.id}`, approvers });
          setSettings(now);
        }
      }
    } finally {
      setPending(false);
    }
  }

  const steps = settings.workflows.flatMap((workflow) =>
    workflow.steps.map((step) => ({ workflow, step })),
  );

  return (
    <SettingsCard title="How many people must approve">
      <p className="text-body text-muted">
        Whoever asks for an approval can never give it themselves, so one approver still means two
        people. A change applies to requests made from now on: anything already waiting keeps the
        number it was asked under. Who may approve is set by the roles you give each person.
      </p>
      {steps.length === 0 ? (
        <p className="text-body text-ink">
          None of the tools you have switched on asks for approvals.
        </p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-divider">
          {steps.map(({ workflow, step }) => (
            <StepRow
              key={`${workflow.key}.${step.id}.${String(step.approvers)}`}
              workflow={workflow.key}
              step={step}
              asked={refused?.row === `${workflow.key}.${step.id}` ? refused.approvers : undefined}
              pending={pending}
              save={(approvers) => {
                void save(workflow, step, approvers);
              }}
            />
          ))}
        </ul>
      )}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <SaidNotice>{done}</SaidNotice>
      {stepUp.dialog}
    </SettingsCard>
  );
}

function Approvals() {
  const { state, retry } = useLoad(loadSettings);
  return (
    <WhenLoaded state={state} label="Loading approvals" retry={retry}>
      {(settings) => <Steps initial={settings} />}
    </WhenLoaded>
  );
}

/** How many approvers each approval step needs at this organisation. */
export default function ApprovalsPage() {
  return (
    <SettingsFrame title="Approvals">
      <Approvals />
    </SettingsFrame>
  );
}
