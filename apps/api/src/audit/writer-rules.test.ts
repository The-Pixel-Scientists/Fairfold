// SPDX-License-Identifier: AGPL-3.0-or-later

import { privacySubjectRules } from '@pixel-scientists/privacy/server';
import { describe, expect, it } from 'vitest';

import {
  auditEventCheck,
  createAuditWriter,
  type AuditEvent,
  type SubjectRules,
} from './writer.ts';

const entityId = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';
const subjectPartyId = '7d3c2b1a-0f9e-4d8c-b7a6-5e4d3c2b1a09';
const noSubject = 'The audit event has no subject.';

/** The check's refusal of the event, or `passes`. */
function outcome(rules: SubjectRules, action: string, subject?: string): string {
  const event: AuditEvent = {
    action: action as AuditEvent['action'],
    entityId,
    ...(subject === undefined ? {} : { subjectPartyId: subject }),
  };
  try {
    auditEventCheck(rules)(event);
    return 'passes';
  } catch (error) {
    return (error as Error).message;
  }
}

describe('auditEventCheck', () => {
  it("refuses an action without a subject when a module's rule gives it one", () => {
    expect(outcome(privacySubjectRules, 'privacy.rights_request.created')).toBe(noSubject);
    expect(outcome(privacySubjectRules, 'privacy.request_task.completed')).toBe(noSubject);
    expect(outcome(privacySubjectRules, 'privacy.rights_request.created', subjectPartyId)).toBe(
      'passes',
    );
  });

  it('passes an action whose module rule gives it no subject, and keeps the built-in rules', () => {
    expect(outcome(privacySubjectRules, 'privacy.dpia.created')).toBe('passes');
    expect(outcome(privacySubjectRules, 'party.person.created')).toBe(noSubject);
    expect(outcome(privacySubjectRules, 'grants.programme.created')).toBe('passes');
  });

  it('with no module rules, checks only the built-in rules, as before', () => {
    expect(outcome({}, 'privacy.rights_request.created')).toBe('passes');
    expect(outcome({}, 'party.person.created')).toBe(noSubject);
    expect(outcome({}, 'grants.application.viewed')).toBe(noSubject);
    expect(outcome({}, 'grants.programme.created')).toBe('passes');
    expect(outcome({}, 'grants.nothing.happened')).toBe(
      "Audit action is not in any module's list.",
    );
    expect(outcome({}, 'grants.programme.created', 'not-a-uuid')).toBe(
      'Audit subject party id is not a UUID.',
    );
  });
});

describe('createAuditWriter', () => {
  it.each([
    ['party.person.created', { none: 'A module saying otherwise.' }],
    ['grants.application.viewed', privacySubjectRules['privacy.rights_request.created']],
  ] as const)('refuses a second rule for %s', (action, rule) => {
    expect(() => createAuditWriter({ ...privacySubjectRules, [action]: rule })).toThrow(
      `The audit subject rule for ${action} is defined twice.`,
    );
  });

  it('builds with module rules for actions no built-in rule covers', () => {
    expect(() => createAuditWriter(privacySubjectRules)).not.toThrow();
  });
});
