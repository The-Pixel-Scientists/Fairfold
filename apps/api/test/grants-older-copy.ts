// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two people saving from one copy of something in the Grants tool (ADR 0089):
// the second is refused, nothing of theirs is written, and the same save goes
// through from the copy the first left.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import { expect } from 'vitest';

import { answer, rowsOf, type Method, type Problem, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

/** What a record said before each change, by field and then in the order it was kept (ADR 0141). */
export const earlierWordsOf = (t: Pick<ProgrammeApi, 'tenantA'>, id: string) =>
  rowsOf<{ field_id: string; value: string }>(
    t.tenantA,
    `SELECT e.field_id, e.value FROM app.earlier_value e
       JOIN app.audit_event a ON a.id = e.audit_event_id
      WHERE e.entity_id = $1 ORDER BY e.field_id, a.occurred_at, a.id`,
    [id],
  );

export interface OlderCopy<Read> {
  readonly member: Member;
  /** Where it is saved, and read unless `read` says otherwise. */
  readonly url: string;
  readonly method?: Method;
  readonly read?: string;
  /** What the first person sends, then the second. */
  readonly bodies: readonly [object, object];
  /** When the copy read was last changed, where that is not its own `updatedAt`. */
  readonly timeOf?: (read: Read) => string | null | undefined;
}

export async function expectOlderCopyRefused<Read extends object>(
  t: Pick<ProgrammeApi, 'send'>,
  {
    member,
    url,
    method = 'PUT',
    read = url,
    bodies: [first, second],
    timeOf = (copy) => (copy as { updatedAt?: string }).updatedAt,
  }: OlderCopy<Read>,
): Promise<void> {
  const reading = () => answer<Read>(t.send(member, 'GET', read));
  const save = (body: object, openedAt: string | null | undefined) => {
    expect(openedAt, `${read} says when it last changed`).toEqual(expect.any(String));
    return t.send(member, method, url, body, member.app, null, randomUUID(), {
      'opened-at': openedAt ?? '',
    });
  };
  const opened = timeOf(await reading());
  await answer(save(first, opened));
  const left = await reading();
  expect(timeOf(left), `${url} moves the time`).not.toBe(opened);

  expect(await answer<Problem>(save(second, opened), 409)).toMatchObject({
    type: staleProblem.type,
    detail: staleProblem.detail,
  });
  expect(await reading()).toEqual(left);

  await answer(save(second, timeOf(left)));
}
