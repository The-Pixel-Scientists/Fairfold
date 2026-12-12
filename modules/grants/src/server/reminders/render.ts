// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fills a reminder from its template. A reminder names only what the
// recipient already has: their own first name, the programme and round, and
// for a draft its organisation, its closing time in the round's zone and the
// portal link; for a progress report its organisation, title and due date, and
// the portal link to the grantee or how late it is to staff
// (reminderMergeFieldsFor). Never an answer, a score or anyone else's
// details. A template naming any other field, or with a stray `{{` or `}}`,
// is refused. Values go in as they are, in one pass.

import { mergeFieldsIn, reminderMergeFieldsFor, type ReminderKind } from '../../contracts/index.ts';

export type ReminderValues = Readonly<Record<string, string>>;

const MERGE_FIELD = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Throws if the template or the values break the rules above. */
export function renderReminder(
  kind: ReminderKind,
  template: { readonly subject: string; readonly body: string },
  values: ReminderValues,
): { readonly subject: string; readonly body: string } {
  const allowed: readonly string[] = reminderMergeFieldsFor[kind];
  const render = (text: string) => {
    if (mergeFieldsIn(text) === null) throw new Error('The template has a stray {{ or }}.');
    return text.replace(MERGE_FIELD, (_match, name: string) => {
      const value = allowed.includes(name) ? values[name] : undefined;
      if (value === undefined) throw new Error(`The ${kind} email cannot use {{${name}}}.`);
      return value;
    });
  };
  return { subject: render(template.subject), body: render(template.body) };
}
