// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The settings of the selected question: what every question has, then what
// its type adds. It changes nothing itself; each edit gives the whole new
// question to `onChange`.

import { classificationOf } from '@pixel-scientists/domain/forms';
import type { FormField, Question } from '@pixel-scientists/domain/forms';
import type { Currency } from '@pixel-scientists/domain/platform';
import {
  CheckboxGroup,
  DateInput,
  FormField as Field,
  Input,
  Panel,
  Select,
  Textarea,
} from '../index.ts';
import { useBaseCurrency } from '../session/index.ts';

import { Arrange } from './Arrange.tsx';
import { Choices } from './Choices.tsx';
import { Conditions } from './Conditions.tsx';
import { CurrencyChoice } from './CurrencyChoice.tsx';
import { kindOf, withType } from './draft.ts';
import { Eligibility } from './Eligibility.tsx';
import { FileSettings } from './FileSettings.tsx';
import { BankSettings } from './QuestionBank.tsx';
import { Limit, Settings } from './Settings.tsx';
import type { Errors } from './Settings.tsx';
import { TableSettings } from './TableSettings.tsx';
import { respondentsFor } from './respondents.tsx';
import type { FormPurpose } from './respondents.tsx';
import { formViewings, questionTypes, sensitivities, viewingOf, viewings } from './words.ts';

export interface FieldEditorProps {
  field: FormField;
  /** The questions before this one that a condition can read. */
  sources: readonly Question[];
  /** Every question on the form that takes a number or an amount, which a table's total can equal. */
  figures?: readonly Question[];
  /** Where it sits in its section, from 0, and how many questions the section has. */
  position: number;
  count: number;
  /** The section's title, for "Question 1 of 3 in Budget". */
  section: string;
  errors: Errors;
  onChange: (field: FormField) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  /**
   * What the form is for. An application form can stop applicants and hide answers from blind
   * reviewers; a progress report form, which a grantee answers, and a stand-alone form do neither.
   */
  purpose?: FormPurpose;
  /** Offers saving the question to the question bank, for a member who may manage it. */
  questionBank?: boolean;
}

export type { FormPurpose } from './respondents.tsx';

/**
 * How sensitive the answer is. A question stored before this existed shows the
 * level the engine reads for it, and nothing is written until the manager
 * chooses one. Special category answers are seen only in totals, which the
 * manager sets under "Who sees the answer"; choosing the level changes nothing else.
 */
function Sensitivity({
  question,
  errors,
  onChange,
}: {
  question: Question;
  errors: Errors;
  onChange: (question: Question) => void;
}) {
  const level = classificationOf(question);
  const hint = sensitivities.find((item) => item.value === level)?.hint;
  return (
    <Field
      id="field-classification"
      label="How sensitive is this answer?"
      hint={hint}
      error={errors.get('classification')}
    >
      <Select
        value={level}
        onChange={(event) => {
          const next = sensitivities.find((item) => item.value === event.currentTarget.value);
          if (next !== undefined) onChange({ ...question, classification: next.value });
        }}
      >
        {sensitivities.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Who sees the answer once the application is in, and whether blind reviewers are kept from it. */
function Visibility({
  question,
  errors,
  onChange,
  purpose,
}: {
  question: Question;
  errors: Errors;
  onChange: (question: Question) => void;
  purpose: FormPurpose;
}) {
  const { one } = respondentsFor(purpose);
  const found = viewingOf(question.audiences);
  // Whoever can open the record reads every answer, so there is nothing to choose: only the level
  // is asked, and the engine's rule for special category answers is kept with it.
  if (purpose === 'assessment') {
    return (
      <Settings heading="Privacy">
        <Sensitivity
          question={question}
          errors={errors}
          onChange={(next) => {
            onChange({
              ...next,
              audiences:
                next.classification === 'special_category'
                  ? 'aggregate_only'
                  : next.audiences === 'aggregate_only'
                    ? ['applicant', 'staff']
                    : next.audiences,
            });
          }}
        />
      </Settings>
    );
  }
  // A stand-alone form offers its own two; a choice made before, or in an imported file, stays.
  const offered =
    purpose === 'form'
      ? formViewings.some(({ value }) => value === found.value)
        ? formViewings
        : [...formViewings, found]
      : viewings;
  const viewing = offered.find(({ value }) => value === found.value) ?? found;
  // Files are never kept out of sight of staff and reviewers by being counted only in totals.
  const choices =
    question.type === 'file' ? offered.filter((item) => item.value !== 'totals') : offered;
  return (
    <Settings heading="Privacy">
      <Sensitivity question={question} errors={errors} onChange={onChange} />
      <Field
        id="field-audiences"
        label="Who sees the answer"
        hint={
          purpose === 'form'
            ? viewing.hint
            : `The ${one} always sees their own answer. ${viewing.hint}`
        }
        error={errors.get('audiences')}
      >
        <Select
          value={viewing.value}
          onChange={(event) => {
            const next = choices.find((item) => item.value === event.currentTarget.value);
            if (next === undefined) return;
            onChange({
              ...question,
              audiences: Array.isArray(next.audiences) ? [...next.audiences] : next.audiences,
            });
          }}
        >
          {choices.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </Select>
      </Field>
      {purpose === 'application' && (
        <CheckboxGroup
          id="field-identity"
          legend="Blind review"
          name="identity"
          values={question.identity ? ['identity'] : []}
          onValuesChange={(values) => {
            onChange({ ...question, identity: values.includes('identity') });
          }}
          options={[{ value: 'identity', label: 'Identity field: hide from blind reviewers' }]}
          hint="Tick this for answers that name or identify the applicant, such as a name, address or contact details."
        />
      )}
    </Settings>
  );
}

type AmountQuestion = Extract<Question, { type: 'currency' }>;

/** Why a question's currency cannot be chosen: its answers go where one is set already. */
function fixedBy({ measures, savesTo, currency }: AmountQuestion, base: Currency) {
  if (measures !== undefined) return 'The indicator this question asks for sets its currency.';
  if (savesTo !== undefined && currency === base) {
    return 'Your own money fields are in your base currency.';
  }
  return undefined;
}

function AmountSettings({
  question,
  errors,
  onChange,
}: {
  question: AmountQuestion;
  errors: Errors;
  onChange: (question: Question) => void;
}) {
  const base = useBaseCurrency();
  return (
    <Settings heading="Currency">
      <CurrencyChoice
        id="field-currency"
        label="Currency people answer in"
        value={question.currency}
        fixed={fixedBy(question, base)}
        hint={
          question.savesTo === undefined
            ? undefined
            : 'Choose your base currency, which your own money fields are in. Until then no answer is saved to the field.'
        }
        error={errors.get('currency')}
        onChange={(currency) => {
          // A limit was an amount of the other currency, so it starts again.
          onChange({ ...question, currency, minMinor: 0, maxMinor: undefined });
        }}
      />
    </Settings>
  );
}

type DateQuestion = Extract<Question, { type: 'date' }>;

function DateSettings({
  question,
  errors,
  onChange,
}: {
  question: DateQuestion;
  errors: Errors;
  onChange: (question: Question) => void;
}) {
  const optional = <span className="font-normal text-muted">(optional)</span>;
  return (
    <Settings heading="Limits">
      <DateInput
        id="field-earliest"
        legend={<>Earliest date {optional}</>}
        value={question.earliest ?? ''}
        error={errors.get('earliest')}
        onChange={(earliest) => {
          onChange({ ...question, earliest: earliest ?? undefined });
        }}
      />
      <DateInput
        id="field-latest"
        legend={<>Latest date {optional}</>}
        value={question.latest ?? ''}
        error={errors.get('latest')}
        onChange={(latest) => {
          onChange({ ...question, latest: latest ?? undefined });
        }}
      />
      <p className="text-sm text-muted">
        People see these with the question, and cannot send a date outside them. Both days count.
      </p>
    </Settings>
  );
}

function TypeSettings({
  question,
  figures,
  errors,
  onChange,
}: {
  question: Question;
  figures: readonly Question[];
  errors: Errors;
  onChange: (question: Question) => void;
}) {
  if (question.type === 'short_text' || question.type === 'long_text') {
    return (
      <Settings heading="Limits">
        <div className="grid grid-cols-2 gap-3">
          <Limit
            id="field-maxWords"
            label="Word limit"
            value={question.maxWords}
            error={errors.get('maxWords')}
            onChange={(maxWords) => {
              onChange({ ...question, maxWords });
            }}
          />
          <Limit
            id="field-maxCharacters"
            label="Character limit"
            value={question.maxCharacters}
            error={errors.get('maxCharacters')}
            onChange={(maxCharacters) => {
              onChange({ ...question, maxCharacters });
            }}
          />
        </div>
      </Settings>
    );
  }
  if (
    question.type === 'single_choice' ||
    question.type === 'dropdown' ||
    question.type === 'multiple_choice'
  ) {
    return <Choices question={question} errors={errors} onChange={onChange} />;
  }
  if (question.type === 'date') {
    return <DateSettings question={question} errors={errors} onChange={onChange} />;
  }
  if (question.type === 'currency') {
    return <AmountSettings question={question} errors={errors} onChange={onChange} />;
  }
  if (question.type === 'table') {
    return (
      <TableSettings question={question} figures={figures} errors={errors} onChange={onChange} />
    );
  }
  if (question.type === 'file') {
    return <FileSettings question={question} errors={errors} onChange={onChange} />;
  }
  return null;
}

export function FieldEditor({
  field,
  sources,
  figures = [],
  position,
  count,
  section,
  errors,
  onChange,
  onMove,
  onRemove,
  purpose = 'application',
  questionBank = false,
}: FieldEditorProps) {
  const currency = useBaseCurrency();
  const arrange = (name: string) => (
    <Arrange
      name={name}
      position={position}
      count={count}
      keepsOne="A section keeps at least one question. Add another before you remove this one."
      onMove={onMove}
      onRemove={onRemove}
    />
  );
  const where = (
    <p className="-mt-2 text-sm text-muted">
      Question {position + 1} of {count} in {section === '' ? 'this section' : section}
    </p>
  );

  if (field.type === 'content') {
    return (
      <Panel title="Edit text">
        {where}
        <Field id="field-body" label="Text" error={errors.get('body')}>
          <Textarea
            rows={6}
            value={field.body}
            onChange={(event) => {
              onChange({ ...field, body: event.currentTarget.value });
            }}
          />
        </Field>
        <Conditions field={field} sources={sources} errors={errors} onChange={onChange} />
        {arrange('this text')}
      </Panel>
    );
  }

  const note = questionTypes.find(({ value }) => value === kindOf(field))?.note;
  return (
    <Panel title="Edit question">
      {where}
      <Field id="field-label" label="Question" error={errors.get('label')}>
        <Input
          value={field.label}
          autoComplete="off"
          onChange={(event) => {
            onChange({ ...field, label: event.currentTarget.value });
          }}
        />
      </Field>
      <Field id="field-hint" label="Hint" optional error={errors.get('hint')}>
        <Textarea
          rows={2}
          value={field.hint ?? ''}
          onChange={(event) => {
            const hint = event.currentTarget.value;
            onChange({ ...field, hint: hint === '' ? undefined : hint });
          }}
        />
      </Field>
      <Field id="field-type" label="Type" hint={note} error={errors.get('type')}>
        <Select
          value={kindOf(field)}
          onChange={(event) => {
            const type = questionTypes.find(({ value }) => value === event.currentTarget.value);
            if (type !== undefined) onChange(withType(field, type.value, currency));
          }}
        >
          {questionTypes.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </Select>
      </Field>
      <CheckboxGroup
        id="field-required"
        legend="Required"
        name="required"
        values={field.required ? ['required'] : []}
        onValuesChange={(values) => {
          onChange({ ...field, required: values.includes('required') });
        }}
        options={[
          {
            value: 'required',
            label: `${respondentsFor(purpose).many} must answer this question`,
          },
        ]}
        error={errors.get('required')}
      />
      <TypeSettings question={field} figures={figures} errors={errors} onChange={onChange} />
      <Visibility question={field} errors={errors} onChange={onChange} purpose={purpose} />
      <Conditions field={field} sources={sources} errors={errors} onChange={onChange} />
      {purpose === 'application' && (field.type === 'yes_no' || field.type === 'single_choice') && (
        <Eligibility question={field} errors={errors} onChange={onChange} />
      )}
      {questionBank && <BankSettings question={field} onChange={onChange} />}
      {arrange(field.label === '' ? 'this question' : field.label)}
    </Panel>
  );
}
