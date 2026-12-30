// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What crm's server entry point promises without a database: which routes it
// answers, that each needs a crm permission the reviewer role lacks and that
// the merge routes need step-up, that nothing but a route reaches the merge
// executor (architecture rule 9), and that its subject access columns stay in
// step with the classification map, which a module may not import.

import { readdirSync, readFileSync } from 'node:fs';

import { permissionsFor } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { classification, subjectPaths } from '../../../../packages/db/classification.ts';
import {
  crmRoutes,
  importRoutes,
  droppedEmailRoutes,
  mailLogRoutes,
  organisationTaskRoutes,
  segmentFields,
} from '../contracts/index.ts';
import * as server from './index.ts';
import { subjectTables } from './subject-data.ts';

const handlers = server.crmHandlers({} as server.CrmDependencies);

/** Routes another task owns, or that wait for a schema or a decision; the platform answers the task routes. */
const notBuilt = [
  ...Object.keys(importRoutes),
  ...Object.keys(mailLogRoutes),
  ...Object.keys(droppedEmailRoutes),
  ...Object.keys(organisationTaskRoutes),
  // crmNewRecordHandlers answers these, with party's new-record contract.
  'findSimilarRecords',
  'addRecord',
];

describe('crm routes', () => {
  const built = Object.entries(crmRoutes).filter(([name]) => !notBuilt.includes(name));

  it('answers every route this task builds, and none by accident', () => {
    // The `replay` readers answer a repeated key's request; they are not routes.
    const answered = Object.keys(handlers).filter((name) => !name.startsWith('replay'));
    expect(answered.sort()).toEqual(built.map(([name]) => name).sort());
  });

  it.each(built)('%s needs a crm permission that a reviewer does not hold', (_name, route) => {
    expect(route.module).toBe('crm');
    expect(permissionsFor(['reviewer'], 'console')).not.toContain(route.permission);
    expect(permissionsFor(['programme_manager'], 'console')).toContain(route.permission);
  });

  it('asks for step-up on the merge routes and on no other', () => {
    const stepUp = built.filter(([, route]) => 'stepUp' in route).map(([name]) => name);
    expect(stepUp.sort()).toEqual(['confirmMerge', 'previewMerge', 'reverseMerge']);
  });

  it('has no timer for a merge to hide in, and only the import and the two events as jobs; the audience reader only reads', () => {
    expect(Object.keys(server).sort()).toEqual([
      'crmAudiences',
      'crmErasure',
      'crmHandlers',
      'crmImportHandlers',
      'crmImportParser',
      'crmImports',
      'crmMailLogHandlers',
      'crmNewRecordHandlers',
      'crmRepoint',
      'crmSubjectData',
      'crmTimelineEvents',
      'crmWarehouse',
      'interactionProposal',
      'mailLogAddress',
      'newMailLogToken',
      'organisationTasks',
    ]);
  });
});

describe('crm new-record routes', () => {
  it('answers finding similar records and adding one, and replays an add', () => {
    const adding = server.crmNewRecordHandlers(
      {} as server.CrmDependencies,
      {} as server.NewRecordParties,
    );
    expect(Object.keys(adding).sort()).toEqual(['addRecord', 'findSimilarRecords', 'replayRecord']);
  });
});

describe('crm import routes', () => {
  const handlers = server.crmImportHandlers(
    {} as server.CrmDependencies,
    {} as server.ImportDependencies,
  );

  it("answers every import route but the upload, which the platform's file store answers, and replays a confirmation", () => {
    expect(Object.keys(handlers).sort()).toEqual(
      [
        ...Object.keys(importRoutes).filter((name) => name !== 'uploadImportFile'),
        'importResult',
      ].sort(),
    );
  });

  it.each(Object.entries(importRoutes))(
    '%s needs the import permission, which a reviewer does not hold',
    (_name, route) => {
      expect(route.permission).toBe('crm.imports.run');
      expect(permissionsFor(['reviewer'], 'console')).not.toContain(route.permission);
      expect(permissionsFor(['programme_manager'], 'console')).toContain(route.permission);
    },
  );

  it('asks for step-up to upload, start and confirm, and for nothing to read', () => {
    const stepUp = Object.entries(importRoutes)
      .filter(([, route]) => 'stepUp' in route)
      .map(([name]) => name);
    expect(stepUp.sort()).toEqual(['confirmImport', 'startImport', 'uploadImportFile']);
  });

  it('is idempotent where it creates', () => {
    expect(importRoutes.startImport.idempotent).toBe(true);
    expect(importRoutes.confirmImport.idempotent).toBe(true);
  });
});

describe('crm logged email routes', () => {
  const handlers = server.crmMailLogHandlers({} as server.CrmDependencies, {
    address: undefined,
    grantLabels: () => Promise.resolve(new Map()),
    memberName: () => Promise.resolve(null),
    applicants: () => Promise.resolve(new Map()),
    read: () => Promise.reject(new Error('Not read here.')),
  });

  it("answers every route but the attachment download, which the platform's file store answers", () => {
    const helpers = ['loggedEmailFile', 'readEmail', 'auditView', 'replayDroppedEmail'];
    const answered = Object.keys(handlers).filter((name) => !helpers.includes(name));
    expect(answered.sort()).toEqual(
      Object.keys({ ...mailLogRoutes, ...droppedEmailRoutes })
        .filter((name) => name !== 'downloadLoggedEmailFile')
        .sort(),
    );
  });

  it('keeps the logging address to admins, behind step-up to change it', () => {
    expect(mailLogRoutes.getMailLog.permission).toBe('crm.mail_log.manage');
    expect(permissionsFor(['tenant_admin'], 'console')).toContain('crm.mail_log.manage');
    expect(permissionsFor(['programme_manager'], 'console')).not.toContain('crm.mail_log.manage');
    const stepUp = Object.entries(mailLogRoutes)
      .filter(([, route]) => 'stepUp' in route)
      .map(([name]) => name);
    expect(stepUp).toEqual(['changeMailLog']);
  });

  it('makes a logging address token of 16 base32 letters, new each time', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => server.newMailLogToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(/^[a-z2-7]{16}$/);
    expect(
      server.mailLogAddress({ domain: 'log.example.org', localPart: 'log' }, 'abcdefgh23456712'),
    ).toBe('log+abcdefgh23456712@log.example.org');
  });
});

describe('crm segment filters', () => {
  it('stay on fields the classification map calls public or internal', () => {
    const levels: string[] = Object.values(segmentFields).map(({ sensitivity }) => sensitivity);
    expect(levels.every((level) => level === 'public' || level === 'internal')).toBe(true);
  });
});

describe('crm subject tables', () => {
  it.each(Object.entries(subjectTables))(
    '%s lists every classified column with its sensitivity',
    (table, { columns }) => {
      const mapped = Object.entries(classification[table] ?? {}).map(
        ([column, { sensitivity }]) => [column, sensitivity],
      );
      expect([...columns].sort()).toEqual(mapped.sort());
    },
  );

  it.each(Object.entries(subjectTables))(
    '%s is read by its party subject path',
    (table, { subjectColumn }) => {
      expect(subjectPaths[table]).toEqual(
        typeof subjectColumn === 'string'
          ? { kind: 'party', column: subjectColumn }
          : { kind: 'parties', columns: subjectColumn },
      );
    },
  );

  it('reads party only through its server contract, never from a party table (ADR 0016)', () => {
    const files = readdirSync(import.meta.dirname).filter(
      (name) => name.endsWith('.ts') && !name.includes('.test.'),
    );
    expect(files).toContain('search.ts');
    for (const name of files) {
      const source = readFileSync(`${import.meta.dirname}/${name}`, 'utf8');
      expect(source, name).not.toMatch(/['"`]party\.[a-z_]+/);
    }
  });
});
