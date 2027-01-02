// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's routes through the whole API against the test database, as
// app_api: sessions proved to the database, the policy, the module switch,
// step-up, row-level security, the triggers of migration 0446 and the audit
// log, for two organisations. Supporters are people and organisations on
// the shared record, a restricted gift names a fund in Fund Accounting, a
// thank-you goes out through the worker's own job, and a Gift Aid claim
// goes from what is ready to what HMRC paid.

import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

import { asWarehouseReader, createDatabase, withTenant } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';
import {
  benefitLimit,
  fundraisingMessages,
  fundraisingRefusals,
  MAX_LIST_ROWS,
  monthsAfter,
  shippedFundraisingSettings,
  type Ask,
  type AskInput,
  type AskList,
  type Campaign,
  type CampaignInput,
  type CampaignList,
  type Claim,
  type ClaimSchedule,
  type Declaration,
  type DeclarationInput,
  type FundraisingChoices,
  type FundraisingOverview,
  type SavedFundraisingSettings,
  type Gift,
  type GiftAid,
  type GiftImported,
  type GiftInput,
  type GiftList,
  type ImportChecked,
  type Legacy,
  type LegacyInput,
  type LegacyList,
  type Letter,
  type LetterList,
  type PromiseInput,
  type PromiseList,
  type PromiseRecord,
  type Supporter,
  type SupporterList,
  type ThanksList,
} from '@pixel-scientists/fundraising/contracts';
import { fundraisingErasure, fundraisingWarehouse } from '@pixel-scientists/fundraising/server';
import type { Fund } from '@pixel-scientists/funds/contracts';
import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../packages/db/test/erasure/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, expectRecordChanged, savingFrom } from './opened-at.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import type { Member } from './settings-api.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type Staff = Member & Actor;

const emails: { to: string; subject: string; text: string }[] = [];
let sending = true;
const mail: Parameters<typeof workerModuleJobs>[0] = {
  portalOrigin: 'http://portal.localhost',
  sender: {
    send: (email) => {
      if (!sending) return Promise.resolve({ sent: false, code: 'failed' });
      emails.push(email);
      return Promise.resolve({ sent: true });
    },
  },
};
const settings = databaseSettings('app_worker', 1);
const worker = createDatabase<unknown>({
  host: settings.host,
  port: settings.port,
  database: settings.database,
  password: settings.password,
  role: 'app_worker',
  maxConnections: 1,
  applicationName: 'tps-db-tests',
});

let t: ProgrammeApi;
let fundraiser: Staff;
let claimer: Staff;
let reader: Staff;
let otherTenant: Staff;

const staff = async (tenant: ProgrammeApi['tenantA'], roles: string[]): Promise<Staff> => {
  const actor = await addActor(tenant, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

beforeAll(async () => {
  t = await startProgrammeApi('41544', mail);
  fundraiser = await staff(t.tenantA, ['fundraiser']);
  claimer = await staff(t.tenantA, ['gift_aid_claimer']);
  reader = await staff(t.tenantA, ['analyst']);
  otherTenant = await staff(t.tenantB, ['fundraiser']);
  await switchModule(t.tenantA, 'fundraising');
  await switchModule(t.tenantB, 'fundraising');
  const currencies = { base: 'GBP', awardCurrencies: ['GBP', 'EUR'] };
  await answer(t.send(t.adminA, 'PUT', '/console/settings/currencies', currencies));
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  signedInAgain = false,
) => t.send(member, method, `/console${path}`, body, 'console', signedInAgain ? new Date() : null);

const get = <T>(path: string, member: Member = fundraiser) => answer<T>(call(member, 'GET', path));
const put = <T>(path: string, body: unknown, member: Member = fundraiser) =>
  answer<T>(call(member, 'PUT', path, body));
const post = <T>(path: string, body?: unknown, status = 200, member: Member = fundraiser) =>
  answer<T>(call(member, 'POST', path, body), status);
/** A change to a claim, by someone who has just signed in again. */
const claiming = <T>(path: string, body?: unknown, status = 200) =>
  answer<T>(call(claimer, 'POST', path, body, true), status);

const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  expect(got.json<Problem>().detail).toBe(detail);
};

/** `YYYY-MM-DD`, so many days from today. */
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

let people = 0;
const aPerson = async (change: Record<string, string> = {}, tenant = t.tenantA) => {
  const family = `Synthetic${String((people += 1))}${randomUUID().slice(0, 6)}`;
  const email = `${randomUUID()}@example.test`;
  const id = await asMigratorIn(tenant.id, (client) =>
    addPerson(client, tenant, { given_name: 'Robin', family_name: family, email, ...change }),
  );
  return { id, email, name: `${change['given_name'] ?? 'Robin'} ${family}` };
};

/** Erases someone, as the worker's own job does. */
const erase = async (person: string) => {
  await asMigratorIn(t.tenantA.id, (client) =>
    addErasureRequest(client, t.tenantA, fundraiser.membershipId, person),
  );
  await withTenant(worker, trustedTenantId(t.tenantA.id), async (tx) => {
    const subjects = (await partyErasureTarget(tx, person))?.subjects ?? [];
    await partyErasure.erase(tx, subjects);
    await fundraisingErasure.erase(tx, subjects);
  });
};

const anOrganisation = (name = `Synthetic Trust ${randomUUID().slice(0, 8)}`) =>
  asMigratorIn(t.tenantA.id, (client) => addOrganisation(client, t.tenantA, { name }));

const giftBody = (donorId: string | null, change: Partial<GiftInput> = {}): GiftInput => ({
  donorId,
  receivedOn: inDays(-3),
  amountMinor: 10_000,
  currency: 'GBP',
  methodKey: 'transfer',
  reference: null,
  campaignId: null,
  fundId: null,
  restriction: '',
  promiseId: null,
  legacyId: null,
  askId: null,
  benefitMinor: 0,
  giftAidBar: null,
  thanksWanted: true,
  note: '',
  ...change,
});

const aGift = (donorId: string | null, change: Partial<GiftInput> = {}) =>
  post<Gift>('/gifts', giftBody(donorId, change), 201);

const declarationBody = (
  donorId: string,
  change: Partial<DeclarationInput> = {},
): DeclarationInput => ({
  donorId,
  way: 'paper',
  givenOn: inDays(-10),
  giftId: null,
  fromOn: inDays(-300),
  wording: 'Synthetic words a donor agreed to.',
  title: 'Mx',
  firstName: 'Robin',
  lastName: 'Synthetic',
  house: '14',
  address: 'Example Street, Exampleton',
  postcode: 'zz11zz',
  overseas: false,
  confirmedOn: null,
  ...change,
});

const aDeclaration = (donorId: string, change: Partial<DeclarationInput> = {}) =>
  post<Declaration>('/gift-aid-declarations', declarationBody(donorId, change), 201);

const campaignBody = (change: Partial<CampaignInput> = {}): CampaignInput => ({
  name: `Synthetic campaign ${randomUUID().slice(0, 8)}`,
  parentId: null,
  kindKey: 'appeal',
  summary: '',
  startsOn: null,
  endsOn: null,
  targetMinor: 100_000,
  currency: 'GBP',
  fundId: null,
  leadId: null,
  ...change,
});

const aCampaign = (change: Partial<CampaignInput> = {}) =>
  post<Campaign>('/fundraising-campaigns', campaignBody(change), 201);

const promiseBody = (donorId: string, change: Partial<PromiseInput> = {}): PromiseInput => ({
  kind: 'regular',
  donorId,
  amountMinor: 2_000,
  currency: 'GBP',
  frequency: 'monthly',
  methodKey: 'standing_order',
  startsOn: monthsAfter(inDays(-20), -2),
  endsOn: null,
  dates: [],
  campaignId: null,
  fundId: null,
  askId: null,
  note: '',
  ...change,
});

const askBody = (partyId: string, change: Partial<AskInput> = {}): AskInput => ({
  partyId,
  name: 'Three years of the minibus',
  kindKey: 'trust',
  stageKey: 'asked',
  amountMinor: 4_000_000,
  currency: 'GBP',
  likelihood: 40,
  decisionOn: inDays(20),
  ownerId: fundraiser.membershipId,
  nextStep: 'Send the budget',
  nextOn: inDays(-1),
  campaignId: null,
  fundId: null,
  note: '',
  ...change,
});

const legacyBody = (change: Partial<LegacyInput> = {}): LegacyInput => ({
  estateName: 'Estate of a synthetic person',
  donorId: null,
  contactId: null,
  share: 'residue',
  stageKey: 'told',
  toldOn: inDays(-60),
  estimateMinor: 1_000_000,
  currency: 'GBP',
  expectedOn: inDays(-1),
  campaignId: null,
  fundId: null,
  note: '',
  ...change,
});

/** Runs the worker's job for each thank-you waiting to go to a donor. */
async function sendWaiting(donorId: string): Promise<void> {
  const { letters } = await get<LetterList>(`/supporter-letters?donor=${donorId}`);
  for (const { id, status } of letters) {
    if (status === 'waiting') await sendOne(id);
  }
}

/** Runs the worker's job for one letter. */
async function sendOne(letterId: string): Promise<void> {
  const job = workerModuleJobs(mail).find(({ queue }) => queue.name === 'fundraising.letter_email');
  await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
    Promise.resolve(
      job?.handler(trx, {
        id: randomUUID(),
        data: { letterId },
        context: {
          sender: { insert: () => Promise.resolve(null) },
          requestId: randomUUID(),
          causingUserId: fundraiser.membershipId,
        },
      } as never),
    ),
  );
}

describe('who may do what', () => {
  it('reads with the permission to view, and changes only with the one for it', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id);
    expect((await get<Gift>(`/gifts/${gift.id}`, reader)).donor?.name).toBe(donor.name);
    for (const [method, path, body] of [
      ['POST', '/gifts', giftBody(donor.id)],
      ['POST', '/fundraising-campaigns', campaignBody()],
      ['PUT', '/fundraising-settings', shippedFundraisingSettings],
      ['POST', '/gift-aid-claims', { toOn: inDays(0) }],
    ] as const) {
      expect((await call(reader, method, path, body, true)).statusCode, path).toBe(403);
    }
    // Claiming is a duty of its own, and one for someone who has just signed in.
    const claim = { toOn: inDays(0) };
    expect((await call(fundraiser, 'POST', '/gift-aid-claims', claim, true)).statusCode).toBe(403);
    expect((await call(claimer, 'POST', '/gift-aid-claims', claim)).statusCode).toBe(403);
    expect((await call(claimer, 'POST', '/fundraising-campaigns', campaignBody())).statusCode).toBe(
      403,
    );
  });

  it("keeps each organisation's supporters and gifts to itself", async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id);
    const { id: declaration } = await aDeclaration(donor.id);
    for (const path of [`/gifts/${gift.id}`, `/supporters/${donor.id}`]) {
      expect((await call(otherTenant, 'GET', path)).statusCode, path).toBe(404);
    }
    expect(
      (
        await call(otherTenant, 'POST', `/gift-aid-declarations/${declaration}/end`, {
          endedOn: inDays(0),
        })
      ).statusCode,
    ).toBe(404);
    expect((await get<GiftList>('/gifts', otherTenant)).total).toBe(0);
    expect((await get<SupporterList>('/supporters', otherTenant)).total).toBe(0);
    // A person on another organisation's record reads as one who is not there.
    await refused(
      call(otherTenant, 'POST', '/gifts', giftBody(donor.id)),
      fundraisingMessages.donor,
      400,
    );
    await post(`/gifts/${gift.id}/void`, { reason: 'mistake' });
  });

  it('answers nothing while the tool is off', async () => {
    await switchModule(t.tenantB, 'fundraising', false);
    expect((await call(otherTenant, 'GET', '/gifts')).statusCode).toBe(404);
    await switchModule(t.tenantB, 'fundraising');
  });
});

describe('settings', () => {
  it('are the organisation’s own words, which are archived and never lost', async () => {
    expect(await get<SavedFundraisingSettings>('/fundraising-settings', otherTenant)).toEqual({
      ...shippedFundraisingSettings,
      updatedAt: null,
    });
    const { words } = shippedFundraisingSettings;
    const added = { key: 'text_giving', label: 'Text giving', archived: false };
    const changed = {
      ...shippedFundraisingSettings,
      words: { ...words, methods: [...words.methods, added] },
      thankDays: 10,
    };
    const saved = await put<SavedFundraisingSettings>(
      '/fundraising-settings',
      changed,
      otherTenant,
    );
    expect(saved.words.methods.at(-1)).toEqual(added);
    expect(saved.thankDays).toBe(10);
    await refused(
      call(otherTenant, 'PUT', '/fundraising-settings', { ...changed, words }),
      fundraisingMessages.wordKept,
      400,
    );
  });

  it('take only consent purposes the organisation has', async () => {
    const now = await get<SavedFundraisingSettings>('/fundraising-settings', otherTenant);
    const changed = { ...now, updatedAt: undefined, contactPurposes: ['not_a_purpose'] };
    await refused(
      call(otherTenant, 'PUT', '/fundraising-settings', changed),
      fundraisingMessages.purposes,
      400,
    );
  });
});

describe('a gift', () => {
  it('is recorded, changed and taken out, and keeps its history', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id, { reference: 'BACS 104', note: 'By phone.' });
    expect(gift).toMatchObject({
      donor: { id: donor.id, kind: 'person' },
      method: { key: 'transfer', label: 'Bank transfer' },
      aid: 'undeclared',
      thanked: false,
    });
    const changed = await put<Gift>(
      `/gifts/${gift.id}`,
      giftBody(donor.id, { amountMinor: 12_500 }),
    );
    expect(changed.amountMinor).toBe(12_500);
    const out = await post<Gift>(`/gifts/${gift.id}/void`, { reason: 'refunded' });
    expect(out).toMatchObject({ voidReason: 'refunded', aid: 'none' });
    await refused(
      call(fundraiser, 'PUT', `/gifts/${gift.id}`, giftBody(donor.id)),
      fundraisingRefusals.giftVoided,
    );
    const history = await get<{ events: { action: string }[] }>(`/gifts/${gift.id}/history`);
    expect(history.events.map(({ action }) => action)).toEqual([
      'fundraising.gift.voided',
      'fundraising.gift.changed',
      'fundraising.gift.recorded',
    ]);
    // Moved to another donor, it says who each was (#1076).
    const other = await aPerson();
    const moved = await aGift(donor.id);
    await put<Gift>(`/gifts/${moved.id}`, giftBody(other.id));
    const { events } = await get<{ events: { changes: Record<string, unknown> }[] }>(
      `/gifts/${moved.id}/history`,
    );
    expect(events[0]?.changes['fundraising.gift.donor_party_id']).toEqual({
      before: donor.name,
      after: other.name,
    });
    // What was written about someone is named in the log and never copied to it.
    expect(JSON.stringify(history)).not.toContain('By phone.');
  });

  it('is recorded once, however often the request is sent again', async () => {
    const donor = await aPerson();
    const key = randomUUID();
    const send = () =>
      t.send(fundraiser, 'POST', '/console/gifts', giftBody(donor.id), 'console', null, key);
    const first = await answer<Gift>(send(), 201);
    expect(await answer<Gift>(send(), 201)).toEqual(first);
    expect((await get<GiftList>(`/gifts?donor=${donor.id}`)).total).toBe(1);
  });

  it('is asked about when one like it is there already, even one entered in the same moment', async () => {
    const [donor, other] = [await aPerson(), await aPerson()];
    const slip = (change: Partial<GiftInput> = {}) =>
      call(fundraiser, 'POST', '/gifts', giftBody(donor.id, { reference: 'Slip 7', ...change }));
    const both = await Promise.all([slip(), slip()]);
    expect(both.map(({ statusCode }) => statusCode).toSorted()).toEqual([201, 400]);
    const told = both.find(({ statusCode }) => statusCode === 400);
    expect(told?.json<Problem>().errors).toEqual([
      { field: 'body.another', message: fundraisingMessages.giftAlike },
    ]);
    // Whoever left out the donor or the reference may well have the same gift.
    await refused(slip({ reference: null }), fundraisingMessages.giftAlike, 400);
    await refused(slip({ donorId: null }), fundraisingMessages.giftAlike, 400);
    await answer(slip({ another: true }), 201);
    await answer(slip({ donorId: other.id }), 201);
    await answer(slip({ reference: 'Slip 8' }), 201);
    await answer(slip({ receivedOn: inDays(-9) }), 201);
  });

  it('is asked about where neither has a donor or a reference, as loose cash often has not (#967)', async () => {
    const campaign = await aCampaign();
    const cash = (change: Partial<GiftInput> = {}) =>
      call(
        fundraiser,
        'POST',
        '/gifts',
        giftBody(null, { amountMinor: 4_321, methodKey: 'cash', thanksWanted: false, ...change }),
      );
    await answer(cash(), 201);
    await refused(cash(), fundraisingMessages.giftAlike, 400);
    await answer(cash({ another: true }), 201);
    // Something tells each of these from it.
    await answer(cash({ methodKey: 'cheque' }), 201);
    await answer(cash({ campaignId: campaign.id }), 201);
    await answer(cash({ reference: 'Bucket 2' }), 201);
    await answer(cash({ receivedOn: inDays(-9) }), 201);
  });

  it('needs a day that has come, a way to give in use and one source', async () => {
    const donor = await aPerson();
    for (const [change, message] of [
      [{ receivedOn: inDays(2) }, fundraisingMessages.receivedOn],
      [{ methodKey: 'carrier_pigeon' }, fundraisingMessages.method],
      [{ currency: 'USD' as const }, fundraisingMessages.currency],
      [{ campaignId: randomUUID() }, fundraisingMessages.campaign],
      [{ fundId: randomUUID() }, fundraisingMessages.fund],
      [{ donorId: randomUUID() }, fundraisingMessages.donor],
    ] as const) {
      await refused(call(fundraiser, 'POST', '/gifts', giftBody(donor.id, change)), message, 400);
    }
  });

  it('given for one purpose names a fund, while Fund Accounting is on', async () => {
    const donor = await aPerson();
    const accountant = await staff(t.tenantA, ['tenant_admin']);
    await switchModule(t.tenantA, 'funds');
    const { id: fundId } = await post<Fund>(
      '/funds',
      {
        name: `Minibus ${randomUUID().slice(0, 8)}`,
        code: null,
        typeKey: 'restricted',
        currency: 'GBP',
        description: '',
        restriction: 'For the minibus.',
        donorId: null,
        programmeIds: [],
        uses: ['costs'],
        spendFrom: null,
        spendBy: null,
        keepsCapital: false,
        giftsToCapital: false,
        askDonor: false,
      },
      201,
      accountant,
    );
    const choices = await get<FundraisingChoices>('/fundraising-choices');
    expect(choices.funds.map(({ id }) => id)).toContain(fundId);
    const gift = await aGift(donor.id, { fundId, restriction: 'Only for the minibus.' });
    expect(gift.fund?.id).toBe(fundId);
    const restricted = await get<GiftList>(`/gifts?show=restricted&fund=${fundId}`);
    expect(restricted.gifts.map(({ id }) => id)).toEqual([gift.id]);
    await switchModule(t.tenantA, 'funds', false);
    expect((await get<FundraisingChoices>('/fundraising-choices')).funds).toEqual([]);
    // The link stays on the gift, which can still be saved.
    await put<Gift>(`/gifts/${gift.id}`, giftBody(donor.id, { fundId }));
  });
});

describe('regular gifts, pledges and legacies', () => {
  it('counts what has come in against what was due, and stops waiting when told', async () => {
    const donor = await aPerson();
    const made = await post<PromiseRecord>('/promised-gifts', promiseBody(donor.id), 201);
    // Three payments were due and none has come in.
    expect(made).toMatchObject({ state: 'missed', missedMinor: 6_000 });
    await aGift(donor.id, { promiseId: made.id, amountMinor: 4_000 });
    const one = await get<PromiseRecord>(`/promised-gifts/${made.id}`);
    expect(one).toMatchObject({ receivedMinor: 4_000, missedMinor: 2_000, gifts: 1 });
    expect(one.dates.map(({ state }) => state).slice(0, 3)).toEqual(['paid', 'paid', 'missed']);
    const missed = await get<PromiseList>(`/promised-gifts?show=missed&donor=${donor.id}`);
    expect(missed.missed).toEqual([{ currency: 'GBP', amountMinor: 2_000 }]);

    const waived = await post<PromiseRecord>(`/promised-gifts/${made.id}/waive`);
    expect(waived).toMatchObject({ state: 'on_track', missedMinor: 0, waivedMinor: 2_000 });
    const stopped = await post<PromiseRecord>(`/promised-gifts/${made.id}/stop`, {
      stoppedOn: inDays(0),
      reason: 'Moved away',
    });
    expect(stopped).toMatchObject({ state: 'stopped', next: null, stopReason: 'Moved away' });
    await refused(
      call(fundraiser, 'POST', `/promised-gifts/${made.id}/stop`, {
        stoppedOn: inDays(0),
        reason: 'Again',
      }),
      fundraisingRefusals.promiseStopped,
    );
    expect((await post<PromiseRecord>(`/promised-gifts/${made.id}/resume`)).state).toBe('on_track');
  });

  it('takes a pledge by the days it is due, from a promise by the same donor', async () => {
    const donor = await aPerson();
    const pledge = await post<PromiseRecord>(
      '/promised-gifts',
      promiseBody(donor.id, {
        kind: 'pledge',
        frequency: null,
        amountMinor: 90_000,
        dates: [
          { dueOn: inDays(-40), amountMinor: 30_000 },
          { dueOn: inDays(10), amountMinor: 60_000 },
        ],
      }),
      201,
    );
    expect(pledge).toMatchObject({
      state: 'missed',
      missedMinor: 30_000,
      next: { dueOn: inDays(10), amountMinor: 60_000 },
    });
    const someoneElse = await aPerson();
    await refused(
      call(fundraiser, 'POST', '/gifts', giftBody(someoneElse.id, { promiseId: pledge.id })),
      fundraisingMessages.promise,
      400,
    );

    // What was first promised is in its history, each amount with its day (#1106).
    await put<PromiseRecord>(
      `/promised-gifts/${pledge.id}`,
      promiseBody(donor.id, {
        kind: 'pledge',
        frequency: null,
        amountMinor: 45_050,
        dates: [{ dueOn: inDays(10), amountMinor: 45_050 }],
      }),
    );
    const { events: said } = await get<{ events: { changes: object }[] }>(
      `/promised-gifts/${pledge.id}/history`,
    );
    expect(said[0]?.changes).toMatchObject({
      'fundraising.promise_date.amount_minor': {
        before: [`${formatDay(inDays(-40))}: £300`, `${formatDay(inDays(10))}: £600`],
        after: [`${formatDay(inDays(10))}: £450.50`],
      },
    });
  });

  it('counts towards an ask only in the currency of that ask', async () => {
    const donor = await aPerson();
    const ask = await post<Ask>('/fundraising-asks', askBody(donor.id), 201);
    await refused(
      call(
        fundraiser,
        'POST',
        '/promised-gifts',
        promiseBody(donor.id, { askId: ask.id, currency: 'EUR' }),
      ),
      fundraisingMessages.askCurrency,
      400,
    );
    const { id } = await post<PromiseRecord>(
      '/promised-gifts',
      promiseBody(donor.id, { askId: ask.id }),
      201,
    );
    await refused(
      call(
        fundraiser,
        'PUT',
        `/promised-gifts/${id}`,
        promiseBody(donor.id, { askId: ask.id, currency: 'EUR' }),
      ),
      fundraisingMessages.askCurrency,
      400,
    );
  });

  it('can be closed once the people in it are erased', async () => {
    const donor = await aPerson();
    const solicitor = await aPerson();
    const running = await post<PromiseRecord>('/promised-gifts', promiseBody(donor.id), 201);
    const ask = await post<Ask>('/fundraising-asks', askBody(donor.id), 201);
    const body = legacyBody({ donorId: donor.id, contactId: solicitor.id });
    const legacy = await post<Legacy>('/legacies', body, 201);
    await erase(solicitor.id);
    expect((await get<Legacy>(`/legacies/${legacy.id}`)).contact).toBeNull();
    const another = await aPerson();
    const replaced = await put<Legacy>(`/legacies/${legacy.id}`, {
      ...body,
      contactId: another.id,
    });
    expect(replaced.contact?.id).toBe(another.id);

    await erase(donor.id);
    const stopped = await get<PromiseRecord>(`/promised-gifts/${running.id}`);
    expect(stopped).toMatchObject({ state: 'stopped', stoppedOn: inDays(0), stopReason: '' });
    await refused(
      call(fundraiser, 'POST', `/promised-gifts/${running.id}/resume`),
      fundraisingRefusals.promiseErased,
    );
    const wordless = {
      ...body,
      contactId: another.id,
      estateName: 'Name removed',
      stageKey: 'paid',
    };
    const write = (change: object) =>
      call(fundraiser, 'PUT', `/legacies/${legacy.id}`, { ...wordless, ...change });
    await refused(write({ note: 'Rang the estate.' }), fundraisingRefusals.erased);
    expect((await answer<Legacy>(write({}))).closedOn).toBe(inDays(0));
    const moved = await post<Ask>(`/fundraising-asks/${ask.id}/move`, { stageKey: 'lost' });
    expect(moved.closedOn).toBe(inDays(0));
  });

  it('follows a legacy from the first word of it to the last payment', async () => {
    const legacy = await post<Legacy>('/legacies', legacyBody(), 201);
    expect(legacy).toMatchObject({ late: true, receivedMinor: 0, stage: { outcome: 'open' } });
    const gift = await aGift(null, { legacyId: legacy.id, amountMinor: 400_000 });
    // A gift in a will is no gift for Gift Aid, and there is nobody to thank for it.
    expect(gift).toMatchObject({
      aid: 'none',
      thanked: null,
      estate: { id: legacy.id, name: 'Estate of a synthetic person' },
      source: { kind: 'legacy' },
    });
    const { toCome } = await get<LegacyList>('/legacies?q=synthetic+person');
    expect(toCome).toEqual([{ currency: 'GBP', amountMinor: 600_000 }]);
    await refused(
      call(fundraiser, 'PUT', `/legacies/${legacy.id}`, legacyBody({ currency: 'EUR' })),
      fundraisingRefusals.legacyGifts,
    );
    const paid = await put<Legacy>(
      `/legacies/${legacy.id}`,
      legacyBody({ stageKey: 'paid', expectedOn: null }),
    );
    expect(paid).toMatchObject({ closedOn: inDays(0), late: false });
  });
});

describe('campaigns and asks', () => {
  it('adds an appeal’s gifts to its campaign’s, and closes the appeals first', async () => {
    const donor = await aPerson();
    const campaign = await aCampaign({ endsOn: inDays(-1) });
    const appeal = await aCampaign({ parentId: campaign.id, targetMinor: 20_000 });
    await aGift(donor.id, { campaignId: campaign.id, amountMinor: 5_000 });
    await aGift(donor.id, { campaignId: appeal.id, amountMinor: 7_000 });
    const read = await get<Campaign>(`/fundraising-campaigns/${campaign.id}`);
    expect(read).toMatchObject({
      raisedMinor: 12_000,
      gifts: 2,
      donors: 1,
      over: true,
      appeals: 1,
    });
    expect(read.children[0]).toMatchObject({ id: appeal.id, raisedMinor: 7_000 });
    expect(read.months.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(12_000);
    await refused(
      call(
        fundraiser,
        'PUT',
        `/fundraising-campaigns/${campaign.id}`,
        campaignBody({ name: read.name, currency: 'EUR' }),
      ),
      fundraisingRefusals.campaignCurrency,
    );
    await refused(
      call(fundraiser, 'POST', `/fundraising-campaigns/${campaign.id}/close`, { note: '' }),
      fundraisingRefusals.campaignAppeals,
    );
    await post<Campaign>(`/fundraising-campaigns/${appeal.id}/close`, { note: '' });
    await post<Campaign>(`/fundraising-campaigns/${campaign.id}/close`, { note: 'Went well.' });
    await refused(
      call(fundraiser, 'POST', '/gifts', giftBody(donor.id, { campaignId: campaign.id })),
      fundraisingMessages.campaign,
      400,
    );
    const list = await get<CampaignList>('/fundraising-campaigns?show=closed');
    expect(list.campaigns.map(({ id }) => id)).toEqual(
      expect.arrayContaining([campaign.id, appeal.id]),
    );
  });

  it('moves an ask along the pipeline to a yes, with a task on it', async () => {
    const trust = await anOrganisation();
    const ask = await post<Ask>('/fundraising-asks', askBody(trust), 201);
    expect(ask).toMatchObject({ late: true, stage: { key: 'asked', outcome: 'open' } });
    const { stages } = await get<AskList>(`/fundraising-asks?party=${trust}`);
    expect(stages.find(({ stage }) => stage.key === 'asked')).toMatchObject({
      asks: 1,
      amountMinor: 4_000_000,
      likelyMinor: 1_600_000,
    });
    const moved = await post<Ask>(`/fundraising-asks/${ask.id}/move`, { stageKey: 'talking' });
    expect(moved).toMatchObject({ likelihood: 60, stageSince: inDays(0) });
    const tasks = await post<{ tasks: { title: string }[] }>(`/fundraising-asks/${ask.id}/tasks`, {
      title: 'Ring the trust',
      assigneeId: fundraiser.membershipId,
    });
    expect(tasks.tasks.map(({ title }) => title)).toEqual(['Ring the trust']);
    // From a page opened before that, a move is refused and nothing of it is written (#1213).
    await expectRecordChanged(
      t.send(
        fundraiser,
        'POST',
        `/console/fundraising-asks/${ask.id}/move`,
        { stageKey: 'asked' },
        'console',
        null,
        randomUUID(),
        { 'opened-at': ask.updatedAt },
      ),
    );
    expect((await get<Ask>(`/fundraising-asks/${ask.id}`)).likelihood).toBe(60);
    const won = await post<Ask>(`/fundraising-asks/${ask.id}/move`, { stageKey: 'won' });
    expect(won).toMatchObject({ closedOn: inDays(0), late: false, stage: { outcome: 'won' } });
    const gift = await aGift(trust, { askId: ask.id, amountMinor: 4_000_000 });
    expect(gift).toMatchObject({ aid: 'none', source: { kind: 'ask', id: ask.id } });
    expect(await get<Ask>(`/fundraising-asks/${ask.id}`)).toMatchObject({
      receivedMinor: 4_000_000,
      gifts: 1,
    });
  });
});

describe('a file of gifts', () => {
  const shared = { currency: 'GBP', methodKey: 'platform', campaignId: null, fundId: null };
  const row = (change: object) => ({
    receivedOn: inDays(-5),
    amountMinor: 2_500,
    reference: null,
    note: '',
    ...change,
  });

  it('finds the donors it can, leaves two of one name to a person, and records it once', async () => {
    const known = await aPerson();
    const twin = await aPerson();
    await aPerson({ family_name: twin.name.split(' ')[1] ?? '' });
    const reference = `GIVE-${randomUUID().slice(0, 8)}`;
    const checked = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [
        row({ name: '', email: known.email.toUpperCase(), reference }),
        row({ name: known.name.toUpperCase(), email: '' }),
        row({ name: twin.name, email: '' }),
      ],
    });
    expect(checked.rows.map(({ by, donor }) => [by, donor?.id ?? null])).toEqual([
      ['email', known.id],
      ['name', known.id],
      ['several', null],
    ]);

    const email = `${randomUUID()}@example.test`;
    const newDonor = { firstName: 'Sam', lastName: 'Example', email };
    const file = {
      ...shared,
      fileName: 'march-giving.csv',
      rows: [
        row({ donorId: known.id, newDonor: null, promiseId: null, reference }),
        // Two rows from one new person are one person.
        row({ donorId: null, newDonor, promiseId: null }),
        row({
          donorId: null,
          newDonor: { ...newDonor, email: email.toUpperCase() },
          promiseId: null,
        }),
        row({ donorId: null, newDonor: null, promiseId: null }),
      ],
    };
    expect(await post<GiftImported>('/gift-imports', file, 201)).toMatchObject({ gifts: 4 });
    const { supporters } = await get<SupporterList>('/supporters?q=Sam+Example');
    expect(supporters).toHaveLength(1);
    expect(supporters[0]).toMatchObject({ gifts: 2, givenMinor: 5_000 });
    expect((await get<GiftList>('/gifts?show=unnamed')).total).toBeGreaterThan(0);

    await refused(call(fundraiser, 'POST', '/gift-imports', file), fundraisingRefusals.importTaken);

    // Sam's address with somebody else's name: the gift is not put down to Sam.
    const other = { ...newDonor, firstName: 'Alex' };
    await refused(
      call(fundraiser, 'POST', '/gift-imports', {
        ...file,
        rows: [row({ donorId: null, newDonor: other, promiseId: null })],
      }),
      fundraisingRefusals.addressHeld,
    );
    // Nor are two new people taken for one because the file gives them one address.
    const couple = ['Jo', 'Kim'].map((firstName) =>
      row({
        donorId: null,
        newDonor: { ...newDonor, firstName, email: 'the.household@example.org' },
        promiseId: null,
        reference: `HOUSE ${firstName}`,
      }),
    );
    await refused(
      call(fundraiser, 'POST', '/gift-imports', { ...file, rows: couple }),
      fundraisingRefusals.addressHeld,
    );
  });

  it('adds a donor who has no email address once, who is then thanked by letter', async () => {
    const lastName = `Moss${randomUUID().slice(0, 8)}`;
    const newDonor = { firstName: 'Edna', lastName, email: '' };
    await post<GiftImported>(
      '/gift-imports',
      {
        ...shared,
        fileName: 'cheques.csv',
        rows: [
          row({ donorId: null, newDonor, promiseId: null }),
          row({ donorId: null, newDonor: { ...newDonor, firstName: 'EDNA' }, promiseId: null }),
        ],
      },
      201,
    );
    const { supporters } = await get<SupporterList>(`/supporters?q=${lastName}`);
    expect(supporters).toMatchObject([{ gifts: 2, givenMinor: 5_000 }]);
    const again = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [row({ name: `Edna ${lastName}`, email: '' })],
    });
    expect(again.rows).toMatchObject([{ by: 'name', donor: { id: supporters[0]?.supporter.id } }]);
  });

  it('finds a donor whichever apostrophe, dash or spacing the file writes the name with', async () => {
    const mark = randomUUID().slice(0, 6);
    const family = `O’Brien-Shaw${mark}`;
    const known = await aPerson({ given_name: 'Siobhan', family_name: family });
    const typed = `SIOBHAN  O'Brien\u2013Shaw${mark}`;
    const checked = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [row({ name: typed, email: '' }), row({ name: `Siobhan ${family}`, email: '' })],
    });
    expect(checked.rows.map(({ by, donor }) => [by, donor?.id ?? null])).toEqual([
      ['name', known.id],
      ['name', known.id],
    ]);

    // An accent the file has and the record has not, or the other way about, is the same name.
    const jose = await aPerson({ given_name: 'José', family_name: `Núñez${mark}` });
    const zoe = await aPerson({ given_name: 'Zoe', family_name: `Angstrom${mark}` });
    const accents = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [
        row({ name: `Jose Nunez${mark}`, email: '' }),
        row({ name: `ZOË Ångström${mark}`, email: '' }),
        // The acute accent some keyboards give for an apostrophe is still an apostrophe.
        row({ name: `Siobhan O´Brien-Shaw${mark}`, email: '' }),
      ],
    });
    expect(accents.rows.map(({ by, donor }) => [by, donor?.id ?? null])).toEqual([
      ['name', jose.id],
      ['name', zoe.id],
      ['name', known.id],
    ]);

    // Their address with their name typed the other way is still theirs, not somebody else's.
    const typedDonor = {
      firstName: 'Siobhan',
      lastName: `O'Brien-Shaw${mark}`,
      email: known.email,
    };
    const curly = { firstName: 'Zoë', lastName: `D’Arcy${mark}`, email: '' };
    const straight = { ...curly, lastName: `D'Arcy${mark}` };
    await post<GiftImported>(
      '/gift-imports',
      {
        ...shared,
        fileName: 'apostrophes.csv',
        rows: [typedDonor, curly, straight].map((newDonor) =>
          row({ donorId: null, newDonor, promiseId: null }),
        ),
      },
      201,
    );
    const { supporters } = await get<SupporterList>(`/supporters?q=Arcy${mark}`);
    expect(supporters).toMatchObject([{ gifts: 2 }]);
    const theirs = await get<SupporterList>(`/supporters?q=Shaw${mark}`);
    expect(theirs.supporters).toMatchObject([{ supporter: { id: known.id }, gifts: 1 }]);
  });

  it('knows a gift from nobody it knows when the same file comes again', async () => {
    const mark = randomUUID().slice(0, 8);
    const [name, note] = [`Tin At The Fair ${mark}`, 'Counted by two people'];
    const naming = `${note} The file named ${name}.`;
    const before = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [row({ name, note, email: '' })],
    });
    expect(before.rows).toMatchObject([{ duplicate: false, donor: null }]);
    await post<GiftImported>(
      '/gift-imports',
      {
        ...shared,
        fileName: 'tins.csv',
        rows: [row({ note: naming, donorId: null, newDonor: null, promiseId: null })],
      },
      201,
    );
    const again = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [
        row({ name, note, email: '' }),
        // Another day, another sum or other words is another gift.
        row({ name, note, email: '', amountMinor: 2_600 }),
        row({ name: `${name} too`, note, email: '' }),
      ],
    });
    expect(again.rows.map(({ duplicate }) => duplicate)).toEqual([true, false, false]);
  });

  it('takes a second gift of the same day and sum for another gift when neither has a name or a note', async () => {
    // Two collectors' sheets for one day, each with a gift of the same sum from nobody known.
    const bare = (amountMinor: number) => row({ name: '', note: '', email: '', amountMinor });
    const kept = (amountMinor: number) =>
      row({ note: '', amountMinor, donorId: null, newDonor: null, promiseId: null });
    const first = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [bare(1_013), bare(2_750)],
    });
    expect(first.rows).toMatchObject([
      { duplicate: false, donor: null },
      { duplicate: false, donor: null },
    ]);
    await post<GiftImported>(
      '/gift-imports',
      { ...shared, fileName: 'monday-first-collector.csv', rows: [kept(1_013), kept(2_750)] },
      201,
    );

    const second = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [bare(1_013), bare(4_100)],
    });

    expect(second.rows).toMatchObject([
      { duplicate: false, donor: null },
      { duplicate: false, donor: null },
    ]);
  });

  // #865: rows with no name, note or reference have nothing of their own to be known by,
  // so the same sheet sent twice is known by all of them together, counted.
  it('knows a sheet of gifts with no name, note or reference when it is sent a second time', async () => {
    const bare = (amountMinor: number) => row({ name: '', note: '', email: '', amountMinor });
    const kept = (amountMinor: number) =>
      row({ note: '', amountMinor, donorId: null, newDonor: null, promiseId: null });
    // Two gifts of the same sum on the sheet: both must be in the earlier file.
    const sheet = [5_021, 5_021, 6_377];
    await post<GiftImported>(
      '/gift-imports',
      { ...shared, fileName: 'tuesday-collection.csv', rows: sheet.map(kept) },
      201,
    );

    const again = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: sheet.map(bare),
    });
    expect(again.rows.map(({ duplicate }) => duplicate)).toEqual([true, true, true]);

    // One more gift of a sum than the earlier file held: not the same sheet.
    const longer = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [...sheet, 5_021].map(bare),
    });
    expect(longer.rows.map(({ duplicate }) => duplicate)).toEqual([false, false, false, false]);

    // A named row beside them is judged on its own, as before.
    const mixed = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [
        ...sheet.map(bare),
        row({ name: '', email: '', note: 'Raffle table', amountMinor: 900 }),
      ],
    });
    expect(mixed.rows.map(({ duplicate }) => duplicate)).toEqual([true, true, true, false]);

    // One gift from nobody beside a row not seen before may be another gift of that sum (#983).
    const lone = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: [bare(6_377), row({ name: '', email: '', note: 'Cake stall', amountMinor: 1_200 })],
    });
    expect(lone.rows.map(({ duplicate }) => duplicate)).toEqual([false, false]);
  });

  it('takes a thousand gifts at once', async () => {
    const many = Array.from({ length: 1_000 }, (_, index) =>
      row({ note: `Row ${String(index)} ${'of a long file '.repeat(20)}` }),
    );
    const checked = await post<ImportChecked>('/gift-imports/check', {
      ...shared,
      rows: many.map((each) => ({ ...each, name: '', email: '' })),
    });
    expect(checked.rows).toHaveLength(1_000);
    const rows = many.map((each) => ({
      ...each,
      donorId: null,
      newDonor: null,
      promiseId: null,
    }));
    expect(
      await post<GiftImported>('/gift-imports', { ...shared, fileName: 'year.csv', rows }, 201),
    ).toMatchObject({ gifts: 1_000 });
  });

  it('adds nobody for a member who may not add people', async () => {
    await refused(
      call(claimer, 'POST', '/gift-imports', {
        ...shared,
        fileName: 'gifts.csv',
        rows: [
          row({
            donorId: null,
            newDonor: { firstName: 'A', lastName: 'B', email: 'new@example.test' },
            promiseId: null,
          }),
        ],
      }),
      fundraisingRefusals.newPeople,
    );
  });
});

describe('saying thank you', () => {
  const letter = (donorId: string, giftIds: string[], personId: string | null) => ({
    donorId,
    giftIds,
    personId,
    subject: 'Thank you for your gift',
    body: 'Dear Robin,\n\nThank you.',
  });

  it('emails a donor once, and puts back the gifts of an email that did not go', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id);
    const waiting = () => get<ThanksList>(`/supporter-thanks?donor=${donor.id}`);
    expect((await waiting()).donors).toMatchObject([
      { greeting: 'Robin', first: true, late: false, people: [{ id: donor.id }] },
    ]);
    const thanks = {
      way: 'email',
      templateKey: 'thank_you',
      letters: [letter(donor.id, [gift.id], donor.id)],
    };

    sending = false;
    expect(await post('/supporter-thanks', thanks)).toEqual({ letters: 1, gifts: 1 });
    expect((await waiting()).total).toBe(0);
    await refused(
      call(fundraiser, 'POST', '/supporter-thanks', thanks),
      fundraisingRefusals.thanked,
    );
    await sendWaiting(donor.id);
    sending = true;
    expect((await waiting()).total).toBe(1);
    expect((await get<LetterList>(`/supporter-letters?show=failed&donor=${donor.id}`)).total).toBe(
      1,
    );

    await post('/supporter-thanks', thanks);
    await sendWaiting(donor.id);
    await sendWaiting(donor.id);
    expect(emails.filter(({ to }) => to === donor.email)).toMatchObject([
      { subject: 'Thank you for your gift' },
    ]);
    const { letters } = await get<LetterList>(`/supporter-letters?donor=${donor.id}`);
    expect(letters.map(({ status }) => status)).toEqual(['sent', 'failed']);
    expect(await get<Letter>(`/supporter-letters/${letters[0]?.id ?? ''}`)).toMatchObject({
      person: donor.name,
      thankedFor: [{ id: gift.id, amountMinor: 10_000, currency: 'GBP' }],
    });
    expect((await get<LetterList>(`/supporter-letters?show=failed&donor=${donor.id}`)).total).toBe(
      0,
    );
    expect((await get<Gift>(`/gifts/${gift.id}`)).thanked).toBe(true);
  });

  it('puts back a gift moved to another donor, or for another amount (#1108)', async () => {
    const [first, second] = [await aPerson(), await aPerson()];
    const gift = await aGift(first.id);
    const thank = async (donorId: string) => {
      await post('/supporter-thanks', {
        way: 'print',
        templateKey: 'thank_you',
        letters: [letter(donorId, [gift.id], null)],
      });
      expect((await get<Gift>(`/gifts/${gift.id}`)).thanked).toBe(true);
    };
    const waiting = async (donorId: string) =>
      (await get<ThanksList>(`/supporter-thanks?donor=${donorId}`)).total;
    await thank(first.id);

    // A new note leaves it thanked for.
    await put<Gift>(`/gifts/${gift.id}`, giftBody(first.id, { note: 'By hand.' }));
    expect((await get<Gift>(`/gifts/${gift.id}`)).thanked).toBe(true);
    const moved = await put<Gift>(`/gifts/${gift.id}`, giftBody(second.id));
    expect(moved.thanked).toBe(false);
    expect(moved.letters).toHaveLength(1);
    expect([await waiting(first.id), await waiting(second.id)]).toEqual([0, 1]);

    await thank(second.id);
    const more = await put<Gift>(`/gifts/${gift.id}`, giftBody(second.id, { amountMinor: 25_000 }));
    expect(more.thanked).toBe(false);
    expect(more.letters).toHaveLength(2);
    expect(await waiting(second.id)).toBe(1);
  });

  it('puts an email on the queue for every donor thanked at once', async () => {
    const donors = [await aPerson(), await aPerson(), await aPerson()];
    const letters = [];
    for (const { id } of donors) letters.push(letter(id, [(await aGift(id)).id], id));
    expect(
      await post('/supporter-thanks', { way: 'email', templateKey: 'thank_you', letters }),
    ).toEqual({ letters: 3, gifts: 3 });
    const { rows } = await asMigratorIn(t.tenantA.id, (client) =>
      client.query<{ donor: string }>(
        `SELECT l.donor_party_id AS donor
           FROM pgboss.job j JOIN fundraising.letter l ON l.id = (j.data ->> 'letterId')::uuid
          WHERE j.name = 'fundraising.letter_email' AND l.donor_party_id = ANY ($1)`,
        [donors.map(({ id }) => id)],
      ),
    );
    expect(rows.map(({ donor }) => donor).toSorted()).toEqual(
      donors.map(({ id }) => id).toSorted(),
    );
  });

  it('puts back the gifts of an email still waiting a day later, and never thanks twice', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id);
    const thanks = {
      way: 'email',
      templateKey: 'thank_you',
      letters: [letter(donor.id, [gift.id], donor.id)],
    };
    const lettersOf = async (query = '') =>
      (await get<LetterList>(`/supporter-letters?donor=${donor.id}${query}`)).letters;
    await post('/supporter-thanks', thanks);
    const [lost] = await lettersOf();
    const age = (hours: number) =>
      asMigratorIn(t.tenantA.id, (client) =>
        client.query(
          'UPDATE fundraising.letter SET created_at = now() - make_interval(hours => $2) WHERE id = $1',
          [lost?.id, hours],
        ),
      );
    const toThank = async () =>
      (await get<ThanksList>(`/supporter-thanks?donor=${donor.id}`)).total;

    await age(23);
    expect(await toThank()).toBe(0);
    expect(await lettersOf('&show=failed')).toEqual([]);

    await age(25);
    expect(await toThank()).toBe(1);
    expect((await get<Gift>(`/gifts/${gift.id}`)).thanked).toBe(false);
    expect(await lettersOf('&show=failed')).toMatchObject([{ id: lost?.id, status: 'failed' }]);

    // Written again: the first email's job may still turn up, before or after.
    await post('/supporter-thanks', thanks);
    await sendOne(lost?.id ?? '');
    expect(emails.filter(({ to }) => to === donor.email)).toEqual([]);
    await sendWaiting(donor.id);
    await sendOne(lost?.id ?? '');
    expect(emails.filter(({ to }) => to === donor.email)).toHaveLength(1);
    expect((await lettersOf()).map(({ status }) => status)).toEqual(['sent', 'failed']);
    await refused(
      call(fundraiser, 'POST', '/supporter-thanks', thanks),
      fundraisingRefusals.thanked,
    );
  });

  it('still sends an email that is late, when nobody has written again', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id);
    await post('/supporter-thanks', {
      way: 'email',
      templateKey: 'thank_you',
      letters: [letter(donor.id, [gift.id], donor.id)],
    });
    const { letters } = await get<LetterList>(`/supporter-letters?donor=${donor.id}`);
    const id = letters[0]?.id ?? '';
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        "UPDATE fundraising.letter SET created_at = now() - interval '3 days' WHERE id = $1",
        [id],
      ),
    );
    await sendOne(id);
    expect(emails.filter(({ to }) => to === donor.email)).toHaveLength(1);
    expect((await get<Gift>(`/gifts/${gift.id}`)).thanked).toBe(true);
  });

  it('leaves out a donor who has been erased, whose gifts still count', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id);
    const waiting = () => get<ThanksList>(`/supporter-thanks?donor=${donor.id}`);
    expect((await waiting()).donors).toHaveLength(1);
    const { toThank } = (await get<FundraisingOverview>('/fundraising-overview')).todo;

    await erase(donor.id);
    expect((await waiting()).donors).toEqual([]);
    expect((await get<FundraisingOverview>('/fundraising-overview')).todo.toThank).toBe(
      toThank - 1,
    );
    expect(await get<Gift>(`/gifts/${gift.id}`)).toMatchObject({
      donor: { id: donor.id, name: '' },
      amountMinor: gift.amountMinor,
    });
  });

  it('writes to someone at an organisation, and only about gifts it gave', async () => {
    const trust = await anOrganisation('Wrenfield Synthetic Trust');
    const contact = await aPerson();
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'party.relationship', {
        tenant_id: t.tenantA.id,
        type: 'contact_for',
        subject_id: contact.id,
        subject_kind: 'person',
        object_id: trust,
        object_kind: 'organisation',
      }),
    );
    const gift = await aGift(trust);
    const { donors } = await get<ThanksList>(`/supporter-thanks?donor=${trust}`);
    expect(donors).toMatchObject([
      { greeting: 'Wrenfield Synthetic Trust', people: [{ id: contact.id, name: contact.name }] },
    ]);
    const stranger = await aPerson();
    await refused(
      call(fundraiser, 'POST', '/supporter-thanks', {
        way: 'email',
        templateKey: 'thank_you',
        letters: [letter(trust, [gift.id], stranger.id)],
      }),
      fundraisingRefusals.noEmail,
    );
    await refused(
      call(fundraiser, 'POST', '/supporter-thanks', {
        way: 'print',
        templateKey: 'thank_you',
        letters: [letter(stranger.id, [gift.id], null)],
      }),
      fundraisingMessages.thankGifts,
      400,
    );
    await post('/supporter-thanks', {
      way: 'noted',
      templateKey: null,
      letters: [{ donorId: trust, giftIds: [gift.id], personId: null, subject: null, body: null }],
    });
    expect((await get<ThanksList>(`/supporter-thanks?donor=${trust}`)).total).toBe(0);
  });
});

it('refuses a declaration put right from an old copy, and keeps what it said until it is emptied', async () => {
  const donor = await aPerson();
  const made = await aDeclaration(donor.id);
  const person = {
    title: 'Mx',
    firstName: 'Robin',
    lastName: 'Synthetic',
    address: 'Example Street, Exampleton',
    postcode: 'ZZ1 1ZZ',
    overseas: false,
    confirmedOn: null,
  };
  const url = `/console/gift-aid-declarations/${made.id}`;
  await answer(savingFrom(t, fundraiser, url)({ ...person, house: '1' }, undefined));
  await expectChecksItsCopy<Supporter>({
    read: () => get(`/supporters/${donor.id}`),
    at: ({ declarations }) => declarations[0]?.updatedAt,
    save: (openedAt, turn) =>
      savingFrom(t, fundraiser, url)({ ...person, house: `${String(turn)}0` }, openedAt),
  });
  const kept = () =>
    rowsOf<{ value: string; subject_party_id: string }>(
      t.tenantA,
      `SELECT value, subject_party_id FROM app.earlier_value
          WHERE entity_id = $1 AND field_id = 'fundraising.declaration.house' ORDER BY value`,
      [made.id],
    );
  expect(await kept()).toEqual(
    expect.arrayContaining([
      { value: '1', subject_party_id: donor.id },
      { value: '10', subject_party_id: donor.id },
    ]),
  );
  await asMigratorIn(t.tenantA.id, (client) =>
    client.query(
      `UPDATE fundraising.declaration
            SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, address = NULL,
                postcode = NULL, emptied_at = now()
          WHERE id = $1`,
      [made.id],
    ),
  );
  expect(await kept()).toEqual([]);
});

describe('Gift Aid', () => {
  it('goes from a declaration to what HMRC paid, and gives back what was refunded', async () => {
    const donor = await aPerson();
    const gift = await aGift(donor.id, { amountMinor: 10_001 });
    const small = await aGift(donor.id, { amountMinor: 2_000, receivedOn: inDays(-4) });
    const treated = await aGift(donor.id, { amountMinor: 4_000, benefitMinor: 1_001 });
    await refused(
      call(claimer, 'POST', '/gift-aid-claims', { toOn: inDays(0) }, true),
      fundraisingRefusals.claimNothing,
    );

    // A spoken one counts once it is confirmed in writing.
    const spoken = await aDeclaration(donor.id, { way: 'spoken' });
    expect(spoken.person?.postcode).toBe('ZZ1 1ZZ');
    expect((await get<Gift>(`/gifts/${gift.id}`)).aid).toBe('unconfirmed');
    await put<Declaration>(`/gift-aid-declarations/${spoken.id}`, {
      title: 'Mx',
      firstName: 'Robin',
      lastName: 'Synthetic',
      house: '14',
      address: 'Example Street, Exampleton',
      postcode: 'ZZ1 1ZZ',
      overseas: false,
      confirmedOn: inDays(-2),
    });
    expect(await get<Gift>(`/gifts/${gift.id}`)).toMatchObject({ aid: 'ready', taxMinor: 2_500 });
    expect((await get<Gift>(`/gifts/${treated.id}`)).aid).toBe('benefit');

    const aid = await get<GiftAid>('/gift-aid');
    // The tax is on the total, rounded down to the penny once.
    expect(aid.ready).toMatchObject({ gifts: 2, donationsMinor: 12_001, taxMinor: 3_000 });
    expect(aid.held.map(({ standing }) => standing)).toContain('benefit');

    const claim = await claiming<Claim>('/gift-aid-claims', { toOn: inDays(0) }, 201);
    expect(claim).toMatchObject({ number: 1, status: 'draft', gifts: 2, taxMinor: 3_000 });
    await refused(
      call(claimer, 'POST', '/gift-aid-claims', { toOn: inDays(0) }, true),
      fundraisingRefusals.claimOneDraft,
    );
    await refused(
      call(fundraiser, 'POST', `/gifts/${gift.id}/void`, { reason: 'refunded' }),
      fundraisingRefusals.giftInDraft,
    );
    // The schedule holds names and addresses, so it takes signing in again too.
    const schedulePath = `/gift-aid-claims/${claim.id}/schedule?layout=donor`;
    expect((await call(claimer, 'GET', schedulePath)).statusCode).toBe(403);
    const schedule = await answer<ClaimSchedule>(
      call(claimer, 'GET', schedulePath, undefined, true),
    );
    const [year, month, day] = inDays(-3).split('-');
    expect(schedule).toMatchObject({
      totalMinor: 12_001,
      lines: [
        {
          title: 'Mx',
          firstName: 'Robin',
          lastName: 'Synthetic',
          house: '14',
          postcode: 'ZZ1 1ZZ',
          date: `${day ?? ''}/${month ?? ''}/${(year ?? '').slice(2)}`,
          amount: '120.01',
        },
      ],
    });
    expect((await call(reader, 'GET', schedulePath, undefined, true)).statusCode).toBe(403);

    const sent = await claiming<Claim>(`/gift-aid-claims/${claim.id}/sent`, {
      sentOn: inDays(0),
      hmrcReference: 'R68-0001',
      note: '',
    });
    expect(sent.status).toBe('sent');
    await refused(
      call(fundraiser, 'PUT', `/gifts/${gift.id}`, giftBody(donor.id, { amountMinor: 9_000 })),
      fundraisingRefusals.giftClaimed,
    );
    await refused(
      call(fundraiser, 'POST', `/gift-aid-declarations/${spoken.id}/end`, { endedOn: inDays(-3) }),
      fundraisingRefusals.declarationClaimed,
    );
    const { declarations } = await get<Supporter>(`/supporters/${donor.id}`);
    expect(Number(declarations[0]?.keepUntil?.slice(0, 4))).toBeGreaterThanOrEqual(
      Number(inDays(0).slice(0, 4)) + 6,
    );
    const settled = await claiming<Claim>(`/gift-aid-claims/${claim.id}/settled`, {
      settledOn: inDays(0),
      receivedMinor: 3_000,
      note: '',
    });
    expect(settled).toMatchObject({ status: 'settled', receivedMinor: 3_000 });

    // One is paid back, so the next claim gives its tax back.
    await post<Gift>(`/gifts/${small.id}/void`, { reason: 'refunded' });
    await aGift(donor.id, { amountMinor: 8_000 });
    expect((await get<GiftAid>('/gift-aid')).ready).toMatchObject({
      taxMinor: 2_000,
      adjustmentMinor: 500,
    });
    const next = await claiming<Claim>('/gift-aid-claims', { toOn: inDays(0) }, 201);
    expect(next).toMatchObject({ number: 2, gifts: 1, adjustmentMinor: 500, taxMinor: 1_500 });
    expect(next.lines[0]).toMatchObject({ giftId: small.id, givesBack: true });
    expect((await get<Gift>(`/gifts/${small.id}`)).givenBack).toEqual({ id: next.id, number: 2 });
    const history = await get<{ events: { action: string }[] }>(
      `/gift-aid-claims/${claim.id}/history`,
      claimer,
    );
    expect(history.events.map(({ action }) => action)).toEqual(
      expect.arrayContaining(['fundraising.claim.downloaded', 'fundraising.claim.sent']),
    );
    expect(
      (await call(claimer, 'DELETE', `/gift-aid-claims/${next.id}`, undefined, true)).statusCode,
    ).toBe(204);
  });

  it('forgets an erased donor once no claim needs them', async () => {
    const donor = await aPerson();
    await aGift(donor.id);
    const { id: declarationId } = await aDeclaration(donor.id);
    const claim = await claiming<Claim>('/gift-aid-claims', { toOn: inDays(0) }, 201);
    const path = `/gift-aid-claims/${claim.id}`;
    const held = () =>
      asMigratorIn(t.tenantA.id, async (client) => {
        const { rows } = await client.query<{ last_name: string | null; kept: boolean }>(
          `SELECT last_name, keep_until IS NOT NULL AS kept
             FROM fundraising.declaration WHERE id = $1`,
          [declarationId],
        );
        return rows[0];
      });
    await claiming(`${path}/sent`, { sentOn: inDays(0), hmrcReference: null, note: '' });
    await erase(donor.id);
    expect(await held()).toEqual({ last_name: 'Synthetic', kept: true });
    // Back in a draft, it is still wanted, and still has a day to go by.
    await claiming(`${path}/step-back`);
    expect(await held()).toEqual({ last_name: 'Synthetic', kept: true });
    expect((await call(claimer, 'DELETE', path, undefined, true)).statusCode).toBe(204);
    expect(await held()).toEqual({ last_name: null, kept: false });
  });

  it('leaves out a gift that is being taken out as the claim is made up', async () => {
    const donor = await aPerson();
    const [going, staying] = [await aGift(donor.id), await aGift(donor.id, { amountMinor: 3_000 })];
    await aDeclaration(donor.id);
    let started: Promise<Claim> | undefined;
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query(
        `UPDATE fundraising.gift
            SET status = 'voided', void_reason = 'refunded', voided_at = now(), voided_by = $2
          WHERE id = $1`,
        [going.id, fundraiser.membershipId],
      );
      started = claiming<Claim>('/gift-aid-claims', { toOn: inDays(0) }, 201);
      // Long enough for the claim to reach the gift this has not let go of yet.
      await setTimeout(500);
    });
    const claim = await started;
    const gifts = claim?.lines.map(({ giftId }) => giftId);
    expect(gifts).toContain(staying.id);
    expect(gifts).not.toContain(going.id);
    const path = `/gift-aid-claims/${claim?.id ?? ''}`;
    expect((await call(claimer, 'DELETE', path, undefined, true)).statusCode).toBe(204);
  });

  it('holds up a gift that brought too much in return, by the same sum as the form', async () => {
    const donor = await aPerson();
    for (const amountMinor of [4_003, 10_000, 10_019, 20_020, 6_000_000]) {
      const benefitMinor = benefitLimit(amountMinor);
      const [within, over] = [
        await aGift(donor.id, { amountMinor, benefitMinor }),
        await aGift(donor.id, { amountMinor, benefitMinor: benefitMinor + 1, another: true }),
      ];
      expect([within.aid, over.aid], String(amountMinor)).toEqual(['undeclared', 'benefit']);
    }
  });

  it('is for people, with an address, and reaches four years back', async () => {
    const trust = await anOrganisation();
    await refused(
      call(fundraiser, 'POST', '/gift-aid-declarations', declarationBody(trust)),
      fundraisingRefusals.declarationPerson,
    );
    const donor = await aPerson();
    await refused(
      call(
        fundraiser,
        'POST',
        '/gift-aid-declarations',
        declarationBody(donor.id, { fromOn: inDays(-10 - 5 * 366) }),
      ),
      fundraisingMessages.fromOn,
      400,
    );
    // Someone abroad has no postcode, and may still give one.
    const abroad = await aDeclaration(donor.id, { overseas: true, postcode: null });
    expect(abroad.person).toMatchObject({ overseas: true, postcode: null });
  });
});

describe('a supporter', () => {
  it('has everything they gave, promised and were told on one page', async () => {
    const donor = await aPerson();
    await aGift(donor.id);
    await post<PromiseRecord>('/promised-gifts', promiseBody(donor.id), 201);
    await put('/fundraising-settings', shippedFundraisingSettings);
    const page = await get<Supporter>(`/supporters/${donor.id}`);
    expect(page).toMatchObject({
      supporter: { id: donor.id, name: donor.name, kind: 'person' },
      gifts: 1,
      givenMinor: 10_000,
      regular: true,
      declared: false,
      undeclaredTaxMinor: 2_500,
      // Nobody has said which purposes cover asking for money.
      contact: null,
    });
    const found = await get<SupporterList>(
      `/supporters?show=regular&q=${encodeURIComponent(donor.name)}`,
    );
    expect(found.supporters.map(({ supporter }) => supporter.id)).toEqual([donor.id]);
    const every = await get<SupporterList>(
      `/supporters?all=yes&q=${encodeURIComponent(donor.name)}`,
    );
    expect(every).toMatchObject({ total: 1, page: 1, pageSize: MAX_LIST_ROWS });
    const gifts = await get<GiftList>(`/gifts?all=yes&donor=${donor.id}`);
    expect(gifts).toMatchObject({ total: 1, pageSize: MAX_LIST_ROWS });
    const nobody = await aPerson();
    // Someone on the shared record who has given nothing is not a supporter.
    expect((await call(fundraiser, 'GET', `/supporters/${nobody.id}`)).statusCode).toBe(404);
    // What a page on the shared record asks first, so it never asks for a page that is not there.
    expect((await get<SupporterList>(`/supporters?supporter=${nobody.id}`)).total).toBe(0);
    expect(
      (await get<SupporterList>(`/supporters?supporter=${donor.id}`)).supporters.map(
        ({ supporter }) => supporter.id,
      ),
    ).toEqual([donor.id]);
  });

  it('is asked for money only as they agreed, by the organisation’s own purposes', async () => {
    const donor = await aPerson();
    await aGift(donor.id);
    await put('/fundraising-settings', {
      ...shippedFundraisingSettings,
      contactPurposes: ['future_funding'],
    });
    const contact = async () => (await get<Supporter>(`/supporters/${donor.id}`)).contact;
    expect(await contact()).toMatchObject([{ personId: donor.id, email: false, post: false }]);
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'party.consent', {
        tenant_id: t.tenantA.id,
        person_id: donor.id,
        purpose: 'future_funding',
        channel: 'post',
        state: 'given',
        source: 'staff',
        recorded_by: fundraiser.membershipId,
        privacy_notice_version: '2026-01',
      }),
    );
    expect(await contact()).toMatchObject([{ personId: donor.id, email: false, post: true }]);
    await put('/fundraising-settings', shippedFundraisingSettings);
  });
});

describe('the landing page', () => {
  it('keeps a gift given back in a later year in the year it came in (#969)', async () => {
    const read = () => get<FundraisingOverview>('/fundraising-overview', reader);
    const before = await read();
    // By the same day a year ago, and so in the year before.
    const lastYear = monthsAfter(before.today, -12);
    const donor = await aPerson();
    const gift = await aGift(donor.id, { amountMinor: 12_300, receivedOn: lastYear });
    const given = await read();
    expect(given.lastYearToDateMinor - before.lastYearToDateMinor).toBe(12_300);
    expect(given.raisedMinor).toBe(before.raisedMinor);

    await post<Gift>(`/gifts/${gift.id}/void`, { reason: 'refunded', givenBackOn: before.today });
    const back = await read();
    expect(back.lastYearToDateMinor).toBe(given.lastYearToDateMinor);
    expect(back.raisedMinor).toBe(given.raisedMinor - 12_300);
    expect(back.gifts).toBe(before.gifts);
    const month = (of: FundraisingOverview) =>
      of.months.find((each) => each.month === before.today.slice(0, 7));
    expect(month(back)).toEqual({
      month: before.today.slice(0, 7),
      amountMinor: (month(before)?.amountMinor ?? 0) - 12_300,
      yearBeforeMinor: (month(before)?.yearBeforeMinor ?? 0) + 12_300,
    });

    // Reporting has what went back in a table of its own, by both days (#1020).
    const inReporting = () =>
      withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
        asWarehouseReader(tx, (reader) =>
          fundraisingWarehouse.tables.fundraising_given_back(reader, {
            timezone: 'Europe/London',
            fiscalYearStartMonth: 4,
          }),
        ),
      );
    expect((await inReporting()).filter(({ id }) => id === gift.id)).toEqual([
      {
        id: gift.id,
        donor_party_id: donor.id,
        received_on: lastYear,
        given_back_on: before.today,
        amount_minor: 12_300,
        currency: 'GBP',
        campaign_id: null,
        fund_id: null,
      },
    ]);

    // One recorded by mistake was never money, so it leaves every year.
    const wrong = await aGift(donor.id, { amountMinor: 4_500, receivedOn: lastYear });
    await post<Gift>(`/gifts/${wrong.id}/void`, { reason: 'mistake' });
    expect(await read()).toMatchObject({
      raisedMinor: back.raisedMinor,
      lastYearToDateMinor: back.lastYearToDateMinor,
    });
    expect((await inReporting()).map(({ id }) => id)).not.toContain(wrong.id);
  });

  it('adds up the year and counts what needs doing, each as its list does', async () => {
    const overview = await get<FundraisingOverview>('/fundraising-overview', reader);
    expect(overview.raisedMinor).toBeGreaterThan(0);
    expect(overview.months).toHaveLength(12);
    expect(overview.months.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(
      overview.raisedMinor,
    );
    const { todo } = overview;
    expect(todo.toThank).toBe((await get<ThanksList>('/supporter-thanks')).total);
    expect(todo.thanksLate).toBe((await get<ThanksList>('/supporter-thanks?show=late')).total);
    expect(todo.missed).toBe((await get<PromiseList>('/promised-gifts?show=missed')).total);
    expect(todo.asksLate).toBe((await get<AskList>('/fundraising-asks?show=late')).total);
    expect(todo.legaciesLate).toBe((await get<LegacyList>('/legacies?show=late')).total);
    expect(todo.unnamed).toBe((await get<GiftList>('/gifts?show=unnamed')).total);
    expect(todo.undeclared).toBe((await get<GiftList>('/gifts?aid=undeclared')).total);
    expect(todo.unconfirmed).toBe((await get<GiftList>('/gifts?aid=unconfirmed')).total);
    expect(overview.giftAid.readyGifts).toBe((await get<GiftList>('/gifts?aid=ready')).total);
  });
});
