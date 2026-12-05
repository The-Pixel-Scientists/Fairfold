// SPDX-License-Identifier: AGPL-3.0-or-later

import { crmRoutes } from '@pixel-scientists/crm/contracts';
import { describe, expect, it } from 'vitest';

import { Secret } from '../config.ts';
import { moduleDependencies } from '../modules.ts';
import { crmComposition, crmWithImportRoutes } from './crm.ts';

const withSecret = moduleDependencies({
  settings: {
    crm: { previewSecret: new Secret('a-test-secret-that-is-at-least-32-bytes') },
    marketing: undefined,
    forms: undefined,
    assure: { registryKeys: {}, sanctionsListUrl: undefined },
  },
});

/** Routes held back: party's unmerge, and the import, which has no CSV file type to start from. */
const imports = ['startImport', 'getImport', 'listImportRows', 'confirmImport'] as const;
const unregistered = ['reverseMerge', ...imports] as const;

const names = (composition: ReturnType<typeof crmComposition>) =>
  (composition.routes ?? []).map(({ contract }) => `${contract.method} ${contract.path}`).sort();

describe('the crm composition', () => {
  it('registers every crm route that has a handler, and no other', () => {
    const wanted = Object.entries(crmRoutes)
      .filter(([name]) => !(unregistered as readonly string[]).includes(name))
      .map(([, { method, path }]) => `${method} ${path}`)
      .sort();

    expect(names(crmComposition(withSecret))).toEqual(wanted);
  });

  it('leaves out the merge routes that sign a preview when no secret is set', () => {
    const composition = crmComposition(moduleDependencies({}));

    expect(names(composition)).not.toContain('POST /console/crm/merges/preview');
    expect(names(composition)).not.toContain('POST /console/crm/merges');
    expect(names(composition)).toContain('GET /console/crm/merges/:mergeRecordId');
  });

  it('gives the worker the import parse job and the timeline event queue, with or without a secret', () => {
    for (const deps of [withSecret, moduleDependencies({})]) {
      expect(crmComposition(deps).jobs?.map(({ queue }) => queue.name)).toEqual([
        'crm.import_parse',
        'events.crm',
      ]);
    }
  });

  it('leaves the import routes out until the file service stores CSV files, and has them in the held-back composition', () => {
    const importPath = ({ contract }: { contract: { path: string } }) =>
      contract.path.startsWith('/console/crm/imports');

    expect((crmComposition(withSecret).routes ?? []).filter(importPath)).toEqual([]);
    expect(names(crmWithImportRoutes(withSecret))).toEqual(
      [
        ...names(crmComposition(withSecret)),
        ...imports.map((name) => {
          const { method, path } = crmRoutes[name];
          return `${method} ${path}`;
        }),
      ].sort(),
    );
  });

  it('puts the import behind its permission, and gives each route that takes a key a replay', () => {
    const routes = (crmWithImportRoutes(withSecret).routes ?? []).filter(({ contract }) =>
      contract.path.startsWith('/console/crm/imports'),
    );

    expect(routes).toHaveLength(4);
    for (const { contract } of routes) {
      expect(contract).toMatchObject({ permission: 'crm.imports.run', module: 'crm' });
    }
    expect(routes.filter(({ replay }) => replay !== undefined)).toHaveLength(2);
  });

  it('contributes crm to erasure whether or not a tenant has it on', () => {
    expect(crmComposition(withSecret).erasure?.map(({ module }) => module)).toEqual(['crm']);
  });

  it('contributes crm to the party merge and to subject access', () => {
    const composition = crmComposition(withSecret);

    expect(composition.subjectData?.map(({ module }) => module)).toEqual(['crm']);
    expect(composition.repoints?.map(({ module }) => module)).toEqual(['crm']);
    expect(composition.subjectRules).toBeUndefined();
  });
});
