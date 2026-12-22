// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring events are withheld from every reader without both
// `platform.audit.read` and `grants.monitoring.disclose` (ADR 0032), and the
// withheld entity type covers every monitoring action.

import {
  auditEntityType,
  permissionsFor,
  type Permission,
} from '@pixel-scientists/domain/platform';
import { grantsAuditActions } from '@pixel-scientists/grants/contracts';
import { peopleSubjectRules } from '@pixel-scientists/people/server';
import { describe, expect, it } from 'vitest';

import { withheldEntityTypes } from './withheld.ts';

const withheldFrom = (permissions: readonly Permission[]) =>
  withheldEntityTypes(new Set(permissions));

describe('withheldEntityTypes', () => {
  it.each<[string, Permission[]]>([
    ['no permission', []],
    ['only platform.audit.read', ['platform.audit.read']],
    ['only platform.audit.export', ['platform.audit.export']],
    ['only grants.monitoring.disclose', ['grants.monitoring.disclose']],
  ])('withholds monitoring events from a reader with %s', (_, permissions) => {
    expect(withheldFrom(permissions)).toEqual(['grants.monitoring', 'people.monitoring']);
  });

  it('withholds nothing from a reader with both permissions', () => {
    expect(withheldFrom(['platform.audit.read', 'grants.monitoring.disclose'])).toEqual([]);
  });

  it('follows the roles: an administrator alone is refused, with the data protection lead role is not', () => {
    const withheldFor = (roles: string[]) =>
      withheldEntityTypes(new Set(permissionsFor(roles, 'console')));
    expect(withheldFor(['tenant_admin'])).toEqual(['grants.monitoring', 'people.monitoring']);
    expect(withheldFor(['data_protection_lead'])).toEqual([
      'grants.monitoring',
      'people.monitoring',
    ]);
    expect(withheldFor(['tenant_admin', 'data_protection_lead'])).toEqual([]);
  });

  it('covers every equality monitoring action', () => {
    const monitoring = [...grantsAuditActions, ...Object.keys(peopleSubjectRules)].filter(
      (action) => action.includes('.monitoring.'),
    );
    expect(new Set(monitoring.map((action) => action.split('.')[0]))).toEqual(
      new Set(['grants', 'people']),
    );
    for (const action of monitoring) {
      expect(withheldFrom(['platform.audit.read'])).toContain(auditEntityType(action));
    }
  });
});
