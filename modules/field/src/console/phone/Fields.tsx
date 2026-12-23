// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Draws the short form a tool describes. It knows the kinds of question and
// nothing of the tool, so a new tool's form needs nothing here.

import {
  Button,
  DateInput,
  FormField,
  Input,
  RadioGroup,
  Select,
  Textarea,
} from '@pixel-scientists/ui';
import { MAX_ADDITIONS } from '../../contracts/index.ts';
import type { FieldAnswer, FieldDefinition } from '../../contracts/index.ts';

/** Beyond this a list of choices is a drop-down. */
const RADIO_MOST = 6;

/** A field's id as the id of its control. */
export const controlId = (fieldId: string) => `field-${fieldId.replaceAll('.', '-')}`;

function Additions({
  field,
  lines,
  onChange,
}: {
  field: FieldDefinition;
  lines: readonly string[];
  onChange: (lines: string[]) => void;
}) {
  const id = controlId(field.id);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-body font-medium text-ink">{field.label}</legend>
      {field.help !== '' && <p className="text-body text-muted">{field.help}</p>}
      {lines.map((line, index) => (
        // Lines have no id of their own, and only the last is ever added.
        <div key={index} className="flex items-end gap-2">
          <FormField
            id={index === 0 ? id : `${id}-${String(index)}`}
            label={`Line ${String(index + 1)}`}
            className="min-w-0 flex-1"
          >
            <Input
              value={line}
              maxLength={field.maxLength}
              onChange={(event) => {
                const typed = event.currentTarget.value;
                onChange(lines.map((other, at) => (at === index ? typed : other)));
              }}
            />
          </FormField>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(lines.filter((_line, at) => at !== index));
            }}
          >
            Remove <span className="sr-only">line {index + 1}</span>
          </Button>
        </div>
      ))}
      {lines.length < MAX_ADDITIONS && (
        <div>
          <Button
            onClick={() => {
              onChange([...lines, '']);
            }}
          >
            Add a line <span className="sr-only">to {field.label}</span>
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** One question, for every kind but photos (./Photos.tsx). */
export function FieldInput({
  field,
  answer,
  error,
  onChange,
}: {
  field: FieldDefinition;
  answer: FieldAnswer;
  error?: string | undefined;
  onChange: (answer: FieldAnswer) => void;
}) {
  const id = controlId(field.id);
  const text = typeof answer === 'string' ? answer : '';
  const hint = field.help === '' ? undefined : field.help;
  switch (field.kind) {
    case 'photos':
      return null;
    case 'additions':
      return (
        <Additions
          field={field}
          lines={typeof answer === 'string' ? [] : answer}
          onChange={onChange}
        />
      );
    case 'date':
      return (
        <DateInput
          id={id}
          legend={field.label}
          hint={hint}
          error={error}
          value={text}
          onChange={(value) => {
            onChange(value ?? '');
          }}
        />
      );
    case 'choice':
      return field.options.length <= RADIO_MOST ? (
        <div className="flex flex-col items-start gap-1">
          <RadioGroup
            id={id}
            legend={field.label}
            name={id}
            hint={hint}
            error={error}
            value={text}
            onValueChange={onChange}
            options={field.options}
          />
          {!field.required && text !== '' && (
            <Button
              variant="quiet"
              onClick={() => {
                onChange('');
              }}
            >
              Clear the answer <span className="sr-only">to {field.label}</span>
            </Button>
          )}
        </div>
      ) : (
        <FormField id={id} label={field.label} hint={hint} error={error}>
          <Select
            value={text}
            onChange={(event) => {
              onChange(event.currentTarget.value);
            }}
          >
            <option value="">Choose one</option>
            {field.options.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
      );
    case 'line':
    case 'paragraphs': {
      const control = {
        value: text,
        maxLength: field.maxLength,
        onChange: (event: { currentTarget: { value: string } }) => {
          onChange(event.currentTarget.value);
        },
      };
      return (
        <FormField id={id} label={field.label} hint={hint} error={error}>
          {field.kind === 'line' ? <Input {...control} /> : <Textarea rows={8} {...control} />}
        </FormField>
      );
    }
  }
}
