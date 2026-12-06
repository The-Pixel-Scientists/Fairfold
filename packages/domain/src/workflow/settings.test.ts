// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { checkRoute } from '../api/route.ts';
import { approvalSettingsRoutes, approverCountSchema, setApprovers } from './settings.ts';

describe('approval settings routes', () => {
  it('keep every route rule, under the settings permission', () => {
    for (const route of Object.values(approvalSettingsRoutes)) {
      expect(checkRoute(route), route.method).toEqual([]);
      expect(route).toMatchObject({
        audience: 'console',
        module: 'platform',
        scope: 'tenant',
        permission: 'platform.settings.manage',
      });
    }
  });

  it('need step-up to change a count', () => {
    expect(setApprovers.stepUp).toBe(true);
  });

  it('take a workflow, a step and a count from 1 to 5, and nothing else', () => {
    const body = { key: 'finance.payment_run', stepId: 'approve_run', approvers: 1 };
    expect(approverCountSchema.safeParse(body).success).toBe(true);
    for (const wrong of [
      { ...body, approvers: 0 },
      { ...body, approvers: 6 },
      { ...body, approvers: 1.5 },
      { ...body, minApprovers: 1 },
      { ...body, tenantId: '00000000-0000-4000-8000-0000000000aa' },
    ]) {
      expect(approverCountSchema.safeParse(wrong).success).toBe(false);
    }
  });
});
