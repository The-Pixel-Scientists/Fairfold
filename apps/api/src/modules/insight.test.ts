// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { insightRoutes } from '@pixel-scientists/insight/contracts';
import { warehouseTables } from '@pixel-scientists/domain/warehouse';
import { describe, expect, it } from 'vitest';

import { moduleDependencies } from '../modules.ts';
import { insightComposition, reportContributions } from './insight.ts';

const names = (composition: ReturnType<typeof insightComposition>) =>
  (composition.routes ?? []).map(({ contract }) => `${contract.method} ${contract.path}`).sort();

describe('the insight composition', () => {
  it('registers every insight route, and no other', () => {
    const wanted = Object.values(insightRoutes)
      .map(({ method, path }) => `${method} ${path}`)
      .sort();

    expect(names(insightComposition(moduleDependencies({})))).toEqual(wanted);
  });

  it('serves each route to the console only, under a permission of its own module', () => {
    for (const { contract } of insightComposition(moduleDependencies({})).routes ?? []) {
      expect(contract.audience).toBe('console');
      expect(contract.module).toBe('insight');
      expect(contract.permission).toMatch(/^insight\./);
    }
  });

  it('supplies the publication preparation job on its tenant queue, with a payload of a run id alone', () => {
    const jobs = insightComposition(moduleDependencies({})).jobs ?? [];

    expect(jobs.map(({ queue }) => [queue.name, queue.kind])).toEqual([
      ['insight.publication_prepare', 'tenant'],
      ['insight.report_schedule_scan', 'tenant'],
      ['insight.report_email_send', 'tenant'],
    ]);
    const { data } = jobs[0]?.queue ?? { data: undefined };
    const runId = randomUUID();
    expect(data?.safeParse({ runId }).success).toBe(true);
    expect(data?.safeParse({ runId, kind: 'three_sixty_giving' }).success).toBe(false);
    expect(data?.safeParse({ runId: 'not an id' }).success).toBe(false);
    // The scheduled report jobs hold a slot, and one email row's id.
    const id = randomUUID();
    expect(jobs[1]?.queue.data.safeParse({ slot: id }).success).toBe(true);
    expect(jobs[2]?.queue.data.safeParse({ reportEmailId: id }).success).toBe(true);
    expect(jobs[2]?.queue.data.safeParse({ reportEmailId: id, to: 'a@b.c' }).success).toBe(false);
  });

  it('can read every warehouse table a report offers', () => {
    const fed = new Set(reportContributions.flatMap(({ tables }) => Object.keys(tables)));
    // Worked out from the other tables, not read from a tool.
    const made = new Set(['commitment_month', 'date']);
    expect(
      Object.keys(warehouseTables).filter((table) => !fed.has(table) && !made.has(table)),
    ).toEqual([]);
  });
});
