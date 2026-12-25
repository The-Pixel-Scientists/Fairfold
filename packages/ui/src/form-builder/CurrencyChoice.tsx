// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The currency an amount is asked for in. The organisation's own comes first;
// a round or a project abroad may ask in any other.

import { currencies, currencyName, isCurrency } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';
import type { ReactNode } from 'react';

import { FormField, Select } from '../index.ts';
import { useBaseCurrency } from '../session/index.ts';

export function CurrencyChoice({
  id,
  label,
  value,
  fixed,
  hint,
  error,
  onChange,
}: {
  id: string;
  label: ReactNode;
  value: Currency;
  /** Why it cannot change, where it cannot. */
  fixed?: string | undefined;
  hint?: string | undefined;
  error: string | undefined;
  onChange: (currency: Currency) => void;
}) {
  const base = useBaseCurrency();
  if (fixed !== undefined) {
    return (
      <p className="text-body text-ink">
        {currencyName(value)}. {fixed}
      </p>
    );
  }
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      <Select
        value={value}
        onChange={(event) => {
          const code = event.currentTarget.value;
          if (isCurrency(code)) onChange(code);
        }}
      >
        <optgroup label="Your base currency">
          <option value={base}>{currencyName(base)}</option>
        </optgroup>
        <optgroup label="Other currencies">
          {currencies
            .filter((code) => code !== base)
            .map((code) => (
              <option key={code} value={code}>
                {currencyName(code)}
              </option>
            ))}
        </optgroup>
      </Select>
    </FormField>
  );
}
