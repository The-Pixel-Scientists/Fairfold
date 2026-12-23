// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { asProblem, FormField, Select, useLoad } from '@pixel-scientists/ui';
import { useState } from 'react';

import { getFormWatch, setFormWatch, watchChoices } from '../../contracts/index.ts';
import type { WatchChoice } from '../../contracts/index.ts';
import { watchWords } from '../words.ts';

const load = async (formId: string) => (await call(getFormWatch, { params: { formId } })).howOften;

function Choice({ formId, initial }: { formId: string; initial: WatchChoice }) {
  const [howOften, setHowOften] = useState(initial);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');

  async function choose(next: WatchChoice) {
    const before = howOften;
    setHowOften(next);
    setSaid('');
    setProblem('');
    try {
      await call(setFormWatch, { params: { formId }, body: { howOften: next } });
      setSaid('Saved.');
    } catch (error) {
      setHowOften(before);
      setProblem(asProblem(error)?.detail ?? 'We could not save that. Try again.');
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-3">
      <FormField
        label="Email me about new responses"
        hint="Only you. The email says how many came in, never what they say."
        error={problem === '' ? undefined : problem}
        className="max-w-md"
      >
        <Select
          value={howOften}
          onChange={(event) => void choose(event.target.value as WatchChoice)}
        >
          {watchChoices.map((choice) => (
            <option key={choice} value={choice}>
              {watchWords[choice]}
            </option>
          ))}
        </Select>
      </FormField>
      <p role="status" className="min-h-target py-2 text-body text-muted">
        {said}
      </p>
    </div>
  );
}

/** Whether the person reading is emailed about this form. It is theirs alone, so a failure to read it hides only itself. */
export function Watch({ formId }: { formId: string }) {
  const { state } = useLoad(load, formId);
  return state.status === 'ready' ? <Choice formId={formId} initial={state.value} /> : null;
}
