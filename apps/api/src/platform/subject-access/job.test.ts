// SPDX-License-Identifier: AGPL-3.0-or-later

import { isAuditAction } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { auditEventCheck } from '../../audit/writer.ts';
import { subjectAccessQueue } from './job.ts';

const id = '0b8f3a52-6c1d-4e7a-9f20-3d5c8e1b7a64';

describe('the subject access queue', () => {
  it("is migration 0029's tenant queue, and its payload is the request's id alone", () => {
    expect(subjectAccessQueue).toMatchObject({
      name: 'platform.subject_access_export',
      kind: 'tenant',
    });
    expect(subjectAccessQueue.data.safeParse({ jobRequest: id }).success).toBe(true);
    expect(subjectAccessQueue.data.safeParse({ jobRequest: id, partyId: id }).success).toBe(false);
    expect(subjectAccessQueue.data.safeParse({ jobRequest: 'Ada Lovelace' }).success).toBe(false);
  });

  it('writes only audit actions that are registered, so a failure is never lost to the writer', () => {
    for (const action of ['platform.subject_access.completed', 'platform.subject_access.failed']) {
      expect(isAuditAction(action), action).toBe(true);
    }
    const check = auditEventCheck({});
    expect(() => {
      check({ action: 'platform.subject_access.failed', entityId: id });
    }).not.toThrow();
  });
});
