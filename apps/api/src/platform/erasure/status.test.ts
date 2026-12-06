// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The monitoring count in an erasure event is left out for a reader who may
// not disclose monitoring (ADR 0032), and nothing else is touched.

import { describe, expect, it } from 'vitest';

import { countsAsChanges, countsFromChanges, withoutMonitoringCount } from './status.ts';

const counts = { 'party.person': 1, 'grants.application': 2, 'grants.monitoring_response': 1 };

describe('withoutMonitoringCount', () => {
  it('drops the monitoring count and keeps every other count', () => {
    const changes = withoutMonitoringCount(countsAsChanges(counts), false);

    expect(JSON.stringify(changes)).not.toContain('monitoring');
    expect(countsFromChanges(changes)).toEqual({ 'party.person': 1, 'grants.application': 2 });
  });

  it('keeps it for a reader who may disclose monitoring', () => {
    const changes = countsAsChanges(counts);

    expect(withoutMonitoringCount(changes, true)).toBe(changes);
    expect(countsFromChanges(changes)).toEqual(counts);
  });

  it('leaves changes that are not an object as they are', () => {
    expect(withoutMonitoringCount(null, false)).toBeNull();
  });
});
