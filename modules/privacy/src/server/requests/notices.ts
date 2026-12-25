// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emails a request sends as things happen to it (migration 0433):
// `received` tells the staff who may manage requests that one has arrived
// from the portal, and `message` tells the other side that something is
// waiting for them. `file` tells the person that a file has been added for
// them to download (migration 0467). Each is one `privacy.request_reminder` row for one
// member, whose key holds the day, so a busy conversation sends each person
// one email a day at most. An email about a file that did not go, because the
// file was taken back first, is sent for the next one that day. The worker
// sends them (reminders.ts), and none says what was asked or written.

import { privacyDb, type PrivacyContext, type PrivacyDependencies, type Tx } from '../context.ts';

type Notices = Pick<PrivacyDependencies, 'queueReminder' | 'requestManagers'>;

async function tell(
  deps: Notices,
  tx: Tx,
  context: PrivacyContext,
  notice: {
    readonly requestId: string;
    readonly kind: 'received' | 'message' | 'file';
    readonly today: string;
    readonly recipients: readonly string[];
  },
): Promise<void> {
  if (notice.recipients.length === 0) return;
  const rows = await privacyDb(tx)
    .insertInto('privacy.request_reminder')
    .values((eb) =>
      notice.recipients.map((membershipId) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        request_id: notice.requestId,
        kind: notice.kind,
        due_on: notice.today,
        recipient_membership_id: membershipId,
      })),
    )
    .onConflict((oc) => {
      const once = oc.columns(['request_id', 'kind', 'due_on', 'recipient_membership_id']);
      return notice.kind === 'file'
        ? once
            .doUpdateSet({ status: 'pending', outcome_code: null })
            .where('privacy.request_reminder.status', 'in', ['skipped', 'failed'])
        : once.doNothing();
    })
    .returning('id')
    .execute();
  for (const { id } of rows) await deps.queueReminder(tx, context, id);
}

/** Tells everyone who may manage requests, but not the member who did it. */
export const tellManagers = async (
  deps: Notices,
  tx: Tx,
  context: PrivacyContext,
  notice: {
    readonly requestId: string;
    readonly kind: 'received' | 'message';
    readonly today: string;
  },
): Promise<void> =>
  tell(deps, tx, context, {
    ...notice,
    recipients: (await deps.requestManagers(tx)).filter((id) => id !== context.membership.id),
  });

/** Tells the person who sent the request that there is an update to read, or a file to download. */
export const tellSender = (
  deps: Notices,
  tx: Tx,
  context: PrivacyContext,
  notice: {
    readonly requestId: string;
    readonly sentBy: string;
    readonly today: string;
    readonly kind?: 'message' | 'file';
  },
): Promise<void> =>
  tell(deps, tx, context, {
    requestId: notice.requestId,
    kind: notice.kind ?? 'message',
    today: notice.today,
    recipients: [notice.sentBy],
  });
