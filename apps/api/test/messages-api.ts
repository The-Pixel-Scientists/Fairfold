// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Notes and conversations for integration tests: the decisions API (a mail sender
// the tests control, submissions an applicant has made, reviewers) with the
// message notification job run as the worker would run it.

import { randomUUID } from 'node:crypto';

import { withTenant } from '@pixel-scientists/db';
import type {
  ApplicantConversationDetail,
  ApplicantConversationList,
  ApplicantConversationMessage,
  StaffConversationDetail,
  StaffConversationList,
  StaffConversationMessage,
  WaitingConversationList,
} from '@pixel-scientists/grants/contracts';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow, type TestTenant } from '../../../packages/db/test/tenants.ts';
import { messageNotificationJob } from '../src/message-notifications.ts';
import { startDecisionsApi, PORTAL } from './decisions-api.ts';
import { answer, rowsOf } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';

/** Plainly synthetic text that no email, log or audit event may repeat. */
export const MESSAGE = 'Synthetic funder message: the roof survey is overdue';
export const REPLY = 'Synthetic applicant reply: the survey is booked';
export const NOTE = 'Synthetic staff note: call the chair before the panel';

export const SUBJECT = 'Synthetic subject: the roof';

/** The address a reply goes to, as a server that takes replies by email gives it. */
export const replyAddress = (token: string) => `records+${token}@log.example.org`;

export async function startMessagesApi(
  port: string,
  modules?: Parameters<typeof startDecisionsApi>[1],
  files?: Parameters<typeof startDecisionsApi>[2],
) {
  const t = await startDecisionsApi(port, modules, files);
  const { handler } = messageNotificationJob({
    sender: t.mail.sender,
    portalOrigin: PORTAL,
    replyAddress,
  });

  /** A submission by `applicant`, whose person has a name and an address. */
  async function submitted(applicant: Member = t.ann, email = `ada-${randomUUID()}@example.org`) {
    const round = await t.reviewRound();
    const id = await t.submission(round, applicant);
    await t.personOf(applicant, 'Ada', email);
    return { round, id, email };
  }

  /** Somebody else who works on the application, as one who took up an invitation does. */
  async function colleague(
    applicationId: string,
    givenName = 'Tom',
    email = `tom-${randomUUID()}@example.org`,
  ) {
    const member = await addMember(t.tenantA, 'portal', 'applicant');
    const personId = await asMigratorIn(t.tenantA.id, async (client) => {
      const person = await addPerson(client, t.tenantA, {
        user_id: member.userId,
        given_name: givenName,
        email,
      });
      const id = await insertRow(client, 'grants.application_colleague', {
        tenant_id: t.tenantA.id,
        application_id: applicationId,
        email,
        invited_by: t.ann.membershipId,
      });
      await client.query('UPDATE grants.application_colleague SET person_id = $2 WHERE id = $1', [
        id,
        person,
      ]);
      return person;
    });
    return { member, personId, email };
  }

  /** The colleague leaves the application, as one who is taken off it does. */
  const leaves = (personId: string) =>
    asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE grants.application_colleague SET ending = 'left' WHERE person_id = $1", [
        personId,
      ]),
    );

  const staffPath = (id: string, tail = '') => `/console/submissions/${id}/conversations${tail}`;
  const mine = (id: string, tail = '') => `/portal/applications/${id}/conversations${tail}`;
  const notesPath = (id: string) => `/console/submissions/${id}/notes`;

  const startStaff = (
    id: string,
    change: {
      subject?: string;
      body?: string;
      personId?: string | null;
      wordsInEmail?: boolean;
    } = {},
    member: Member = t.managerA,
    key?: string,
  ) =>
    t.send(
      member,
      'POST',
      staffPath(id),
      { subject: SUBJECT, body: MESSAGE, personId: null, wordsInEmail: true, ...change },
      'console',
      null,
      key,
    );
  const startApplicant = (
    id: string,
    change: { subject?: string; body?: string } = {},
    member: Member = t.ann,
    key?: string,
  ) =>
    t.send(
      member,
      'POST',
      mine(id),
      { subject: SUBJECT, body: REPLY, ...change },
      'portal',
      null,
      key,
    );
  const sendStaff = (
    id: string,
    conversationId: string,
    body = MESSAGE,
    member: Member = t.managerA,
    key?: string,
  ) =>
    t.send(
      member,
      'POST',
      staffPath(id, `/${conversationId}/messages`),
      { body, wordsInEmail: true },
      'console',
      null,
      key,
    );
  const sendApplicant = (
    id: string,
    conversationId: string,
    body = REPLY,
    member: Member = t.ann,
    key?: string,
  ) =>
    t.send(member, 'POST', mine(id, `/${conversationId}/messages`), { body }, 'portal', null, key);

  const staffList = (id: string, member: Member = t.managerA) =>
    answer<StaffConversationList>(t.send(member, 'GET', staffPath(id)));
  const applicantList = (id: string, member: Member = t.ann) =>
    answer<ApplicantConversationList>(t.send(member, 'GET', mine(id)));
  const staffRead = (id: string, conversationId: string, member: Member = t.managerA) =>
    answer<StaffConversationDetail>(t.send(member, 'GET', staffPath(id, `/${conversationId}`)));
  const applicantRead = (id: string, conversationId: string, member: Member = t.ann) =>
    answer<ApplicantConversationDetail>(t.send(member, 'GET', mine(id, `/${conversationId}`)));

  /** A conversation each side has started, with its first message. */
  const staffStarted = (id: string, change: Parameters<typeof startStaff>[1] = {}) =>
    answer<StaffConversationDetail>(startStaff(id, change), 201);
  const applicantStarted = (id: string, change: Parameters<typeof startApplicant>[1] = {}) =>
    answer<ApplicantConversationDetail>(startApplicant(id, change), 201);

  const inOrder = <M extends { sentAt: string }>(messages: M[]): M[] =>
    messages.sort((a, b) => a.sentAt.localeCompare(b.sentAt));

  /** Every message the caller sees on an application, whichever conversation it is in, oldest first. */
  const applicantMessages = async (
    id: string,
    member: Member = t.ann,
  ): Promise<ApplicantConversationMessage[]> => {
    const { conversations } = await applicantList(id, member);
    const read = await Promise.all(conversations.map((one) => applicantRead(id, one.id, member)));
    return inOrder(read.flatMap(({ messages }) => messages));
  };
  const staffMessages = async (id: string): Promise<StaffConversationMessage[]> => {
    const { conversations } = await staffList(id);
    const read = await Promise.all(conversations.map((one) => staffRead(id, one.id)));
    return inOrder(read.flatMap(({ messages }) => messages));
  };

  /** One notification job, as the worker's wrapper would run it: in `tenantId`, as app_worker. */
  const runNotification = (
    tenantId: string,
    job: { id?: string; notificationId: string; requestId?: string },
    crashAfter = false,
  ) =>
    withTenant(t.worker, trustedTenantId(tenantId), async (trx) => {
      await handler(trx, {
        id: job.id ?? randomUUID(),
        data: { notificationId: job.notificationId },
        context: {
          sender: t.jobs,
          requestId: job.requestId ?? randomUUID(),
          causingUserId: null,
        },
      });
      if (crashAfter) throw new Error('The worker stopped before it committed.');
    });

  /** The notification rows of these applications' threads, oldest first. */
  const notifications = (applicationIds: string[]) =>
    t.rows<{
      id: string;
      status: string;
      error_code: string | null;
      recipient_person_id: string | null;
      sent_at: Date | null;
      carries_text: boolean;
    }>(
      `SELECT n.id, n.status, n.error_code, n.recipient_person_id, n.sent_at, n.carries_text
         FROM grants.message_notification n
         JOIN app.message m ON m.id = n.message_id
         JOIN grants.application_message l ON l.thread_id = m.thread_id
        WHERE l.application_id = ANY($1) ORDER BY n.created_at, n.id`,
      [applicationIds],
    );

  /** The subjects of an application's conversations on the list of messages waiting, in order. */
  const unopened = async (id: string, member: Member = t.managerA): Promise<string[]> => {
    const subjects: string[] = [];
    for (let page = 1; ; page += 1) {
      const list = await answer<WaitingConversationList>(
        t.send(member, 'GET', `/console/waiting-conversations?page=${String(page)}`),
      );
      subjects.push(
        ...list.conversations
          .filter(({ submissionId }) => submissionId === id)
          .map(({ subject }) => subject),
      );
      if (page >= list.pages) return subjects.sort();
    }
  };

  /** The jobs waiting for these applications' notifications. */
  const waiting = (applicationIds: string[]) =>
    t.rows<{ id: string; data: Record<string, string | null> }>(
      `SELECT j.id, j.data FROM pgboss.job j
        WHERE j.name = 'grants.message_notification' AND j.state = 'created'
          AND j.data->>'notificationId' IN (
            SELECT n.id::text FROM grants.message_notification n
              JOIN app.message m ON m.id = n.message_id
              JOIN grants.application_message l ON l.thread_id = m.thread_id
             WHERE l.application_id = ANY($1))
        ORDER BY j.created_on, j.id`,
      [applicationIds],
    );

  const eventsOf = <T extends object>(
    action: string,
    entityId: string,
    tenant: TestTenant = t.tenantA,
  ) =>
    rowsOf<T>(
      tenant,
      `SELECT action, entity_id, actor_id, subject_party_id, changes FROM app.audit_event
        WHERE action = $1 AND entity_id = $2 ORDER BY occurred_at, id`,
      [action, entityId],
    );

  return {
    ...t,
    submitted,
    colleague,
    leaves,
    staffPath,
    mine,
    notesPath,
    startStaff,
    startApplicant,
    sendStaff,
    sendApplicant,
    staffList,
    applicantList,
    staffRead,
    applicantRead,
    staffStarted,
    applicantStarted,
    applicantMessages,
    staffMessages,
    runNotification,
    notifications,
    waiting,
    unopened,
    eventsOf,
  };
}

export type MessagesApi = Awaited<ReturnType<typeof startMessagesApi>>;
