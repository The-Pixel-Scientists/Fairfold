// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates and words for kinds, states and classes, as docs/CONTENT-STYLE.md
// writes them: "1 April 2027".

import { monitoringAnswerLabel, monitoringQuestions } from '@pixel-scientists/domain/forms';
import { modules, type ModuleId } from '@pixel-scientists/domain/platform';

import { groupOf } from '../contracts/index.ts';
import type {
  MonitoringBreakdown,
  PublicationKind,
  PublicationState,
  ReportKind,
  TimeBucket,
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

/** Short forms people write in capitals, as a column name holds them. */
const inCapitals = (words: string): string =>
  words.replace(/\b(?:dpia|ico)\b/g, (short) => short.toUpperCase());

/** "Total_amount" style names read as words: `source_module` is "Source module". */
export function plainName(name: string): string {
  const words = inCapitals(name.replaceAll('_', ' '));
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A warehouse table in words, by the name of its tool people see in the menu:
 * `assure_visit` is "Due Diligence: visit" and `governance_meeting`, whose
 * tool's name and code agree, is "Governance meeting".
 */
export function tableWords(table: string): string {
  const [code = '', ...rest] = table.split('_');
  if (rest.length === 0 || !Object.hasOwn(modules, code)) return plainName(table);
  const { label } = modules[code as ModuleId];
  const thing = inCapitals(rest.join(' '));
  return label.toLowerCase() === code ? `${label} ${thing}` : `${label}: ${thing}`;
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
 * kept in minor units (`amount_minor`) is named without them ("amount"), and
 * one holding a record's id by the record (`board_id` is "board").
 */
export function columnWords(column: string): string {
  return column.replace(/_(?:minor|id)$/, '').replaceAll('_', ' ');
}

/** A group in words: `outcome` is "Outcome", `month.submitted_at` is "Submitted at, by month". */
export function groupWords(group: string): string {
  const { column, bucket } = groupOf(group);
  const words = plainName(columnWords(column));
  return bucket === null ? words : `${words}, by ${bucket.replaceAll('_', ' ')}`;
}

/** A financial year's first and last month, from `2025-04/2026-03`. */
function yearEnds(period: string) {
  return {
    startYear: period.slice(0, 4),
    start: MONTHS[Number(period.slice(5, 7)) - 1],
    endYear: period.slice(8, 12),
    end: MONTHS[Number(period.slice(13, 15)) - 1],
  };
}

/**
 * A period of time as a report groups it, in words: `2026-03` is "March
 * 2026", `2026-Q1` is "January to March 2026", `2026` is "2026" and
 * `2025-04/2026-03` is "April 2025 to March 2026".
 */
export function periodWords(period: string, bucket: TimeBucket): string {
  const year = period.slice(0, 4);
  if (bucket === 'financial_year') {
    const { startYear, start, endYear, end } = yearEnds(period);
    return start === undefined || end === undefined
      ? period
      : `${start} ${startYear} to ${end} ${endYear}`;
  }
  if (bucket === 'year') return year;
  if (bucket === 'quarter') {
    const quarter = Number(period.slice(6));
    const first = MONTHS[(quarter - 1) * 3];
    const last = MONTHS[(quarter - 1) * 3 + 2];
    return first === undefined || last === undefined ? period : `${first} to ${last} ${year}`;
  }
  const month = MONTHS[Number(period.slice(5)) - 1];
  return month === undefined ? period : `${month} ${year}`;
}

/** A period's short name under a chart's column: "Mar 2026", "Q1 2026", "2026", "2025/26". */
export function periodShort(period: string, bucket: TimeBucket): string {
  const year = period.slice(0, 4);
  if (bucket === 'financial_year') {
    const { startYear, endYear } = yearEnds(period);
    return startYear === endYear ? startYear : `${startYear}/${endYear.slice(2)}`;
  }
  if (bucket === 'year') return year;
  if (bucket === 'quarter') return `Q${period.slice(6)} ${year}`;
  const month = MONTHS[Number(period.slice(5)) - 1];
  return month === undefined ? period : `${month.slice(0, 3)} ${year}`;
}

/** Whether a measure such as `sum.amount_minor` adds up money kept in minor units. */
export const isMinorUnits = (measure: string): boolean =>
  /^(?:sum|min|max|average)\..*_minor$/.test(measure);

/** A measure in words: `count` is "How many", `sum.amount_minor` is "Sum of amount". */
export function measureWords(measure: string): string {
  const [fn = '', column] = measure.split('.');
  return column === undefined ? 'How many' : `${plainName(fn)} of ${columnWords(column)}`;
}
