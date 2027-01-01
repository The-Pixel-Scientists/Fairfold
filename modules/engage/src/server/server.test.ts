// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What engage's server entry point promises without a database: which
// routes it answers, that each needs an engage permission a reviewer lacks,
// that every audit action says why it names no subject (ADR 0027), that its
// subject access columns stay in step with the classification map, which a
// module may not import, and that it reads no other module's tables (ADR
// 0016).

import { readdirSync, readFileSync } from 'node:fs';

import { permissionsFor } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { classification, subjectPaths } from '../../../../packages/db/classification.ts';
import { engageAuditActions, engageRoutes } from '../contracts/index.ts';
import * as server from './index.ts';
import { pictureTable, subjectTables } from './subject-data.ts';

const handlers = server.engageHandlers({} as server.EngageDependencies);

describe('engage routes', () => {
  it('answers every route, and none by accident', () => {
    // The composition answers a history from the audit log, and a replayed upload is not a route.
    const elsewhere = Object.keys(engageRoutes).filter((name) => name.endsWith('History'));
    const { replayStoryPicture, ...answered } = handlers;
    expect(replayStoryPicture).toBeTypeOf('function');
    expect([...Object.keys(answered), ...elsewhere].sort()).toEqual(
      Object.keys(engageRoutes).sort(),
    );
  });

  it.each(Object.entries(engageRoutes))(
    '%s needs an engage permission that a reviewer does not hold',
    (_name, route) => {
      expect(route.module).toBe('engage');
      expect(permissionsFor(['reviewer'], 'console')).not.toContain(route.permission);
      expect(permissionsFor(['programme_manager'], 'console')).toContain(route.permission);
    },
  );

  it('lets an analyst read and nothing more', () => {
    const analyst = permissionsFor(['analyst'], 'console');
    const open = Object.entries(engageRoutes)
      .filter(([, route]) => analyst.includes(route.permission))
      .map(([name]) => name);
    expect(open.sort()).toEqual([
      'estimateAudience',
      'getEngageOverview',
      'getEvent',
      'getEventHistory',
      'getFormReplies',
      'getMailing',
      'getMailingHistory',
      'getMailingService',
      'getStory',
      'getStoryHistory',
      'getStoryPicture',
      'getTemplateHistory',
      'listAttendance',
      'listAudienceOptions',
      'listDeliveries',
      'listEventChoices',
      'listEvents',
      'listMailingServicePeople',
      'listMailings',
      'listPersonDeliveries',
      'listPublishedStories',
      'listStories',
      'listTemplates',
    ]);
  });

  it('needs the send permission, not the write one, to send or cancel', () => {
    expect(engageRoutes.sendMailing.permission).toBe('engage.mailings.send');
    expect(engageRoutes.cancelMailing.permission).toBe('engage.mailings.send');
    expect(engageRoutes.retryMailing.permission).toBe('engage.mailings.send');
  });
});

it('each engage audit action finds its subject or says why it has none, and no other is listed', () => {
  expect(Object.keys(server.engageSubjectRules).sort()).toEqual([...engageAuditActions].sort());
  for (const [action, rule] of Object.entries(server.engageSubjectRules)) {
    if ('none' in rule) expect(rule.none.length, action).toBeGreaterThan(0);
    // Only a consent's and an attendance row's events are about a person.
    else expect(action, action).toMatch(/^engage\.(?:story_consent|event_attendee)\./);
  }
});

describe('engage subject tables', () => {
  it.each(Object.entries(subjectTables))(
    '%s lists every classified column with its class',
    (table, { columns, personal = [] }) => {
      const mapped = Object.entries(classification[table] ?? {});
      expect([...columns].sort()).toEqual(mapped.map(([column]) => column).sort());
      for (const [column, { sensitivity }] of mapped) {
        expect(sensitivity, column).toBe(personal.includes(column) ? 'personal' : 'internal');
      }
    },
  );

  it.each(Object.entries(subjectTables))(
    '%s is read by its party subject path',
    (table, { subjectColumn }) => {
      expect(subjectPaths[table]).toEqual({ kind: 'party', column: subjectColumn });
    },
  );

  it('covers every engage table that has a subject path', () => {
    const withSubject = Object.entries(subjectPaths)
      .filter(([table, path]) => table.startsWith('engage.') && path.kind !== 'none')
      .map(([table]) => table);
    expect([...Object.keys(subjectTables), pictureTable.table].sort()).toEqual(withSubject.sort());
  });

  it('answers who is in a picture with every classified column, and what the picture shows', () => {
    const internal = (table: string) =>
      Object.entries(classification[table] ?? {})
        .filter(([, { sensitivity }]) => sensitivity === 'internal')
        .map(([column]) => column);
    expect([...pictureTable.columns].sort()).toEqual(internal(pictureTable.table).sort());
    expect(internal('engage.story_picture')).toEqual(
      expect.arrayContaining([...pictureTable.words]),
    );
    expect(subjectPaths[pictureTable.table]).toMatchObject({ table: 'engage.story_consent' });
  });

  it('reads party and crm only through their servers, never from their tables (ADR 0016)', () => {
    const files = readdirSync(import.meta.dirname).filter(
      (name) => name.endsWith('.ts') && !name.includes('.test.'),
    );
    expect(files).toContain('sending.ts');
    for (const name of files) {
      const source = readFileSync(`${import.meta.dirname}/${name}`, 'utf8');
      expect(source, name).not.toMatch(/['"`](?:party|crm|grants|forms)\.[a-z_]+/);
    }
  });
});
