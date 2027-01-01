// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Deciding something between a group's meetings, through the whole API and
// the worker's own job against the test database (ADR 0091): staff ask,
// trustees answer in the portal, whoever has not is reminded, and the
// outcome becomes a decision with the answers as its votes.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import {
  governanceMessages,
  governanceRefusals,
  type Decision,
  type DecisionList,
  type GovernanceOverview,
  type Proposal,
  type ProposalList,
  type TrusteeHome,
  type TrusteeProposal,
  type TrusteeProposals,
} from '@pixel-scientists/governance/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { interestRow } from '../../../packages/db/test/governance/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, savingFrom } from './opened-at.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 60_000 });

const PROPOSALS = '/console/board-proposals';
const PORTAL = '/portal/board/proposals';

const sent: { to: string; subject: string; text: string }[] = [];
const mail = {
  sender: {
    send: (email: { to: string; subject: string; text: string }) => {
      sent.push(email);
      return Promise.resolve({ sent: true as const });
    },
  },
  portalOrigin: 'https://portal.example.org',
};

let t: ProgrammeApi;
let worker: ReturnType<typeof createDatabase<unknown>>;

beforeAll(async () => {
  t = await startProgrammeApi('41471', mail);
  await switchModule(t.tenantA, 'governance');
  await switchModule(t.tenantB, 'governance');
  const settings = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-api-tests',
  });
}, 60_000);

afterAll(async () => {
  // Older downs refuse while a membership holds a role they never knew.
  await rowsOf(
    t.tenantA,
    "UPDATE app.membership SET roles = '{reviewer}' WHERE roles && '{analyst,trustee}'",
    [],
  );
  await worker.destroy();
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = t.managerA) =>
  t.send(member, method, url, body);

const dayFrom = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

interface Trustee {
  readonly person: string;
  readonly account: Member;
  readonly email: string;
}

interface Group {
  readonly board: string;
  readonly mary: Trustee;
  readonly noor: Trustee;
  /** Sits on the group, and has never been let into the portal. */
  readonly offline: string;
}

/** A group of three, two of whom can open the trustees' pages. */
async function aGroup(conflictRule: 'warn' | 'stop' = 'warn'): Promise<Group> {
  const { id: board } = await answer<{ id: string }>(
    send(
      'POST',
      '/console/boards',
      {
        name: `Synthetic board ${randomUUID()}`,
        kind: 'Board',
        parentId: null,
        description: '',
        quorum: 2,
        conflictRule,
      },
      t.adminA,
    ),
    201,
  );
  const seat = async (given: string, family: string) => {
    const person = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { given_name: given, family_name: family }),
    );
    await answer(
      send(
        'POST',
        `/console/boards/${board}/members`,
        { personId: person, role: 'Trustee', startedOn: null, endedOn: null, termEndsOn: null },
        t.adminA,
      ),
      201,
    );
    return person;
  };
  const trustee = async (given: string, family: string): Promise<Trustee> => {
    const email = `${given}-${randomUUID()}@example.org`.toLowerCase();
    const person = await seat(given, family);
    await answer(
      t.send(
        t.adminA,
        'POST',
        '/console/trustee-access',
        { personId: person, email },
        'console',
        new Date(),
      ),
    );
    const token = /#token=(\S+)/.exec(sent.find(({ to }) => to === email)?.text ?? '')?.[1];
    const account = { ...(await addMember(t.tenantA, 'portal', 'applicant')), email };
    // The account is theirs, so an email to the person reaches it.
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query('UPDATE party.person SET email = $2 WHERE id = $1', [person, email]),
    );
    await answer(send('POST', '/portal/board/join', { token }, account));
    return { person, account, email };
  };
  return {
    board,
    mary: await trustee('Mary', 'Seacole'),
    noor: await trustee('Noor', 'Khan'),
    offline: await seat('Emmeline', 'Pankhurst'),
  };
}

const proposalBody = (boardId: string, change: object = {}) => ({
  boardId,
  title: 'Renew the lease on the hall',
  text: 'The landlord has offered three more years at the same rent.',
  closesOn: dayFrom(5),
  subjectIds: [],
  ...change,
});

const propose = (boardId: string, change: object = {}) =>
  answer<Proposal>(send('POST', PROPOSALS, proposalBody(boardId, change)), 201);

/** What was read of it, by whoever is about to answer or record an outcome. */
const readingFrom = async (url: string, member?: Member) =>
  (await send('GET', url, undefined, member)).json<{ reading?: string }>().reading ?? 'unread';

const reply = async (who: Trustee, id: string, choice: string, change: object = {}) =>
  send(
    'PUT',
    `${PORTAL}/${id}/answer`,
    { choice, reading: await readingFrom(`${PORTAL}/${id}`, who.account), ...change },
    who.account,
  );

const see = (who: Trustee, id: string) =>
  answer<TrusteeProposal>(send('GET', `${PORTAL}/${id}`, undefined, who.account));

/** Runs the worker's job for each email waiting about a record, and clears them. */
async function run(queueName: string, key: string, recordId: string) {
  const rows = await rowsOf<{ data: Record<string, string>; start_after: Date; created_on: Date }>(
    t.tenantA,
    `DELETE FROM pgboss.job WHERE name = $1 AND data ->> $2 = $3
     RETURNING data - 'context' AS data, start_after, created_on`,
    [queueName, key, recordId],
  );
  const job = workerModuleJobs(mail).find(({ queue }) => queue.name === queueName);
  for (const { data } of rows) {
    const fields = Object.keys(job?.queue.data.shape ?? {});
    await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      Promise.resolve(
        job?.handler(trx, {
          id: randomUUID(),
          data: Object.fromEntries(Object.entries(data).filter(([name]) => fields.includes(name))),
          context: {
            sender: { insert: () => Promise.resolve(null) },
            requestId: randomUUID(),
            causingUserId: t.managerA.membershipId,
          },
        } as never),
      ),
    );
  }
  return rows;
}

const runEmails = async (proposalId: string) =>
  (await run('governance.proposal_email', 'proposalId', proposalId)).map(
    ({ data: { kind, personId } }) => ({ kind, personId }),
  );

const emailsTo = ({ email }: Trustee) =>
  sent.filter(({ to, text }) => to === email && text.includes('/board/proposals/'));

describe('asking a group to decide something', () => {
  it('emails the members who can answer, without saying what it is about', async () => {
    const group = await aGroup();
    const proposal = await propose(group.board);
    expect(proposal).toMatchObject({ status: 'open', answered: 0, asked: 3, decision: null });
    expect(proposal.people.map(({ name, hasAccess }) => [name, hasAccess]).toSorted()).toEqual([
      ['Emmeline Pankhurst', false],
      ['Mary Seacole', true],
      ['Noor Khan', true],
    ]);

    const jobs = await runEmails(proposal.id);
    expect(jobs.map(({ personId }) => personId).toSorted()).toEqual(
      [group.mary.person, group.noor.person].toSorted(),
    );
    const [email] = emailsTo(group.mary);
    expect(email?.text).toContain(
      `https://portal.example.org/${t.tenantA.slug}/board/proposals/${proposal.id}`,
    );
    expect(`${email?.subject ?? ''} ${email?.text ?? ''}`).not.toContain('lease');

    const home = await answer<TrusteeHome>(
      send('GET', '/portal/board', undefined, group.mary.account),
    );
    expect(home.proposals).toMatchObject([{ id: proposal.id, closesOn: dayFrom(5) }]);
    const overview = await answer<GovernanceOverview>(
      send('GET', '/console/governance-overview', undefined),
    );
    expect(overview.proposals.find(({ id }) => id === proposal.id)).toMatchObject({
      answered: 0,
      asked: 3,
    });
  });

  it('takes a day from today on, and organisations on the shared record', async () => {
    const { board } = await aGroup();
    const problem = await answer<Problem>(
      send('POST', PROPOSALS, proposalBody(board, { closesOn: dayFrom(-1) })),
      400,
    );
    expect(problem.errors).toEqual([
      { field: 'body.closesOn', message: governanceMessages.closesOn },
    ]);
    const unknown = await answer<Problem>(
      send('POST', PROPOSALS, proposalBody(board, { subjectIds: [randomUUID()] })),
      400,
    );
    expect(unknown.errors?.[0]?.message).toBe(governanceMessages.subjects);
  });

  it('is for staff who run meetings, in their own organisation', async () => {
    const { board } = await aGroup();
    const proposal = await propose(board);
    const analyst = await addMember(t.tenantA, 'console', 'analyst');
    expect((await send('GET', `${PROPOSALS}/${proposal.id}`, undefined, analyst)).statusCode).toBe(
      200,
    );
    expect((await send('POST', PROPOSALS, proposalBody(board), analyst)).statusCode).toBe(403);
    expectLooksMissing(
      await send('GET', `${PROPOSALS}/${proposal.id}`, undefined, t.managerB),
      await send('GET', `${PROPOSALS}/${randomUUID()}`, undefined, t.managerB),
    );
  });
});

describe('answering in the portal', () => {
  it('may be changed until it closes, and shows nobody how the others voted', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await answer(reply(group.mary, id, 'against'));
    const changed = await answer<TrusteeProposal>(reply(group.mary, id, 'for'));
    expect(changed).toMatchObject({ choice: 'for', answered: 1, asked: 3, votes: null });
    const kept = await rowsOf(
      t.tenantA,
      `SELECT v.value FROM app.earlier_value v
         JOIN governance.proposal_answer a ON a.id = v.entity_id
        WHERE a.proposal_id = $1`,
      [id],
    );
    expect(kept).toEqual([{ value: 'against' }]);

    // An answer changed in another window is not written over by an older page.
    const { reading } = changed;
    await expectChecksItsCopy<TrusteeProposal>({
      read: () => see(group.mary, id),
      at: ({ answeredAt }) => answeredAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          group.mary.account,
          `${PORTAL}/${id}/answer`,
        )({ choice: turn === 1 ? 'abstained' : 'for', reading }, openedAt),
    });

    const others = await see(group.noor, id);
    expect(others).toMatchObject({ choice: null, answered: 1, open: true });
    expect(JSON.stringify(others)).not.toContain('"for"');
    const staff = await answer<Proposal>(send('GET', `${PROPOSALS}/${id}`));
    expect(staff.people.find(({ personId }) => personId === group.mary.person)?.choice).toBe('for');

    const given = await events(t.tenantA, 'governance.proposal_answer.given');
    expect(JSON.stringify(given.map(({ changes }) => changes))).not.toMatch(/for|against/);

    await rowsOf(t.tenantA, 'UPDATE governance.proposal SET closes_on = $2 WHERE id = $1', [
      id,
      dayFrom(-1),
    ]);
    const late = await answer<Problem>(reply(group.noor, id, 'for'), 409);
    expect(late.detail).toBe(governanceRefusals.proposalClosed);
    expect(await see(group.noor, id)).toMatchObject({ open: false, status: 'open' });
  });

  it('checks an interest the trustee declared, by the rule of the group', async () => {
    for (const rule of ['warn', 'stop'] as const) {
      const group = await aGroup(rule);
      const organisation = await asMigratorIn(t.tenantA.id, async (client) => {
        const about = await addOrganisation(client, t.tenantA);
        await insertRow(
          client,
          'governance.declared_interest',
          interestRow(t.tenantA, t.adminA.membershipId, group.mary.person, {
            organisation_id: about,
          }),
        );
        return about;
      });
      const { id } = await propose(group.board, { subjectIds: [organisation] });
      expect((await see(group.mary, id)).conflict).toBe(rule);
      expect((await see(group.noor, id)).conflict).toBeNull();

      const refused = await answer<Problem>(reply(group.mary, id, 'for'), 400);
      expect(refused.errors?.[0]).toEqual(
        rule === 'stop'
          ? { field: 'body.choice', message: governanceMessages.answerStop }
          : { field: 'body.conflictConfirmed', message: governanceMessages.answerWarn },
      );
      const confirmed = await reply(group.mary, id, 'for', { conflictConfirmed: true });
      expect(confirmed.statusCode).toBe(rule === 'stop' ? 400 : 200);
      await answer(reply(group.mary, id, 'recused'));
    }
  });

  it('is for the group it was put to, and lists open ones first', async () => {
    const [group, another] = [await aGroup(), await aGroup()];
    const later = await propose(group.board, { closesOn: dayFrom(9) });
    const sooner = await propose(group.board, { closesOn: dayFrom(2) });
    const gone = await propose(group.board, { closesOn: dayFrom(1) });
    await answer(send('POST', `${PROPOSALS}/${gone.id}/withdraw`));
    const list = await answer<TrusteeProposals>(send('GET', PORTAL, undefined, group.mary.account));
    expect(list.proposals.map(({ id }) => id)).toEqual([sooner.id, later.id, gone.id]);

    expectLooksMissing(
      await send('GET', `${PORTAL}/${later.id}`, undefined, another.mary.account),
      await send('GET', `${PORTAL}/${randomUUID()}`, undefined, another.mary.account),
    );
    expect((await reply(another.mary, later.id, 'for')).statusCode).toBe(404);
    expect(
      (
        await send(
          'POST',
          `${PORTAL}/${later.id}/comments`,
          { text: 'Hello.' },
          another.mary.account,
        )
      ).statusCode,
    ).toBe(404);
    const settled = await answer<Problem>(reply(group.mary, gone.id, 'for'), 409);
    expect(settled.detail).toBe(governanceRefusals.proposalSettled);
  });

  it('takes questions the whole group can read, with who wrote each', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await answer(
      send(
        'POST',
        `${PORTAL}/${id}/comments`,
        { text: 'Is there a break clause?' },
        group.mary.account,
      ),
    );
    await answer(send('POST', `${PROPOSALS}/${id}/comments`, { text: 'Yes, after a year.' }));
    expect((await see(group.noor, id)).comments).toMatchObject([
      { name: 'Mary Seacole', staff: false, own: false, text: 'Is there a break clause?' },
      { staff: true, own: false, text: 'Yes, after a year.' },
    ]);
    expect((await see(group.mary, id)).comments.map(({ own }) => own)).toEqual([true, false]);
    const said = [
      ...(await events(t.tenantA, 'governance.proposal_comment.added')),
      ...(await events(t.tenantA, 'governance.proposal.commented')),
    ];
    expect(JSON.stringify(said.map(({ changes }) => changes))).not.toContain('clause');
  });
});

describe('telling somebody about a comment', () => {
  const COMMENTS = 'governance.comment_email';
  const staffEmail = `runs-meetings-${randomUUID()}@example.org`;
  const runComments = (recordId: string) => run(COMMENTS, 'recordId', recordId);
  const toStaffSoFar = () => sent.filter(({ to }) => to === staffEmail);

  beforeAll(async () => {
    await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { user_id: t.managerA.userId, email: staffEmail }),
    );
  });

  it('sends the staff who run meetings one email about a question, and whoever asked the answer', async () => {
    const group = await aGroup();
    const { id } = await answer<{ id: string }>(
      send('POST', '/console/board-meetings', {
        boardId: group.board,
        title: 'Autumn meeting',
        heldOn: dayFrom(9),
        location: '',
        agenda: [],
      }),
      201,
    );
    const ask = (who: Trustee, text: string) =>
      answer(send('POST', `/portal/board/meetings/${id}/comments`, { text }, who.account));
    await ask(group.mary, 'Why has the hall budget doubled?');
    await ask(group.mary, 'And who agreed it?');

    const first = await runComments(id);
    const readers = first.map(({ data }) => data);
    expect(readers.every(({ to }) => to === 'staff')).toBe(true);
    expect(readers.filter((reader) => reader.id === t.managerA.membershipId)).toHaveLength(1);
    // It waits, so that a second question or a quick answer is taken in.
    expect(first.every((row) => row.start_after > row.created_on)).toBe(true);
    const [toStaff, ...others] = toStaffSoFar();
    expect(others).toHaveLength(0);
    expect(toStaff?.subject).toContain('a question or comment to read');
    expect(JSON.stringify(toStaff)).not.toMatch(/budget|Mary/);

    await ask(group.noor, 'When is it due?');
    await answer(
      send('POST', `/console/board-meetings/${id}/comments`, { text: 'It includes the roof.' }),
    );
    const second = await runComments(id);
    expect(
      second.flatMap(({ data }) => (data.to === 'trustee' ? [data.id] : [])).toSorted(),
    ).toEqual([group.mary.person, group.noor.person].toSorted());
    // Answered before the staff's email went, so only the trustees hear.
    expect(toStaffSoFar()).toHaveLength(1);
    for (const { email } of [group.mary, group.noor]) {
      const [toTrustee, ...more] = sent.filter(
        ({ to, text }) => to === email && text.includes(`/board/meetings/${id}`),
      );
      expect(more).toHaveLength(0);
      expect(toTrustee?.subject).toContain('an answer for you');
      expect(toTrustee?.text).not.toContain('roof');
    }
    expect(
      (await events(t.tenantA, 'governance.meeting.emailed')).filter(
        ({ entity_id: entity }) => entity === id,
      ),
    ).toHaveLength(2);
  });

  it('says nothing once the question is settled, or to a trustee who has left', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await runEmails(id);
    await answer(
      send('POST', `${PORTAL}/${id}/comments`, { text: 'Is it urgent?' }, group.mary.account),
    );
    await answer(send('POST', `${PROPOSALS}/${id}/comments`, { text: 'It is.' }));
    await rowsOf(
      t.tenantA,
      'UPDATE governance.board_member SET started_on = $2, ended_on = $3 WHERE person_id = $1',
      [group.mary.person, dayFrom(-9), dayFrom(-1)],
    );
    expect((await runComments(id)).length).toBeGreaterThan(1);
    expect(sent.filter(({ to }) => to === group.mary.email).at(-1)?.subject).not.toContain(
      'an answer for you',
    );
  });
});

describe('changing a proposal', () => {
  it('keeps its wording once somebody has answered, and may still move the day', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    const { text, closesOn, subjectIds } = proposalBody(group.board);
    const body = { title: 'Renew the hall lease', text, closesOn, subjectIds };
    expect(await answer<Proposal>(send('PUT', `${PROPOSALS}/${id}`, body))).toMatchObject({
      title: 'Renew the hall lease',
    });
    const [changed] = (await events(t.tenantA, 'governance.proposal.changed')).filter(
      (row) => row.entity_id === id,
    );
    expect(changed?.changes).toEqual({
      'governance.proposal.title': {
        before: proposalBody(group.board).title,
        after: 'Renew the hall lease',
      },
    });

    await answer(reply(group.mary, id, 'for'));
    const refused = await answer<Problem>(
      send('PUT', `${PROPOSALS}/${id}`, { ...body, text: 'The rent has doubled.' }),
      409,
    );
    expect(refused.detail).toBe(governanceRefusals.proposalAnswered);
    expect(
      await answer<Proposal>(send('PUT', `${PROPOSALS}/${id}`, { ...body, closesOn: dayFrom(8) })),
    ).toMatchObject({ closesOn: dayFrom(8), answered: 1 });
  });

  it('takes no answer to wording the trustee has not read', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    const { reading } = await see(group.mary, id);
    const { text, closesOn, subjectIds } = proposalBody(group.board);
    const change = (body: object) =>
      answer(
        send('PUT', `${PROPOSALS}/${id}`, {
          title: 'Give up the lease on the hall',
          text,
          closesOn,
          subjectIds,
          ...body,
        }),
      );
    await change({});
    const refused = await answer<Problem>(reply(group.mary, id, 'for', { reading }), 409);
    expect(refused.detail).toBe(governanceRefusals.proposalReworded);

    // A new day to answer by, or somebody else's answer, changes nothing they have read.
    const read = await see(group.mary, id);
    await change({ closesOn: dayFrom(8) });
    await answer(reply(group.noor, id, 'against'));
    await answer(reply(group.mary, id, 'for', { reading: read.reading }));
  });

  it('reminds whoever has not answered, once a day', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await runEmails(id);
    await answer(reply(group.mary, id, 'for'));
    expect(await answer<Proposal>(send('POST', `${PROPOSALS}/${id}/reminders`))).toMatchObject({
      remindedOn: dayFrom(0),
    });
    expect(await runEmails(id)).toEqual([{ kind: 'reminder', personId: group.noor.person }]);
    expect(emailsTo(group.noor)[1]?.subject).toContain('we still need your answer');
    expect(emailsTo(group.mary)).toHaveLength(1);

    const again = await answer<Problem>(send('POST', `${PROPOSALS}/${id}/reminders`), 409);
    expect(again.detail).toBe(governanceRefusals.remindedToday);
    await rowsOf(t.tenantA, 'UPDATE governance.proposal SET reminded_on = NULL WHERE id = $1', [
      id,
    ]);
    await answer(reply(group.noor, id, 'against'));
    // One member is left, who has no way to answer here.
    const nobody = await answer<Problem>(send('POST', `${PROPOSALS}/${id}/reminders`), 409);
    expect(nobody.detail).toBe(governanceRefusals.nobodyToRemind);
  });

  it('sends no email about one that was settled or answered while it waited', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await answer(reply(group.mary, id, 'for'));
    await answer(send('POST', `${PROPOSALS}/${id}/withdraw`));
    expect(await runEmails(id)).toHaveLength(2);
    expect([...emailsTo(group.mary), ...emailsTo(group.noor)]).toEqual([]);
  });
});

describe('recording what came of it', () => {
  const decide = async (id: string, change: object = {}) =>
    send('POST', `${PROPOSALS}/${id}/decision`, {
      outcome: 'Approved',
      decidedOn: dayFrom(0),
      otherVotes: [],
      reading: await readingFrom(`${PROPOSALS}/${id}`),
      ...change,
    });

  /** As if the group had been asked some days ago. */
  const asked = (id: string, days: number) =>
    rowsOf(t.tenantA, 'UPDATE governance.proposal SET created_at = $2 WHERE id = $1', [
      id,
      `${dayFrom(days)}T12:00:00Z`,
    ]);

  it('makes a decision with the answers as its votes, and takes no more', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    const early = await answer<Problem>(decide(id, { decidedOn: dayFrom(-1) }), 400);
    expect(early.errors?.[0]).toEqual({
      field: 'body.decidedOn',
      message: governanceMessages.decidedBeforeAsked,
    });
    await answer(reply(group.mary, id, 'for'));
    await answer(reply(group.noor, id, 'against'));
    const twice = await answer<Problem>(
      decide(id, { otherVotes: [{ personId: group.mary.person, choice: 'against' }] }),
      400,
    );
    expect(twice.errors?.[0]).toEqual({
      field: 'body.otherVotes',
      message: governanceMessages.otherVotes,
    });

    const decided = await answer<Proposal>(
      decide(id, { otherVotes: [{ personId: group.offline, choice: 'for' }] }),
    );
    expect(decided).toMatchObject({ status: 'decided', decision: { outcome: 'Approved' } });
    const { decisions } = await answer<DecisionList>(
      send('GET', `/console/boards/${group.board}/decisions`),
    );
    expect(decisions).toMatchObject([
      {
        id: decided.decision?.id,
        meetingId: null,
        title: 'Renew the lease on the hall',
        votes: { for: 2, against: 1, abstained: 0 },
      } satisfies Partial<Decision>,
    ]);
    expect(await see(group.mary, id)).toMatchObject({
      status: 'decided',
      votes: { for: 2, against: 1, abstained: 0 },
    });
    expect((await answer<Problem>(decide(id), 409)).detail).toBe(
      governanceRefusals.proposalSettled,
    );
    expect((await reply(group.mary, id, 'against')).statusCode).toBe(409);
  });

  it('records no outcome on answers that have changed since staff read them', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await answer(reply(group.mary, id, 'for'));
    const reading = await readingFrom(`${PROPOSALS}/${id}`);
    await answer(reply(group.mary, id, 'against'));
    expect((await answer<Problem>(decide(id, { reading }), 409)).detail).toBe(
      governanceRefusals.proposalMoved,
    );
    await answer(decide(id, { outcome: 'Not approved' }));
  });

  it('opens the proposal again when the decision was recorded by mistake', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await answer(reply(group.mary, id, 'for'));
    const { decision } = await answer<Proposal>(decide(id));
    expect(
      (await send('DELETE', `/console/board-decisions/${decision?.id ?? ''}`)).statusCode,
    ).toBe(204);
    const { proposals } = await answer<ProposalList>(
      send('GET', `/console/boards/${group.board}/proposals`),
    );
    expect(proposals).toMatchObject([{ id, status: 'open', decision: null, answered: 1 }]);
    await answer(decide(id, { outcome: 'Not approved' }));
  });

  it('keeps the wording and the votes as the group gave them, and corrects the outcome (#1085)', async () => {
    const group = await aGroup();
    const { id } = await propose(group.board);
    await answer(reply(group.mary, id, 'for'));
    await answer(reply(group.noor, id, 'against'));
    await answer(decide(id));
    const listed = async () => {
      const { decisions } = await answer<DecisionList>(
        send('GET', `/console/boards/${group.board}/decisions`),
      );
      return decisions[0];
    };
    const made = await listed();
    expect(made?.proposed).toBe(true);
    const url = `/console/board-decisions/${made?.id ?? ''}`;
    const as = (change: object = {}) => ({
      title: made?.title,
      text: made?.text,
      outcome: made?.outcome,
      decidedOn: made?.decidedOn,
      votes: null,
      namedVotes: made?.namedVotes.map(({ personId, choice }) => ({ personId, choice })),
      subjectIds: [],
      ...change,
    });
    const swapped = made?.namedVotes.map(({ personId, choice }) => ({
      personId,
      choice: choice === 'for' ? 'against' : 'for',
    }));
    for (const change of [{ namedVotes: swapped }, { namedVotes: [] }, { text: 'Four years.' }]) {
      const refused = await answer<Problem>(send('PUT', url, as(change)), 409);
      expect(refused.detail).toBe(governanceRefusals.decisionProposed);
    }
    expect(await listed()).toEqual(made);
    // No earlier than the day the group was asked (#1222).
    const early = await answer<Problem>(send('PUT', url, as({ decidedOn: dayFrom(-1) })), 400);
    expect(early.errors?.[0]?.message).toBe(governanceMessages.decidedBeforeAsked);
    await asked(id, -1);
    await answer(send('PUT', url, as({ outcome: 'Deferred', decidedOn: dayFrom(-1) })));
    expect(await listed()).toMatchObject({ outcome: 'Deferred', namedVotes: made?.namedVotes });
  });

  it('keeps the interest somebody had when they answered with their vote (#1086)', async () => {
    const group = await aGroup();
    const about = await asMigratorIn(t.tenantA.id, (client) => addOrganisation(client, t.tenantA));
    const interestId = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(
        client,
        'governance.declared_interest',
        interestRow(t.tenantA, t.adminA.membershipId, group.mary.person, {
          organisation_id: about,
          declared_on: dayFrom(-1),
        }),
      ),
    );
    const { id } = await propose(group.board, { subjectIds: [about] });
    await answer(reply(group.mary, id, 'for', { conflictConfirmed: true }));
    await rowsOf(t.tenantA, 'UPDATE governance.declared_interest SET ended_on = $2 WHERE id = $1', [
      interestId,
      dayFrom(0),
    ]);
    await asked(id, -3);
    // It holds on neither day, and she had it when she answered.
    for (const decidedOn of [dayFrom(-3), dayFrom(3)]) {
      const warned = await answer<Problem>(decide(id, { decidedOn }), 400);
      expect(warned.errors?.[0]?.field).toBe('body.conflictsConfirmed');
    }
    expect(
      (
        await answer<Problem>(
          send('DELETE', `/console/declared-interests/${interestId}`, undefined, t.adminA),
          409,
        )
      ).detail,
    ).toBe(governanceRefusals.interestWeighed);
    await answer(decide(id, { decidedOn: dayFrom(3), conflictsConfirmed: true }));
    const { decisions } = await answer<DecisionList>(
      send('GET', `/console/boards/${group.board}/decisions`),
    );
    expect(decisions[0]?.namedVotes).toMatchObject([
      { personId: group.mary.person, declaredInterest: true },
    ]);
  });

  it('holds back a vote the rule of the group would stop, declared since they answered', async () => {
    const group = await aGroup('stop');
    const about = await asMigratorIn(t.tenantA.id, (client) => addOrganisation(client, t.tenantA));
    const { id } = await propose(group.board, { subjectIds: [about] });
    await answer(reply(group.mary, id, 'for'));
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(
        client,
        'governance.declared_interest',
        interestRow(t.tenantA, t.adminA.membershipId, group.mary.person, {
          organisation_id: about,
        }),
      ),
    );
    expect((await answer<Problem>(decide(id), 409)).detail).toBe(
      governanceRefusals.proposalConflict,
    );
    await answer(reply(group.mary, id, 'recused'));
    await answer(decide(id));
  });
});
