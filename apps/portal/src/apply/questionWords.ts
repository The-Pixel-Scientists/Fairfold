// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form's questions in words, for somebody reading them before they start:
// what kind of answer each takes, how long it can be, and when it is asked.

import { fileTypeLabels } from '@pixel-scientists/domain/files';
import { fieldsOf } from '@pixel-scientists/domain/forms';
import type { Condition, FormDefinition, Question } from '@pixel-scientists/domain/forms';
import {
  currencyWords,
  formatDay,
  formatMoney,
  formatNumber,
} from '@pixel-scientists/domain/platform';
import { fileSize, typesInWords } from '@pixel-scientists/ui';

/** "between 1 and 10", "at least 1", "up to 10", or nothing where there is no limit. */
function range(min: string | undefined, max: string | undefined): string {
  if (min !== undefined && max !== undefined) return `, between ${min} and ${max}`;
  if (min !== undefined) return `, ${min} or more`;
  return max === undefined ? '' : `, up to ${max}`;
}

const textLimit = (words: number | undefined, characters: number | undefined): string => {
  if (words !== undefined) return `Up to ${formatNumber(words)} words.`;
  return characters === undefined
    ? 'In your own words.'
    : `Up to ${formatNumber(characters)} characters.`;
};

const numberOf = (value: number | undefined) =>
  value === undefined ? undefined : formatNumber(value);

/** "The total must equal your answer to “How much…”.", for each total of a table held to another answer. */
export function totalsHeld(definition: FormDefinition, question: Question): string[] {
  if (question.type !== 'table') return [];
  return question.columns.flatMap((column) => {
    if (!('mustEqual' in column)) return [];
    const other = fieldsOf(definition).find(({ id }) => id === column.mustEqual);
    return other === undefined || other.type === 'content'
      ? []
      : [`The total of “${column.label}” must equal your answer to “${other.label}”.`];
  });
}

/** What kind of answer the question takes, in a sentence. The options it offers are listed apart. */
export function answerKind(question: Question): string {
  switch (question.type) {
    case 'short_text':
    case 'long_text':
      return textLimit(question.maxWords, question.maxCharacters);
    case 'number':
      return `A ${question.wholeNumber ? 'whole number' : 'number'}${range(numberOf(question.min), numberOf(question.max))}.`;
    case 'currency': {
      const { currency, minMinor, maxMinor } = question;
      const money = (amountMinor: number) => formatMoney({ amountMinor, currency });
      return `An amount in ${currencyWords(currency)}${range(
        minMinor > 0 ? money(minMinor) : undefined,
        maxMinor === undefined ? undefined : money(maxMinor),
      )}.`;
    }
    case 'date': {
      const { earliest, latest } = question;
      if (earliest !== undefined && latest !== undefined)
        return `A date from ${formatDay(earliest)} to ${formatDay(latest)}.`;
      if (earliest !== undefined) return `A date, ${formatDay(earliest)} or later.`;
      return latest === undefined ? 'A date.' : `A date, ${formatDay(latest)} or earlier.`;
    }
    case 'email':
      return 'An email address.';
    case 'phone':
      return 'A phone number.';
    case 'url':
      return 'A web address.';
    case 'address':
    case 'uk_address':
      return 'An address.';
    case 'yes_no':
      return 'Yes or no.';
    case 'single_choice':
    case 'dropdown':
      return 'Choose one:';
    case 'multiple_choice': {
      const { minSelections: min = 1, maxSelections: max, options } = question;
      if (min >= options.length) return 'Choose all of these:';
      if (max !== undefined && min > 1) return `Choose ${String(min)} to ${String(max)}:`;
      if (max !== undefined) return `Choose up to ${String(max)}:`;
      return min > 1 ? `Choose at least ${String(min)}:` : 'Choose all that apply:';
    }
    case 'table':
      return `A table, with a row for each ${question.rowNoun}:`;
    case 'file':
      return (
        `${question.maxFiles > 1 ? `Up to ${String(question.maxFiles)} files` : 'A file'}: ` +
        `${typesInWords(question.allowedTypes, fileTypeLabels)}, ` +
        `up to ${fileSize(question.maxBytes, Math.floor)}${question.maxFiles > 1 ? ' each' : ''}.`
      );
  }
}

/** What the question gives to choose from or fill in: its options, or a table's columns. */
export function partsOf(question: Question): string[] {
  if ('options' in question) return question.options.map(({ label }) => label);
  return question.type === 'table' ? question.columns.map(({ label }) => label) : [];
}

function conditionWords(definition: FormDefinition, condition: Condition): string {
  const asked = fieldsOf(definition).find(({ id }) => id === condition.field);
  if (asked === undefined || asked.type === 'content') return '';
  const value = 'includes' in condition ? condition.includes : condition.equals;
  const answer =
    typeof value === 'boolean'
      ? value
        ? 'Yes'
        : 'No'
      : (('options' in asked
          ? asked.options.find((option) => option.value === value)?.label
          : undefined) ?? value);
  return `you answer “${answer}” to “${asked.label}”`;
}

/** When a question or a section is asked, or null where everybody is. */
export function askedWhen(
  definition: FormDefinition,
  conditions: readonly Condition[],
): string | null {
  const words = conditions.map((each) => conditionWords(definition, each)).filter(Boolean);
  return words.length === 0 ? null : `Only if ${words.join(', and ')}.`;
}
