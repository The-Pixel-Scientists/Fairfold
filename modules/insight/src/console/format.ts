// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates and words for kinds, states and classes, as docs/CONTENT-STYLE.md
// writes them: "1 April 2027".

import { monitoringAnswerLabel, monitoringQuestions } from '@pixel-scientists/domain/forms';
import { modules, type ModuleId } from '@pixel-scientists/domain/platform';

import type {
  MonitoringBreakdown,
  PublicationKind,
  PublicationState,
  ReportKind,
} from '../contracts/index.ts';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** "1 April 2027" for `2027-04-01` or a time on that day, in the time zone given (London's without one). */
export function formatDate(value: string, timeZone = 'Europe/London'): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : new Date(value).toLocaleDateString('en-CA', { timeZone });
  const [year = '', month = '', date = ''] = day.split('-');
  return `${String(Number(date))} ${MONTHS[Number(month) - 1] ?? month} ${year}`;
}

export const reportKindLabels: Record<ReportKind, string> = {
  warehouse: 'Warehouse report',
  monitoring: 'Equality monitoring report',
};

export const breakdownLabels: Record<MonitoringBreakdown, string> = {
  outcome: 'Outcome',
  stage_reached: 'Stage reached',
};

export const publicationKindLabels: Record<PublicationKind, string> = {
  three_sixty_giving: '360Giving publication',
  sorp_grant_note: 'SORP grant-making note (draft)',
  annual_return: 'Annual return figures (draft)',
};

export const publicationStateLabels: Record<PublicationState, string> = {
  preparing: 'Preparing',
  prepared: 'Ready to review',
  failed: 'Could not be prepared',
  submitted: 'Submitted',
};

export const classLabels = { public: 'Public', internal: 'Internal' } as const;

/** "Total_amount" style names read as words: `source_module` is "Source module". */
export function plainName(name: string): string {
  const words = name.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A monitoring question in its own words, such as "What is your age?" for `f_agegroup`. */
export function questionWords(question: string): string {
  return monitoringQuestions.get(question)?.label ?? plainName(question.replace(/^f_/, ''));
}

/** A monitoring answer in its question's words, such as "25 to 34" for `25_34`. */
export function answerWords(question: string, option: string): string {
  return monitoringAnswerLabel(question, option) ?? plainName(option);
}

/** A module by the name people see in the menu: "Due Diligence", not "Assure". */
export function moduleName(module: string): string {
  return Object.hasOwn(modules, module) ? modules[module as ModuleId].label : plainName(module);
}

/**
 * A warehouse column in words: underscores become spaces, and a money column
 * kept in minor units (`amount_minor`) is named without them ("amount").
 */
export function columnWords(column: string): string {
  return column.replace(/_minor$/, '').replaceAll('_', ' ');
}

/** Whether a measure such as `sum.amount_minor` adds up money kept in minor units. */
export const isMinorUnits = (measure: string): boolean =>
  /^(?:sum|min|max|average)\..*_minor$/.test(measure);

/** A measure in words: `count` is "How many", `sum.amount_minor` is "Sum of amount". */
export function measureWords(measure: string): string {
  const [fn = '', column] = measure.split('.');
  return column === undefined ? 'How many' : `${plainName(fn)} of ${columnWords(column)}`;
}
