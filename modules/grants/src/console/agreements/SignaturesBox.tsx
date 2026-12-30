// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The box that says how many people sign an agreement (ADR 0121), on the
// organisation's own page and on each agreement.

import { FormField, Input } from '@pixel-scientists/ui';

import { MAX_SIGNATURES } from '../../contracts/index.ts';

export const SIGNATURES_BOX = 'signatures-needed';

/** What the box holds as a number; one that is not a whole number is refused by the contract. */
export const signaturesIn = (typed: string): number =>
  /^\d{1,3}$/.test(typed.trim()) ? Number(typed.trim()) : 0;

export function SignaturesBox({
  hint,
  error,
  value,
  onChange,
}: {
  hint: string;
  error: string | undefined;
  value: string;
  onChange: (typed: string) => void;
}) {
  return (
    <FormField
      id={SIGNATURES_BOX}
      label="How many people sign it"
      hint={`${hint} Between 1 and ${String(MAX_SIGNATURES)}.`}
      error={error}
      className="w-full max-w-sm"
    >
      <Input
        inputMode="numeric"
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    </FormField>
  );
}
