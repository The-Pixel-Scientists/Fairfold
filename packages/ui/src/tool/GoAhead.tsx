// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';

import { Checkbox, Notice } from '../index.ts';
import type { UseSubmit } from '../index.ts';

/** The field the API names when something is worth stopping for but may still be done. */
export const GO_AHEAD = 'goAhead';

/**
 * The warning the API gave the first time, and a box to say "do it anyway".
 * Nothing shows until it has warned, and then it stays while the form is open.
 * The form's error summary says the warning the first time, so the box has no
 * need to say it again until that has gone.
 */
export function GoAhead({
  form,
  label,
  checked,
  onChange,
}: {
  /** Submits with `goAhead` among its fields. */
  form: Pick<UseSubmit, 'errorFor'>;
  /** What ticking it does, such as "Finish shortlisting anyway". */
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const error = form.errorFor(GO_AHEAD);
  const [warned, setWarned] = useState('');
  if (error !== undefined && error !== warned) setWarned(error);
  if (warned === '') return null;
  return (
    <Notice tone="warning" title="Before you go on">
      {error === undefined && <p>{warned}</p>}
      <Checkbox id={GO_AHEAD} label={label} checked={checked} onCheckedChange={onChange} />
    </Notice>
  );
}
