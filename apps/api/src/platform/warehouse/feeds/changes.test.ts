// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { toolsTouched } from './changes.ts';

const contributions = [
  { module: 'party' },
  { module: 'grants', alsoReads: ['finance'] },
  { module: 'finance' },
  { module: 'crm', alsoReads: ['party'] },
  { module: 'impact' },
] as const;

const touched = (...actions: string[]) => {
  const tools = toolsTouched(actions, contributions);
  return tools === 'every' ? tools : [...tools];
};

describe('the tools a run reads again', () => {
  it('are those whose own records changed', () => {
    expect(touched('impact.result.recorded', 'impact.target.saved')).toEqual(['impact']);
    expect(touched()).toEqual([]);
  });

  it('include a tool built from another tool’s records', () => {
    expect(touched('finance.payment_run.paid')).toEqual(['grants', 'finance']);
    expect(touched('party.organisation.updated')).toEqual(['party', 'crm']);
  });

  it('include organisations and people when CRM changed them', () => {
    expect(touched('crm.list.created')).toEqual(['party', 'crm']);
  });

  it('are none when somebody only looked, signed in or changed what the warehouse does not hold', () => {
    expect(
      touched(
        'grants.application.viewed',
        'crm.party.found',
        'forms.form.responses_exported',
        'platform.auth.signed_in',
        'platform.warehouse_feed.run_requested',
        'insight.report.run',
        'connect.webhook.created',
      ),
    ).toEqual([]);
  });

  it.each([
    'party.party.merged',
    'party.party.erased',
    'crm.merge.reversed',
    'platform.module.switched_off',
    'platform.tenant.updated',
    'platform.retention.applied',
    'platform.erasure.completed',
  ])('are all of them after %s', (action) => {
    expect(touched('impact.result.recorded', action)).toBe('every');
  });
});
