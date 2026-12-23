// SPDX-License-Identifier: AGPL-3.0-or-later

import { privacyRoutes } from '@pixel-scientists/privacy/contracts';
import { privacySubjectRules } from '@pixel-scientists/privacy/server';
import { describe, expect, it } from 'vitest';

import { moduleDependencies } from '../modules.ts';
import { privacyComposition } from './privacy.ts';

const composition = privacyComposition(moduleDependencies({}));
const names = (composition.routes ?? []).map(
  ({ contract }) => `${contract.method} ${contract.path}`,
);

describe('the privacy composition', () => {
  it('registers every privacy route, and no other', () => {
    const wanted = Object.values(privacyRoutes).map(({ method, path }) => `${method} ${path}`);

    expect(names.sort()).toEqual(wanted.sort());
  });

  it('gives each idempotent route a replay and no other', () => {
    for (const { contract, replay } of composition.routes ?? []) {
      const idempotent = (contract as { idempotent?: true }).idempotent === true;
      expect(replay !== undefined, contract.path).toBe(idempotent);
    }
  });

  it('puts every route behind a privacy permission, for staff in the console or the person themselves in the portal', () => {
    for (const { contract } of composition.routes ?? []) {
      const portal = contract.path.startsWith('/portal/');
      expect(contract.audience).toBe(portal ? 'portal' : 'console');
      if (portal) expect(contract.scope).toBe('own_person');
      expect(contract.module).toBe('privacy');
      expect(contract.permission, contract.path).toMatch(/^privacy\./);
    }
  });

  it('asks for a recent sign-in before an export or an erasure starts', () => {
    for (const suffix of ['/export', '/erasure']) {
      const start = composition.routes?.find(
        ({ contract }) => contract.method === 'POST' && contract.path.endsWith(suffix),
      )?.contract;

      expect(start, suffix).toMatchObject({ stepUp: true });
    }
  });

  it('holds the consent history under the permission party checks again', () => {
    const read = composition.routes?.find(({ contract }) =>
      contract.path.endsWith('/consent-history'),
    )?.contract;

    expect(read).toMatchObject({ method: 'GET', permission: 'privacy.requests.manage' });
  });

  it('contributes privacy to erasure whether or not a tenant has it on', () => {
    expect(composition.erasure?.map(({ module }) => module)).toEqual(['privacy']);
  });

  it('contributes privacy to the party merge, gives the audit writer its subject rules, and gives subject access its rows', () => {
    expect(composition.subjectRules).toBe(privacySubjectRules);
    expect(composition.subjectData?.map(({ module }) => module)).toEqual(['privacy']);
    expect(composition.repoints?.map(({ module }) => module)).toEqual(['privacy']);
  });
});
