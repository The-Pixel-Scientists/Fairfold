// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ErrorSummary,
  FormField,
  Input,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { SyntheticEvent } from 'react';

import { RETENTION_MONTHS, updateFormRetention } from '../../contracts/index.ts';
import type { FormRetention } from '../../contracts/index.ts';
import { monthsWords } from '../words.ts';
import { useStepUp } from './useStepUp.tsx';

const UNEXPECTED = 'Something went wrong. Try again.';

/**
 * The box that changes how long a form's responses are kept. The API asks
 * the member to confirm it is them first, and refuses anyone without
 * `forms.retention.manage`, so show it only to someone who holds that.
 */
export function Retention({
  form,
  opened,
  onChanged,
}: {
  form: Pick<FormRetention, 'id' | 'retentionMonths'>;
  /** Runs the save with when the page's copy of the form was last changed. */
  opened: ReturnType<typeof useOpened>;
  /** Called once a change is saved. */
  onChanged?: () => void;
}) {
  const [months, setMonths] = useState(String(form.retentionMonths));
  const [problem, setProblem] = useState({ message: '', count: 0 });
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const step = useStepUp();

  async function save(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setSaved('');
    try {
      const changed = await step.run(() =>
        opened((options) =>
          call(
            updateFormRetention,
            { params: { formId: form.id }, body: { retentionMonths: Number(months) } },
            options,
          ),
        ),
      );
      if (changed !== null) {
        setProblem(({ count }) => ({ message: '', count }));
        setSaved(`Responses are kept for ${monthsWords(changed.retentionMonths)}.`);
        onChanged?.();
      }
    } catch (error) {
      const found = asProblem(error);
      const message = found?.errors[0]?.message ?? found?.detail ?? UNEXPECTED;
      setProblem(({ count }) => ({ message, count: count + 1 }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="retention-heading" className="flex max-w-2xl flex-col gap-3">
      <h2 id="retention-heading" className="text-lg font-semibold tracking-tight text-ink">
        How long responses are kept
      </h2>
      <form noValidate onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
        <ErrorSummary
          key={problem.count}
          errors={
            problem.message === ''
              ? []
              : [{ fieldId: 'retention-months', message: problem.message }]
          }
        />
        <FormField
          label="Months to keep responses"
          hint={`From ${String(RETENTION_MONTHS.min)} to ${String(RETENTION_MONTHS.max)}. You confirm it is you before this changes.`}
          id="retention-months"
          error={problem.message}
        >
          <Input
            inputMode="numeric"
            className="max-w-32"
            value={months}
            onChange={(event) => {
              setMonths(event.target.value);
            }}
          />
        </FormField>
        <SaidNotice>{saved}</SaidNotice>
        <div>
          <Button type="submit" aria-disabled={busy || undefined}>
            Change retention
          </Button>
        </div>
      </form>
      {step.dialog}
    </section>
  );
}
