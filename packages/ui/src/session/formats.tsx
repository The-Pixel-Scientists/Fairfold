// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Choosing whose number and date formats to use (ADR 0064): the options the
// funder's settings and a member's own choice share, and the member's form.

import {
  formatCountries,
  formatCountryIds,
  formatCountryOf,
  formatMoney,
  formatNumber,
  momentWords,
  type FormatCountry,
} from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { useSubmit } from '../auth/useSubmit.ts';
import { Button } from '../Button.tsx';
import { ErrorSummary } from '../ErrorSummary.tsx';
import { FormField, Select } from '../FormField.tsx';
import { useSession } from './SessionProvider.tsx';
import type { SessionData } from './types.ts';

const EXAMPLE = Date.UTC(2027, 3, 1, 16, 30);

/** What a country's formats look like: "25,000.50, £1,200, 1 April 2027 and 4:30pm". */
export function formatsExample(country: FormatCountry): string {
  const { day, time } = momentWords(EXAMPLE, 'UTC', country);
  const number = formatNumber(25_000.5, { minimumFractionDigits: 2 }, country);
  const money = formatMoney({ amountMinor: 120_000, currency: 'GBP' }, country);
  return `${number}; ${money}; ${day}; ${time}`;
}

/** The countries as options, for a Select. */
export const formatOptions = formatCountryIds.map((id) => (
  <option key={id} value={id}>
    {formatCountries[id].label}
  </option>
));

export interface FormatsFormProps {
  /** Keeps the choice, null to follow the funder, and gives the session it left. */
  save: (formats: FormatCountry | null) => Promise<SessionData>;
}

/** A member's own choice of formats, with what each looks like. Shown only where the session reports them. */
export function FormatsForm({ save }: FormatsFormProps) {
  const { state, setSession } = useSession();
  const formats = state.status === 'ready' ? state.session.formats : undefined;
  const funder =
    state.status === 'ready' ? (state.session.activeMembership?.tenant.name ?? '') : '';
  const [choice, setChoice] = useState<string>(formats?.own ?? '');
  const [done, setDone] = useState(false);
  const form = useSubmit(['formats'], async () => {
    setSession(await save(choice === '' ? null : formatCountryOf(choice)));
    setDone(true);
  });
  if (formats === undefined) return null;
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4 sm:max-w-md">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="formats"
        label="Number and date formats"
        hint={`Example: ${formatsExample(formatCountryOf(choice, formats.organisation))}`}
        error={form.errorFor('formats')}
      >
        <Select
          name="formats"
          value={choice}
          onChange={(event) => {
            setDone(false);
            setChoice(event.target.value);
          }}
        >
          <option value="">
            {`The same as ${funder} (${formatCountries[formats.organisation].label})`}
          </option>
          {formatOptions}
        </Select>
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" aria-disabled={form.pending || undefined}>
          Save formats
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done && 'Formats saved.'}
        </p>
      </div>
    </form>
  );
}
