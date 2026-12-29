// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Setting up the link to the mailing service (ADR 0131): the account and
// its key, the audience and purpose, and which lists and segments go. A
// tenant has one link open at a time. Nothing here calls the service: the
// worker does, and what became of each person is its to write.

import { idSchema } from '@pixel-scientists/domain';

import {
  engageRefusals,
  mailingServices,
  MAX_SERVICE_SHARES,
  type AudienceThere,
  type ServiceAudienceInput,
  type ServiceCounts,
  type ServiceEstimate,
  type ServiceEstimateInput,
  type ServiceKeyInput,
  type ServiceLink,
  type ServiceLinkInput,
  type ServiceOverview,
  type ServicePeoplePage,
  type ServicePeopleQuery,
  type ServicePersonState,
  type ServiceShare,
  type ServiceShareInput,
} from '../../contracts/index.ts';
import {
  engageDb,
  iso,
  type Args,
  type EngageContext,
  type EngageDependencies,
  type Tx,
} from '../context.ts';
import { LINK, MAX_SENT, PERSON, SHARE, readLink, readShares } from './rows.ts';

const PAGE = 50;

const NO_ONE: ServiceCounts = {
  toDo: 0,
  waiting: 0,
  sent: 0,
  left: 0,
  bounced: 0,
  stopped: 0,
  away: 0,
  refused: 0,
  replaced: 0,
  erased: 0,
  untagged: 0,
};

/** The name of a database refusal: its constraint, where the error carries one. */
const constraintOf = (error: unknown): unknown =>
  (error as { readonly constraint?: unknown }).constraint;

export function mailingServiceHandlers(deps: EngageDependencies) {
  const { service } = deps;
  const refuse = (reason: keyof typeof engageRefusals) => deps.refuse(409, engageRefusals[reason]);
  const at = (field: string, reason: keyof typeof engageRefusals) =>
    deps.refuse(409, engageRefusals[reason], [
      { field: `body.${field}`, message: engageRefusals[reason] },
    ]);

  /** The open link, locked, where it can still be changed. */
  async function open(tx: Tx): Promise<ServiceLink> {
    const link = await readLink(tx, { lock: true });
    if (link === null) throw refuse('serviceNoLink');
    if (link.status === 'ending') throw refuse('serviceEnding');
    return link;
  }

  async function countPeople(tx: Tx, linkId: string): Promise<ServiceCounts> {
    const rows = await engageDb(tx)
      .selectFrom(PERSON)
      .select((eb) => [
        'state',
        eb.fn.countAll<string>().as('people'),
        eb.fn.count<string>('todo').as('to_do'),
        eb.fn
          .countAll<string>()
          .filterWhere(eb.fn('cardinality', ['share_ids']), '=', 0)
          .as('untagged'),
      ])
      .where('link_id', '=', linkId)
      // Somebody who was to be sent and no longer is never left Fairfold.
      .where((eb) => eb.or([eb('state', '<>', 'waiting'), eb('todo', 'is not', null)]))
      .groupBy('state')
      .execute();
    const counts: Record<string, number> = { ...NO_ONE };
    for (const { state, people, to_do: toDo, untagged } of rows) {
      counts[state] = Number(people);
      if (state === 'sent') counts['untagged'] = Number(untagged);
      counts['toDo'] = (counts['toDo'] ?? 0) + Number(toDo);
    }
    return counts as unknown as ServiceCounts;
  }

  /** Whoever the service still has and should not, whichever link sent them. */
  async function owed(tx: Tx): Promise<ServiceOverview['owed']> {
    const { to_delete: toDelete, to_stop: toStop } = await engageDb(tx)
      .selectFrom(PERSON)
      .select((eb) => [
        eb.fn
          .countAll<string>()
          .filterWhere(eb.or([eb('todo', '=', 'erase'), eb('code', '=', 'not_deleted')]))
          .as('to_delete'),
        eb.fn
          .countAll<string>()
          .filterWhere(
            eb.and([
              eb.or([
                eb.and([eb('todo', 'in', ['stop', 'replace']), eb('state', '=', 'sent')]),
                eb('code', '=', 'not_stopped'),
              ]),
              eb.or([eb('todo', 'is', null), eb('todo', '<>', 'erase')]),
            ]),
          )
          .as('to_stop'),
      ])
      .where('external_id', 'is not', null)
      .executeTakeFirstOrThrow();
    return { toDelete: Number(toDelete), toStop: Number(toStop) };
  }

  async function shares(tx: Tx, linkId: string): Promise<ServiceShare[]> {
    const open = (await readShares(tx, linkId)).filter(({ ended }) => !ended);
    if (open.length === 0) return [];
    const { lists, segments } = await deps.audiences.options(tx);
    const names = new Map([...lists, ...segments].map(({ id, name }) => [id, name]));
    const tagged = await engageDb(tx)
      .selectFrom(PERSON)
      .innerJoin(`${SHARE} as share`, (join) =>
        join.on((eb) => eb('share.id', '=', eb.fn.any(eb.ref(`${PERSON}.share_ids`)))),
      )
      .select((eb) => ['share.id', eb.fn.countAll<string>().as('people')])
      .where(`${PERSON}.link_id`, '=', linkId)
      .where(`${PERSON}.state`, '=', 'sent')
      .groupBy('share.id')
      .execute();
    const people = new Map(tagged.map((row) => [row.id, Number(row.people)]));
    return open.map(({ id, audience, tag, problem }) => ({
      id,
      audience,
      name: audience.kind === 'everyone' ? null : (names.get(audience.id) ?? null),
      tag,
      problem: problem as ServiceShare['problem'],
      people: people.get(id) ?? 0,
    }));
  }

  const cannotLink = () => (service.demo ? 'demo' : service.seal === undefined ? 'secrets' : null);

  async function overview(tx: Tx): Promise<ServiceOverview> {
    const link = await readLink(tx, { ended: true });
    if (link === null) {
      return {
        link,
        audiences: [],
        shares: [],
        counts: NO_ONE,
        owed: { toDelete: 0, toStop: 0 },
        cannotLink: cannotLink(),
      };
    }
    const { audiences } = await engageDb(tx)
      .selectFrom(LINK)
      .select('audiences')
      .where('id', '=', link.id)
      .executeTakeFirstOrThrow();
    return {
      link,
      audiences:
        link.audienceId === null && link.status === 'working'
          ? (audiences as unknown as AudienceThere[])
          : [],
      shares: link.status === 'ended' ? [] : await shares(tx, link.id),
      counts: await countPeople(tx, link.id),
      owed: await owed(tx),
      cannotLink: cannotLink(),
    };
  }

  /** The key as it is kept, sealed for this link alone. */
  async function sealed(tx: Tx, linkId: string, key: string) {
    if (service.seal === undefined) throw refuse('serviceNotSetUp');
    const { tenantId } = await tx
      .selectNoFrom((eb) => eb.fn<string>('app.current_tenant_id', []).as('tenantId'))
      .executeTakeFirstOrThrow();
    const { sealed: value, keyVersion } = service.seal({ tenantId, linkId }, key);
    return { sealed_secret: value, key_version: keyVersion };
  }

  const sync = (tx: Tx, context: EngageContext, linkId: string) =>
    service.queue(tx, context, { linkId, task: 'sync' });

  const getMailingService = ({ tx }: { readonly tx: Tx }) => overview(tx);

  async function linkMailingService({
    tx,
    context,
    input: { body },
  }: Args<{ body: ServiceLinkInput }>): Promise<ServiceOverview> {
    if ((await readLink(tx, { lock: true })) !== null) throw refuse('serviceLinked');
    // Without the suppression secret an unsubscribe there could not be recorded here.
    if (mailingServices[body.service].takesKey && cannotLink() !== null) {
      throw refuse(cannotLink() === 'demo' ? 'serviceDemo' : 'serviceNotSetUp');
    }
    const id = service.newId();
    try {
      await engageDb(tx)
        .insertInto(LINK)
        .values({
          tenant_id: (eb) => eb.fn<string>('app.current_tenant_id', []),
          id,
          service: body.service,
          ...('apiKey' in body ? await sealed(tx, id, body.apiKey) : {}),
          created_by: context.membership.id,
          updated_by: context.membership.id,
        })
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'service_link_open') throw refuse('serviceLinked');
      throw error;
    }
    await context.audit.record({
      action: 'engage.service_link.created',
      entityId: id,
      changes: { [`${LINK}.service`]: { after: body.service } },
    });
    await service.queue(tx, context, { linkId: id, task: 'refresh' });
    return overview(tx);
  }

  async function setMailingServiceKey({
    tx,
    context,
    input: { body },
  }: Args<{ body: ServiceKeyInput }>): Promise<ServiceOverview> {
    const link = await open(tx);
    if (!mailingServices[link.service].takesKey) throw refuse('serviceNoKey');
    await engageDb(tx)
      .updateTable(LINK)
      .set({
        ...(await sealed(tx, link.id, body.apiKey)),
        status: 'new',
        problem: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({
      action: 'engage.service_link.key_changed',
      entityId: link.id,
      changes: { [`${LINK}.sealed_secret`]: {} },
    });
    await service.queue(tx, context, { linkId: link.id, task: 'refresh' });
    return overview(tx);
  }

  async function setMailingServiceAudience({
    tx,
    context,
    input: { body },
  }: Args<{ body: ServiceAudienceInput }>): Promise<ServiceOverview> {
    const link = await open(tx);
    if (link.audienceId !== null) throw refuse('serviceAudienceFixed');
    if (link.status === 'stopped') throw refuse('serviceStopped');
    if (link.status !== 'working') throw refuse('serviceNotRead');
    const { audiences } = await engageDb(tx)
      .selectFrom(LINK)
      .select('audiences')
      .where('id', '=', link.id)
      .executeTakeFirstOrThrow();
    const chosen = (audiences as unknown as AudienceThere[]).find(
      ({ id }) => id === body.audienceId,
    );
    if (chosen === undefined) throw at('audienceId', 'serviceAudienceGone');
    const purposes = await deps.audiences.purposes(tx);
    if (!purposes.some(({ key, archived }) => key === body.purpose && !archived)) {
      throw at('purpose', 'servicePurposeNotOffered');
    }
    await engageDb(tx)
      .updateTable(LINK)
      .set({
        audience_id: chosen.id,
        audience_name: chosen.name,
        purpose: body.purpose,
        // Whoever left before now is found as each person is sent.
        read_to: (deps.now ?? (() => new Date()))(),
        updated_by: context.membership.id,
      })
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({
      action: 'engage.service_link.audience_chosen',
      entityId: link.id,
      changes: {
        [`${LINK}.audience_name`]: { after: chosen.name },
        [`${LINK}.purpose`]: { after: body.purpose },
      },
    });
    return overview(tx);
  }

  async function estimateMailingServiceShare({
    tx,
    input: { body },
  }: Args<{ body: ServiceEstimateInput }>): Promise<ServiceEstimate> {
    const link = await readLink(tx);
    if (link === null || link.purpose === null) throw refuse('serviceNoAudience');
    const people = await deps.audiences.people(tx, body.audience, link.purpose, MAX_SENT + 1);
    if (people === null) throw at('audience', 'audienceGone');
    if (people.length > MAX_SENT) throw at('audience', 'serviceTooMany');
    const answers = await deps.mayContactEach(tx, {
      personIds: people,
      channel: 'email',
      message: { kind: 'marketing', purpose: link.purpose },
    });
    const count = (matches: (code: string | null) => boolean) =>
      people.filter((id) => {
        const answer = answers.get(id);
        return matches(answer === undefined ? 'no_consent' : answer.allowed ? null : answer.code);
      }).length;
    const allowed = count((code) => code === null);
    const noAddress = count((code) => code === 'no_contact_point');
    return {
      people: people.length,
      allowed,
      noAddress,
      notAgreed: people.length - allowed - noAddress,
    };
  }

  async function addMailingServiceShare({
    tx,
    context,
    input: { body },
  }: Args<{ body: ServiceShareInput }>): Promise<ServiceOverview> {
    const link = await open(tx);
    if (link.purpose === null) throw refuse('serviceNoAudience');
    const { audience, tag } = body;
    const own = (await readShares(tx, link.id)).filter(({ ended }) => !ended);
    if (own.length >= MAX_SERVICE_SHARES) throw refuse('serviceTooManyShares');
    const people = await deps.audiences.people(tx, audience, link.purpose, MAX_SENT + 1);
    if (people === null) throw at('audience', 'audienceGone');
    if (people.length > MAX_SENT) throw at('audience', 'serviceTooMany');
    let id: string;
    try {
      ({ id } = await engageDb(tx)
        .insertInto(SHARE)
        .values({
          tenant_id: (eb) => eb.fn<string>('app.current_tenant_id', []),
          link_id: link.id,
          audience_kind: audience.kind,
          audience_id: audience.kind === 'everyone' ? null : audience.id,
          tag,
          created_by: context.membership.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (constraintOf(error) === 'service_share_audience_once') {
        throw at('audience', 'serviceShared');
      }
      if (constraintOf(error) === 'service_share_tag_once') throw at('tag', 'serviceTagTaken');
      throw error;
    }
    await context.audit.record({
      action: 'engage.service_share.created',
      entityId: id,
      changes: {
        [`${SHARE}.audience_kind`]: { after: audience.kind },
        [`${SHARE}.audience_id`]: { after: audience.kind === 'everyone' ? null : audience.id },
        [`${SHARE}.tag`]: { after: tag },
      },
    });
    await sync(tx, context, link.id);
    return overview(tx);
  }

  async function endMailingServiceShare({
    tx,
    context,
    input: {
      params: { shareId },
    },
  }: Args<{ params: { shareId: string } }>): Promise<ServiceOverview> {
    const link = await readLink(tx, { lock: true });
    const ended = await engageDb(tx)
      .updateTable(SHARE)
      .set((eb) => ({
        ended_at: eb.fn<Date>('now', []),
        ended_by: context.membership.id,
      }))
      .where('id', '=', shareId)
      .where('link_id', '=', link?.id ?? null)
      .where('ended_at', 'is', null)
      .returning(['id', 'tag'])
      .executeTakeFirst();
    if (link === null || ended === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'engage.service_share.ended',
      entityId: ended.id,
      changes: { [`${SHARE}.tag`]: { before: ended.tag } },
    });
    if (link.status !== 'ending') await sync(tx, context, link.id);
    return overview(tx);
  }

  async function updateMailingService({ tx, context }: Args<unknown>): Promise<ServiceOverview> {
    const link = await open(tx);
    // Pressed again within a minute, it has nothing new to find.
    const now = (deps.now?.() ?? new Date()).getTime();
    if (link.syncedAt !== null && now - Date.parse(link.syncedAt) < 60_000) return overview(tx);
    // One that stopped, or was never read, starts from the account again.
    await service.queue(tx, context, {
      linkId: link.id,
      task: link.status === 'working' && link.audienceId !== null ? 'sync' : 'refresh',
    });
    return overview(tx);
  }

  async function endMailingService({ tx, context }: Args<unknown>): Promise<ServiceOverview> {
    const link = await open(tx);
    await engageDb(tx)
      .updateTable(LINK)
      .set((eb) => ({
        status: 'ending',
        problem: null,
        ended_at: eb.fn<Date>('now', []),
        ended_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', link.id)
      .execute();
    await context.audit.record({ action: 'engage.service_link.ended', entityId: link.id });
    await sync(tx, context, link.id);
    return overview(tx);
  }

  async function listMailingServicePeople({
    tx,
    input: { query },
  }: Args<{ query: ServicePeopleQuery }>): Promise<ServicePeoplePage> {
    const { state, cursor } = query;
    // A page's cursor is the id of its last row.
    if (cursor !== undefined && !idSchema.safeParse(cursor).success) {
      throw deps.refuse(400, engageRefusals.page);
    }
    const link = await readLink(tx, { ended: true });
    if (link === null) return { people: [], nextCursor: null };
    const rows = await engageDb(tx)
      .selectFrom(PERSON)
      .select(['id', 'person_id', 'state', 'code', 'share_ids', 'todo', 'sent_at', 'updated_at'])
      .where('link_id', '=', link.id)
      .where((eb) => eb.or([eb('state', '<>', 'waiting'), eb('todo', 'is not', null)]))
      .$if(state !== undefined, (some) => some.where('state', '=', state as string))
      .$if(cursor !== undefined, (some) => some.where('id', '>', cursor as string))
      .orderBy('id')
      .limit(PAGE + 1)
      .execute();
    const page = rows.slice(0, PAGE);
    const names = await deps.people(tx, [...new Set(page.map((row) => row.person_id))]);
    const tags = new Map((await readShares(tx, link.id)).map(({ id, tag }) => [id, tag]));
    return {
      people: page.map((row) => {
        const label = names.get(row.person_id);
        return {
          id: row.id,
          personId: row.person_id,
          name: label?.name ?? null,
          current: label?.current ?? false,
          state: row.state as ServicePersonState,
          code: row.code,
          tags: row.share_ids.flatMap((id) => tags.get(id) ?? []),
          toDo: row.todo !== null,
          sentAt: row.sent_at === null ? null : iso(row.sent_at),
          updatedAt: iso(row.updated_at),
        };
      }),
      nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  return {
    getMailingService,
    linkMailingService,
    setMailingServiceKey,
    setMailingServiceAudience,
    estimateMailingServiceShare,
    addMailingServiceShare,
    endMailingServiceShare,
    updateMailingService,
    endMailingService,
    listMailingServicePeople,
  };
}
