// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { isViewAction } from './views.ts';

describe('isViewAction', () => {
  it('knows an event that only says somebody looked', () => {
    for (const action of [
      'grants.application.viewed',
      'grants.application.messages_viewed',
      'assure.lookup.officers_viewed',
      'crm.party.found',
      'crm.logged_email.listed',
      'crm.merge.previewed',
    ]) {
      expect(isViewAction(action), action).toBe(true);
    }
  });

  it('keeps every change, and anything that left the service', () => {
    for (const action of [
      'party.person.updated',
      'party.person.unlisted',
      'governance.risk.reviewed',
      'grants.export.downloaded',
      'platform.warehouse.exported',
      'platform.auth.sign_in_succeeded',
      'platform.break_glass.reviewed',
    ]) {
      expect(isViewAction(action), action).toBe(false);
    }
  });
});
