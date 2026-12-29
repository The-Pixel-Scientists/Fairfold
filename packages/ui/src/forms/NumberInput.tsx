// SPDX-License-Identifier: AGPL-3.0-or-later

import { currencyWords, isCurrency } from '@pixel-scientists/domain/platform';
import { useId } from 'react';

import { cx } from '../cx.ts';
import { Input, useFormFieldControl } from '../FormField.tsx';

import { amountAnswer, amountText, currencySymbol, numberAnswer, numberText } from './numbers.ts';
import { useDraft } from './useDraft.ts';

interface InputProps {
  /** The answer: a number or an amount, or what was typed when it is neither. */
  value: unknown;
  onChange: (answer: unknown) => void;
  /** Added to the box's own classes, for a table cell that sets its own width and alignment. */
  className?: string;
}

/**
 * A number typed as text, not with the browser's spin box, which changes the
 * answer on a scroll and reads badly with a screen reader. Use it inside a
 * FormField.
 */
export function NumberInput({
  value,
  onChange,
  wholeNumber,
  className,
}: InputProps & { wholeNumber: boolean }) {
  const [text, setDraft] = useDraft(value, numberText);
  return (
    <Input
      value={text}
      inputMode={wholeNumber ? 'numeric' : 'decimal'}
      autoComplete="off"
      spellCheck={false}
      className={cx('max-w-48', className)}
      onChange={(event) => {
        const typed = event.currentTarget.value;
        const answer = numberAnswer(typed);
        setDraft(typed, answer);
        onChange(answer);
      }}
    />
  );
}

/**
 * An amount typed as text in major units, held in minor units: pounds as
 * pence, or the `currency` given (#144). The currency's sign is shown
 * beside the box and spoken as a description, and typing it is allowed. Use
 * it inside a FormField.
 */
export function CurrencyInput({
  value,
  onChange,
  className,
  currency: code = 'GBP',
  onBlur,
}: InputProps & { readonly currency?: string; readonly onBlur?: () => void }) {
  const currency = isCurrency(code) ? code : 'GBP';
  const [text, setDraft] = useDraft(value, amountText);
  const generatedId = useId();
  const field = useFormFieldControl();
  const unitId = `${field?.id ?? generatedId}-unit`;
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="text-body text-ink">
        {currencySymbol(currency)}
      </span>
      <Input
        value={text}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={unitId}
        className={cx('max-w-48', className)}
        onBlur={onBlur}
        onChange={(event) => {
          const typed = event.currentTarget.value;
          const answer = amountAnswer(typed, currency);
          setDraft(typed, answer);
          onChange(answer);
        }}
      />
      <span id={unitId} className="sr-only">
        Amount in {currencyWords(currency)}
      </span>
    </div>
  );
}
