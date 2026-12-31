// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many people must approve each approval step, as the organisation sets
// it (ADR 0038, ADR 0052). Each tool ships its steps with a number and the
// fewest it allows; the organisation picks any number from there up. A change
// is the workflow's next version, needs a recent sign-in, and applies to
// requests made from then on.

import { formatNumber, messages } from '@pixel-scientists/domain/platform';
import { readApprovalSettings, setApprovers } from '@pixel-scientists/domain/workflow';
import type { ApprovalSettings, ApprovalStepSetting } from '@pixel-scientists/domain/workflow';
import { PAYMENT_RUN_STEP, PAYMENT_RUN_WORKFLOW } from '@pixel-scientists/finance/contracts';
import { Button, FormField, Select, asProblem, SaidNotice } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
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

function StepRow({
  workflow,
  step,
  pending,
  save,
}: {
  workflow: string;
  step: ApprovalStepSetting;
  pending: boolean;
  save: (approvers: number) => void;
}) {
  const id = `${workflow}.${step.id}`;
  const [chosen, setChosen] = useState(step.approvers);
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
          hint={`${id === PAYMENT_RUN ? PAYMENT_RUN_HINT : ''}Needs ${people(step.approvers)} now. It came set to ${String(step.shippedApprovers)}, and the fewest allowed is ${String(step.minApprovers)}.`}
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
      </form>
    </li>
  );
}

function Steps({ initial }: { initial: ApprovalSettings }) {
  const [settings, setSettings] = useState(initial);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const stepUp = useStepUp();

  async function save(key: string, step: ApprovalStepSetting, approvers: number) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    setDone('');
    try {
      const answer = await stepUp.run(() =>
        callApi(setApprovers, { body: { key, stepId: step.id, approvers } }),
      );
      if (answer !== null) {
        setSettings(answer);
        setDone(`Saved. “${step.label}” now needs ${people(approvers)}.`);
      }
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? messages.serviceFailed);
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
              pending={pending}
              save={(approvers) => {
                void save(workflow.key, step, approvers);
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

const loadSettings = () => callApi(readApprovalSettings, {});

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
