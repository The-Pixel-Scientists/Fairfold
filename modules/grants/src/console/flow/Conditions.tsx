// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list of conditions that must all hold, each a sentence of three parts:
// what it reads, how it tests it, and what against. The parts offered suit
// one another: a drop-down question offers its own choices, an amount is
// entered in its currency's main unit and kept in its minor unit.

import { formatMoney, minorDigitsOf, type Currency } from '@pixel-scientists/domain/platform';
import { Button, FormField, Input, Select } from '@pixel-scientists/ui';

import { conditionTests, MAX_CONDITIONS, type FlowCondition } from '../../contracts/index.ts';
import {
  conditionFor,
  needsValue,
  readableKey,
  testsFor,
  withTest,
  type Readable,
} from './model.ts';

/** The readables in their groups, in the order first met. */
function grouped(readables: readonly Readable[]) {
  const groups = new Map<string, Readable[]>();
  for (const readable of readables) {
    groups.set(readable.group, [...(groups.get(readable.group) ?? []), readable]);
  }
  return [...groups.entries()];
}

/** The value box that suits what the condition reads. */
/** The currency's sign, as amounts show it: "£", "€", "JP¥". */
const signOf = (currency: Currency) =>
  formatMoney({ amountMinor: 0, currency }).replace(/[\d.,\s]/g, '');

export function ValueControl({
  kind,
  choices,
  currency = 'GBP',
  value,
  onChange,
  label: text,
  hideLabel = false,
}: {
  kind: Readable['kind'];
  choices: Readable['choices'];
  /** What an amount is in (#238). */
  currency?: Currency;
  value: FlowCondition['value'] | string[];
  onChange: (value: string | number | boolean) => void;
  label: string;
  hideLabel?: boolean;
}) {
  const label = hideLabel ? <span className="sr-only">{text}</span> : text;
  switch (kind) {
    case 'choice':
    case 'multi':
      return (
        <FormField label={label}>
          <Select
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => {
              onChange(event.currentTarget.value);
            }}
          >
            {choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </Select>
        </FormField>
      );
    case 'yes_no':
      return (
        <FormField label={label}>
          <Select
            value={value === false ? 'no' : 'yes'}
            onChange={(event) => {
              onChange(event.currentTarget.value === 'yes');
            }}
          >
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </FormField>
      );
    case 'money': {
      const scale = 10 ** minorDigitsOf(currency);
      const sign = signOf(currency);
      return (
        <FormField
          label={
            hideLabel ? (
              <span className="sr-only">{`${text} in ${currency}`}</span>
            ) : (
              `${text} (${sign})`
            )
          }
        >
          <div className="flex items-center gap-1.5">
            <span aria-hidden="true" className="text-muted">
              {sign}
            </span>
            <Input
              type="number"
              min={0}
              step={scale === 1 ? '1' : String(1 / scale)}
              inputMode="decimal"
              value={typeof value === 'number' ? value / scale : ''}
              onChange={(event) => {
                const major = Number.parseFloat(event.currentTarget.value);
                onChange(Number.isFinite(major) ? Math.max(0, Math.round(major * scale)) : 0);
              }}
            />
          </div>
        </FormField>
      );
    }
    case 'number':
      return (
        <FormField label={label}>
          <Input
            type="number"
            value={typeof value === 'number' ? value : ''}
            onChange={(event) => {
              const number = Number.parseFloat(event.currentTarget.value);
              onChange(Number.isFinite(number) ? number : 0);
            }}
          />
        </FormField>
      );
    case 'date':
      return (
        <FormField label={label}>
          <Input
            type="date"
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => {
              onChange(event.currentTarget.value);
            }}
          />
        </FormField>
      );
    case 'text':
      return (
        <FormField label={label}>
          <Input
            value={typeof value === 'string' ? value : ''}
            maxLength={200}
            onChange={(event) => {
              onChange(event.currentTarget.value);
            }}
          />
        </FormField>
      );
  }
}

export interface ConditionListProps {
  readonly conditions: readonly FlowCondition[];
  readonly onChange: (conditions: FlowCondition[]) => void;
  readonly readables: readonly Readable[];
  /** Names the list for screen readers and its add button, such as "the path's conditions". */
  readonly name: string;
  /** What the add button says, such as "Add a condition". */
  readonly add: string;
}

export function ConditionList({ conditions, onChange, readables, name, add }: ConditionListProps) {
  // Something that can never match is not offered for a new condition (#237).
  const offered = readables.filter((item) => item.unavailable === undefined);
  const groups = grouped(offered);
  const change = (index: number, next: FlowCondition) => {
    onChange(conditions.map((condition, at) => (at === index ? next : condition)));
  };
  const first = offered[0];

  return (
    <div className="flex flex-col gap-3">
      {conditions.length > 0 && (
        <ol aria-label={name} className="flex flex-col gap-3">
          {conditions.map((condition, index) => {
            const key = readableKey(condition.source, condition.ref);
            const readable = readables.find((item) => item.key === key);
            const tests = readable === undefined ? [condition.test] : testsFor(readable);
            const number = String(index + 1);
            return (
              <li
                // Conditions have no ids; their place is their identity while editing.
                key={index}
                className="flex flex-col gap-2 rounded-md border border-divider bg-surface p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium tracking-wide text-muted uppercase">
                    {index === 0 ? 'When' : 'And'}
                  </span>
                  <Button
                    variant="quiet"
                    className="min-h-0 px-2 py-0.5 text-sm"
                    onClick={() => {
                      onChange(conditions.filter((_, at) => at !== index));
                    }}
                  >
                    Remove<span className="sr-only"> condition {number}</span>
                  </Button>
                </div>
                <FormField label={<span className="sr-only">Condition {number} reads</span>}>
                  <Select
                    value={key}
                    onChange={(event) => {
                      const picked = readables.find(
                        (item) => item.key === event.currentTarget.value,
                      );
                      if (picked !== undefined) change(index, conditionFor(picked));
                    }}
                  >
                    {readable === undefined && (
                      <option value={key}>No longer on the form or in your fields</option>
                    )}
                    {readable?.unavailable !== undefined && (
                      <option value={key}>{readable.label}</option>
                    )}
                    {groups.map(([group, items]) => (
                      <optgroup key={group} label={group}>
                        {items.map((item) => (
                          <option key={item.key} value={item.key}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                </FormField>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <FormField label={<span className="sr-only">Condition {number} test</span>}>
                    <Select
                      value={condition.test}
                      onChange={(event) => {
                        const test = event.currentTarget.value as FlowCondition['test'];
                        change(index, withTest(condition, readable, test));
                      }}
                    >
                      {tests.map((test) => (
                        <option key={test} value={test}>
                          {conditionTests[test]}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  {needsValue(condition.test) && readable !== undefined && (
                    <ValueControl
                      kind={readable.kind}
                      choices={readable.choices}
                      currency={readable.currency}
                      value={condition.value}
                      label={`Condition ${number} value`}
                      hideLabel
                      onChange={(value) => {
                        change(index, { ...condition, value });
                      }}
                    />
                  )}
                </div>
                {readable?.unavailable !== undefined && (
                  <p className="text-body text-danger">{readable.unavailable}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {first !== undefined && conditions.length < MAX_CONDITIONS && (
        <div>
          <Button
            onClick={() => {
              onChange([...conditions, conditionFor(first)]);
            }}
          >
            {add}
          </Button>
        </div>
      )}
    </div>
  );
}
