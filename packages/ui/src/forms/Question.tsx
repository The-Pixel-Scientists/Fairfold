// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatDay } from '@pixel-scientists/domain/platform';
import type { ReactNode } from 'react';

import type { FieldProblemLike } from '../auth/problems.ts';
import { CheckboxGroup } from '../CheckboxGroup.tsx';
import { FormField, Input, Select, Textarea } from '../FormField.tsx';
import { RadioGroup } from '../RadioGroup.tsx';
import { AddressInput } from './AddressInput.tsx';
import { DateBoxes } from './DateInput.tsx';
import { FileQuestion } from './FileQuestion.tsx';
import { CurrencyInput, NumberInput } from './NumberInput.tsx';
import { TableQuestion } from './TableQuestion.tsx';
import { TextCount } from './TextCount.tsx';
import type { FormFiles, QuestionDefinition, QuestionHelpers } from './types.ts';

export interface QuestionProps {
  field: QuestionDefinition;
  /** The answer, whatever type it is. Anything that does not fit the field shows as empty. */
  value: unknown;
  /** The problems with this field and its parts, such as `f_address.postcode` or `f_budget.2.c_cost`. */
  problems: readonly FieldProblemLike[];
  /** Called with the new answer, or null when the person clears it. */
  onChange: (value: unknown) => void;
  helpers: QuestionHelpers;
  /** For a file question: the form's files and what to do with them. Without it the question can only be read. */
  files?: FormFiles | undefined;
  /** For a file question: called with the words for each file refused, and with none when a new choice starts. */
  onRefused?: ((messages: readonly string[]) => void) | undefined;
}

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

/** The question with its requirement in words, so it does not rest on a mark or a colour. */
function labelOf(field: QuestionDefinition): ReactNode {
  return (
    <>
      {field.label}{' '}
      <span className="font-normal text-muted">({field.required ? 'required' : 'optional'})</span>
    </>
  );
}

/** How many to choose, in words. A question that must be answered already asks for one, so a least of one says nothing. */
function selectionHint(field: QuestionDefinition & { type: 'multiple_choice' }): string {
  const { minSelections: min, maxSelections: max } = field;
  if (min !== undefined && min > 1 && max !== undefined)
    return `Choose from ${String(min)} to ${String(max)}.`;
  if (max !== undefined) return `Choose up to ${String(max)}.`;
  if (min !== undefined && min > 1) return `Choose at least ${String(min)}.`;
  return 'Choose all that apply.';
}

/** The dates it takes, in words, or nothing where it takes any. */
function dateHint({ earliest, latest }: QuestionDefinition & { type: 'date' }): string | null {
  if (earliest !== undefined && latest !== undefined)
    return `Any date from ${formatDay(earliest)} to ${formatDay(latest)}.`;
  if (earliest !== undefined) return `${formatDay(earliest)} or later.`;
  return latest === undefined ? null : `${formatDay(latest)} or earlier.`;
}

/**
 * Whether the form's own hint already says how many to choose, such as
 * "Choose all that apply." or "Pick up to three." People who write forms
 * often do, and the same instruction twice reads as a mistake, so the
 * automatic line is left out then.
 */
const SAYS_HOW_MANY =
  /\b(choose|pick|select|tick)\b[^.!?]*\b(all|any|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i;

function saysHowMany(hint: string | undefined): boolean {
  return hint !== undefined && SAYS_HOW_MANY.test(hint);
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * One question, as the control that suits its type, with its hint, its
 * requirement in words and its error. The control's id is the field's id, so
 * an error summary can link to it.
 */
export function Question({
  field,
  value,
  problems,
  onChange,
  helpers,
  files,
  onRefused,
}: QuestionProps) {
  const message = (key: string) => problems.find((problem) => problem.field === key)?.message;
  const error = message(field.id);
  const common = { id: field.id, label: labelOf(field), hint: field.hint, error };
  const onType = (event: { currentTarget: { value: string } }) => {
    onChange(event.currentTarget.value === '' ? null : event.currentTarget.value);
  };

  switch (field.type) {
    case 'short_text':
    case 'long_text': {
      const text = textOf(value);
      const hasCount = field.maxWords !== undefined || field.maxCharacters !== undefined;
      const countId = `${field.id}-count`;
      const control = {
        value: text,
        'aria-describedby': hasCount ? countId : undefined,
        onChange: onType,
      };
      return (
        <FormField {...common}>
          {field.type === 'short_text' ? (
            <Input {...control} />
          ) : (
            <Textarea rows={8} {...control} />
          )}
          {hasCount && (
            <TextCount
              id={countId}
              text={text}
              maxWords={field.maxWords}
              maxCharacters={field.maxCharacters}
              helpers={helpers}
            />
          )}
        </FormField>
      );
    }
    case 'number':
      return (
        <FormField {...common}>
          <NumberInput value={value} wholeNumber={field.wholeNumber} onChange={onChange} />
        </FormField>
      );
    case 'currency':
      return (
        <FormField {...common}>
          <CurrencyInput value={value} onChange={onChange} currency={field.currency} />
        </FormField>
      );
    case 'date': {
      const limits = dateHint(field);
      return (
        <DateBoxes
          id={field.id}
          legend={common.label}
          hint={
            limits === null ? (
              field.hint
            ) : (
              <>
                {field.hint !== undefined && <span className="block">{field.hint}</span>}
                <span className="block">{limits}</span>
              </>
            )
          }
          example={field.earliest ?? field.latest}
          error={error}
          value={value}
          onChange={onChange}
        />
      );
    }
    case 'email':
      return (
        <FormField {...common}>
          <Input
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={textOf(value)}
            onChange={onType}
          />
        </FormField>
      );
    case 'phone':
      return (
        <FormField {...common}>
          <Input type="tel" autoComplete="tel" value={textOf(value)} onChange={onType} />
        </FormField>
      );
    case 'url':
      return (
        <FormField {...common}>
          <Input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={textOf(value)}
            onChange={onType}
          />
        </FormField>
      );
    case 'single_choice':
      return (
        <RadioGroup
          id={field.id}
          name={field.id}
          legend={common.label}
          hint={field.hint}
          error={error}
          value={textOf(value)}
          onValueChange={onChange}
          options={field.options}
          scale={field.scale === true}
        />
      );
    case 'yes_no':
      return (
        <RadioGroup
          id={field.id}
          name={field.id}
          legend={common.label}
          hint={field.hint}
          error={error}
          value={typeof value === 'boolean' ? (value ? 'yes' : 'no') : ''}
          onValueChange={(chosen) => {
            onChange(chosen === 'yes');
          }}
          options={YES_NO}
        />
      );
    case 'multiple_choice':
      return (
        <CheckboxGroup
          id={field.id}
          name={field.id}
          legend={common.label}
          hint={
            <>
              {field.hint !== undefined && <span className="block">{field.hint}</span>}
              {!saysHowMany(field.hint) && <span className="block">{selectionHint(field)}</span>}
            </>
          }
          error={error}
          values={
            Array.isArray(value)
              ? (value as unknown[]).filter((item): item is string => typeof item === 'string')
              : []
          }
          onValuesChange={(chosen) => {
            onChange(chosen.length === 0 ? null : chosen);
          }}
          options={field.options}
        />
      );
    case 'dropdown':
      return (
        <FormField {...common}>
          <Select value={textOf(value)} onChange={onType}>
            <option value="">Choose an option</option>
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FormField>
      );
    case 'table':
      return (
        <TableQuestion
          field={field}
          legend={common.label}
          value={value}
          problems={problems}
          onChange={onChange}
          helpers={helpers}
        />
      );
    case 'file':
      return (
        <FileQuestion
          field={field}
          files={files}
          errors={problems
            .filter((problem) => problem.field === field.id)
            .map(({ message }) => message)}
          onRefused={onRefused}
          helpers={helpers}
        />
      );
    case 'uk_address':
    case 'address':
      return (
        <AddressInput
          id={field.id}
          legend={common.label}
          hint={field.hint}
          error={error}
          partErrors={{
            line1: message(`${field.id}.line1`),
            town: message(`${field.id}.town`),
            postcode: message(`${field.id}.postcode`),
            country: message(`${field.id}.country`),
          }}
          anyCountry={field.type === 'address'}
          value={value}
          onChange={onChange}
        />
      );
  }
}

/** Text for the applicant to read: paragraphs split at blank lines, and never read as markup. */
export function ContentBlock({ body }: { body: string }) {
  return (
    <div className="flex flex-col gap-3 text-body text-ink">
      {body.split(/\n{2,}/).map((paragraph, index) => (
        <p key={`${String(index)}:${paragraph}`} className="whitespace-pre-line">
          {paragraph}
        </p>
      ))}
    </div>
  );
}
