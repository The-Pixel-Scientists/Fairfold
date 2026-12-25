// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Making sure an organisation has the labels and fields a set-up file uses,
// before its forms and flows go in. One it already has is used as it is and
// never changed, because everything else of the organisation's uses it too.
// One it doesn't have is added, a field only for somebody who may change the
// organisation's settings. Whatever is left is said in words.

import type { savesToOf } from '@pixel-scientists/domain/forms';
import {
  MAX_CUSTOM_FIELDS,
  shownCustomValues,
  type CustomField,
  type CustomValue,
  type CustomValues,
} from '@pixel-scientists/domain/platform';

import type { Label, LabelColour, LabelsFile, ProgrammeFile } from '../../contracts/index.ts';
import type { AssessmentContext } from '../assessment/context.ts';
import type { AwardContext } from '../award/handlers.ts';
import { tenantFields } from '../award/fields.ts';
import type { FlowContext } from '../flow/handlers.ts';
import type { NoteContext } from '../notes/context.ts';
import type { ViewContext } from '../views/context.ts';
import type { GrantsContext, GrantsDependencies } from './context.ts';
import { fieldFits, nameKey, quoted } from './file-match.ts';
import type { Tx } from './tables.ts';

/** What the steps of an import need of the request between them. */
export type FileContext = GrantsContext &
  ViewContext &
  FlowContext &
  AwardContext &
  AssessmentContext &
  NoteContext;

/** The labels here by lower-case name, once the file's own are among them. */
export async function settleLabels(
  wanted: LabelsFile,
  here: readonly Label[],
  create: (label: { name: string; colour: LabelColour | null }) => Promise<Label>,
): Promise<{ readonly labels: ReadonlyMap<string, string>; readonly leftOut: string[] }> {
  const labels = new Map(
    here.filter(({ archived }) => !archived).map(({ id, name }) => [nameKey(name), id]),
  );
  const archived = new Set(here.filter((label) => label.archived).map(({ name }) => nameKey(name)));
  const kept: string[] = [];
  for (const label of wanted) {
    const key = nameKey(label.name);
    if (labels.has(key)) continue;
    if (archived.has(key)) kept.push(label.name);
    else labels.set(key, (await create(label)).id);
  }
  return {
    labels,
    leftOut: kept.length === 0 ? [] : [`Labels you have archived: ${quoted(kept)}.`],
  };
}

export interface SettledFields {
  /** The fields here that mean what the file means by them. */
  readonly fields: readonly CustomField[];
  /** Whether a question's answer has somewhere to go. */
  readonly takes: (link: NonNullable<ReturnType<typeof savesToOf>>) => boolean;
  readonly leftOut: string[];
}

/** Which of the file's values this organisation's fields take, and the labels of those they do not. */
export function settleFieldValues(
  file: Pick<ProgrammeFile, 'fields' | 'fieldValues'>,
  here: readonly CustomField[],
  currency: string,
): { readonly values: CustomValues; readonly leftOut: string[] } {
  const wanted = file.fieldValues;
  const values: Record<string, CustomValue> = {};
  const missed: string[] = [];
  for (const [key, value] of Object.entries(wanted?.values ?? {})) {
    const field = here.find((own) => own.key === key);
    const fits =
      field !== undefined &&
      !(field.type === 'money' && wanted?.currency !== currency) &&
      Object.hasOwn(shownCustomValues([field], 'programme', { [key]: value }), key);
    if (fits) values[key] = value;
    else missed.push(file.fields?.find((own) => own.key === key)?.label ?? field?.label ?? key);
  }
  return {
    values,
    leftOut:
      missed.length === 0
        ? []
        : [`What the programme had in these fields, which do not take it here: ${quoted(missed)}.`],
  };
}

export async function settleFields(
  deps: Pick<GrantsDependencies, 'addCustomFields'>,
  { tx, context }: { readonly tx: Tx; readonly context: FileContext },
  wanted: readonly CustomField[],
): Promise<SettledFields> {
  const here = await tenantFields(tx);
  const byKey = new Map(here.map((field) => [field.key, field]));
  const missing = wanted.filter(({ key }) => !byKey.has(key));
  const different = wanted.filter((field) => {
    const own = byKey.get(field.key);
    return own !== undefined && !fieldFits(own, field);
  });
  const leftOut: string[] = [];
  const names = (fields: readonly CustomField[]) => quoted(fields.map(({ label }) => label));
  if (different.length > 0) {
    leftOut.push(`Fields you have already, set up in another way: ${names(different)}.`);
  }

  let added: readonly CustomField[] = [];
  if (missing.length > 0) {
    const may = context.membership.permissions.has('platform.settings.manage');
    if (!may || deps.addCustomFields === undefined) {
      leftOut.push(
        `Fields that only someone who can change your organisation’s settings can add: ${names(missing)}.`,
      );
    } else if (here.length + missing.length > MAX_CUSTOM_FIELDS) {
      leftOut.push(
        `Fields that would take you over the ${String(MAX_CUSTOM_FIELDS)} you can have: ${names(missing)}.`,
      );
    } else {
      await deps.addCustomFields(tx, context, missing);
      added = missing;
    }
  }
  const barred = new Set(different.map(({ key }) => key));
  const fields = [...here.filter(({ key }) => !barred.has(key)), ...added];
  return {
    fields,
    takes: ({ record, key }) =>
      fields.some((field) => field.key === key && field.records.includes(record)),
    leftOut,
  };
}
