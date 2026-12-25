// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Forms as Impact reaches it (ADR 0016): what a form's answers come to for
// the indicators its questions ask for, and what a form is called. The
// answers are read and added up on the server, and only the totals go on. A
// response marked as spam is left out, and so is one from somebody on the
// waiting list or who gave up their place, who took no part.

import type { DB } from '@pixel-scientists/db/generated/forms';
import { moduleOn } from '@pixel-scientists/domain/platform';
import { MAX_SUMMARY_RESPONSES } from '@pixel-scientists/forms/contracts';
import { measuredForm } from '@pixel-scientists/forms/server';
import type { ImpactDependencies } from '@pixel-scientists/impact/server';

type Tables = Pick<DB, 'forms.form' | 'forms.form_version' | 'forms.response'> & {
  'app.tenant': { timezone: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

export const formAnswers: ImpactDependencies['formAnswers'] = async (tx, formId, { from, to }) => {
  const db = tx.$extendTables<Tables>();
  const stored = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'forms')
    .executeTakeFirst();
  if (!moduleOn('forms', stored?.enabled)) return null;
  const form = await db
    .selectFrom('forms.form')
    .select('title')
    .where('id', '=', formId)
    .executeTakeFirst();
  if (form === undefined) return null;
  const { asksForAny, addUp } = measuredForm(
    await db
      .selectFrom('forms.form_version')
      .select(['id', 'version', 'definition'])
      .where('form_id', '=', formId)
      .execute(),
  );
  if (!asksForAny) return { title: form.title, questions: [], more: false };

  let query = db
    .selectFrom('forms.response')
    .select(['form_version_id', 'answers'])
    .where('form_id', '=', formId)
    .where('status', '=', 'submitted')
    .where('spam_reason', 'is', null)
    .where('place', '=', 'held');
  for (const [day, compare] of [
    [from, '>='],
    [to, '<='],
  ] as const) {
    if (day === undefined) continue;
    query = query.where((eb) =>
      eb(
        eb.cast<string>(
          eb.cast(
            eb.fn('timezone', [
              eb.selectFrom('app.tenant').select('timezone'),
              eb.ref('submitted_at'),
            ]),
            'date',
          ),
          'text',
        ),
        compare,
        day,
      ),
    );
  }
  const rows = await query
    .orderBy('submitted_at', 'desc')
    .orderBy('id', 'desc')
    .limit(MAX_SUMMARY_RESPONSES + 1)
    .execute();
  return {
    title: form.title,
    questions: addUp(
      rows
        .slice(0, MAX_SUMMARY_RESPONSES)
        .map((row) => ({ formVersionId: row.form_version_id, answers: row.answers })),
    ),
    more: rows.length > MAX_SUMMARY_RESPONSES,
  };
};

export const formTitles: ImpactDependencies['formTitles'] = async (tx, formIds) => {
  if (formIds.length === 0) return new Map();
  const rows = await tx
    .$extendTables<Tables>()
    .selectFrom('forms.form')
    .select(['id', 'title'])
    .where('id', 'in', formIds)
    .execute();
  return new Map(rows.map(({ id, title }) => [id, title]));
};
