// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { atlasAuditActions } from '../contracts/index.ts';
import { atlasSubjectRules } from './audit.ts';

it('gives every action a rule, and none names a person', () => {
  expect(Object.keys(atlasSubjectRules).sort()).toEqual([...atlasAuditActions].sort());
  for (const rule of Object.values(atlasSubjectRules)) expect(rule).toHaveProperty('none');
});
