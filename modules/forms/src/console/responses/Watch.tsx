// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { asProblem, FormField, Select, useLoad } from '@pixel-scientists/ui';
import { hasChanged, orReadAgain } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { getFormWatch, setFormWatch, watchChoices } from '../../contracts/index.ts';
import type { FormWatch, WatchChoice } from '../../contracts/index.ts';
import { watchWords } from '../words.ts';

const load = (formId: string) => call(getFormWatch, { params: { formId } });

function Choice({ formId, loaded }: { formId: string; loaded: FormWatch }) {
  const [chosen, setChosen] = useState(loaded);
  const [howOften, setHowOften] = useState(loaded.howOften);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');

  async function choose(next: WatchChoice) {
    setHowOften(next);
    setSaid('');
    setProblem('');
    try {
      const choice = { params: { formId }, body: { howOften: next } };
      setChosen(
        await orReadAgain(call(setFormWatch, choice, { openedAt: chosen.updatedAt }), async () => {
          const now = await load(formId);
          setChosen(now);
          setHowOften(now.howOften);
        }),
      );
      setSaid('Saved.');
    } catch (error) {
      if (!hasChanged(error)) setHowOften(chosen.howOften);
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
  return state.status === 'ready' ? <Choice formId={formId} loaded={state.value} /> : null;
}
