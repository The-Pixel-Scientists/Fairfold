// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage module's composition (ADR 0016, ADR 0033): its routes, the
// worker's send job, and its subject access, erasure and merge contributions. Every
// handler runs in the request's transaction, so row-level security keeps
// each answer in the caller's tenant, and the platform has checked the
// module switch and the permission before it runs.
//
// An audience is read through party's and crm's servers: everyone who agreed
// to the purpose, or the people on a list or in a segment with the current
// contacts of its organisations. The send job goes through the platform's
// consent-checked sender, the only way a module's email reaches a person:
// it asks party at the moment of sending and reads the address itself. That
// sender needs the unsubscribe and suppression secrets, so a server without
// them queues nothing (the send route refuses) and its worker fails each
// delivery with `not_set_up` instead of sending.

import { crmAudiences } from '@pixel-scientists/crm/server';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { engageRoutes } from '@pixel-scientists/engage/contracts';
import {
  engageErasure,
  engageHandlers,
  engageRepoint,
  engageSubjectData,
  engageWarehouse,
  engageSubjectRules,
  mailingSender,
  readTemplate,
  serviceKeyChange,
  type Audiences,
  type SendChecked,
} from '@pixel-scientists/engage/server';
import {
  consentPurposesIn,
  consentedPeople,
  currentContacts,
  emailRecipient,
  lastAgreed,
  mayContact,
  mayContactEach,
  organisationNames,
  partiesGone,
  partyReadsForCrm,
  peopleByIds,
} from '@pixel-scientists/party/server';
import {
  countPublicAwards,
  listPublicAwards,
  programmeTitles,
} from '@pixel-scientists/grants/server';
import { z } from 'zod';

import { signedInFormPath } from '@pixel-scientists/forms/contracts';

import { createCheckedSender } from '../email/checked.ts';
import { suppressionKeys } from '../email/suppression-hash.ts';
import { unsubscribeKeys } from '../email/unsubscribe-token.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { fundingPublicRoutes } from '../public/funding.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { registrants, registrationForms } from './engage-events.ts';
import { formInvitations } from './forms-invitations.ts';
import { partOf, publicPageChange } from './last-changes.ts';
import { serviceJobs, serviceParts } from './engage-service.ts';
import type { ModuleDependencies, ModuleFactory } from './types.ts';

/** The send queue (migration 0174): a mailing's id and nothing else. */
export const mailingSendQueue = defineQueue(
  'engage.mailing_send',
  'tenant',
  z.strictObject({ mailingId: idSchema }),
);

/** Organisations whose contacts are read in one go. */
const BATCH = 500;

const crm = crmAudiences(partyReadsForCrm);

const audiences: Audiences = {
  options: (tx) => crm.options(tx),
  purposes: (tx) => consentPurposesIn(tx),
  async people(tx, audience, purpose, enough) {
    if (audience.kind === 'everyone') {
      return consentedPeople(tx, { purpose, channel: 'email' }, enough);
    }
    const members = await crm.members(tx, audience, enough);
    if (members === null) return null;
    const people = new Set(members.flatMap(({ id, kind }) => (kind === 'person' ? [id] : [])));
    const organisations = members.flatMap(({ id, kind }) => (kind === 'organisation' ? [id] : []));
    for (let start = 0; start < organisations.length && people.size < enough; start += BATCH) {
      const contacts = await currentContacts(tx, organisations.slice(start, start + BATCH), enough);
      for (const id of contacts) people.add(id);
    }
    return [...people];
  },
};

/** The public page's history: nothing until the page has been saved once. */
const pageHistory = recordHistory('engage.public_page', 'pageId');

/** The code on a log line's object, which holds a code and a request id and nothing else. */
const codeOf = (found: unknown): string =>
  typeof found === 'object' && found !== null && 'code' in found && typeof found.code === 'string'
    ? found.code
    : 'failed';

/** The consent-checked sender over this process's mail server, or one that sends nothing. */
function checkedSender({ settings, mail, log }: ModuleDependencies): SendChecked {
  const { marketing } = settings;
  if (marketing === undefined) {
    return () => Promise.resolve({ sent: false, skipped: false, code: 'not_set_up' });
  }
  const reveal = ({ versions }: typeof marketing.unsubscribe) =>
    new Map([...versions].map(([version, secret]) => [version, secret.reveal()]));
  const send = createCheckedSender({
    sender: {
      // The module mail sender has one code more than the platform's: no address to send to.
      send: async (email) => {
        const result = await mail.sender.send(email);
        if (result.sent) return { sent: true };
        return { sent: false, code: result.code === 'no_address' ? 'failed' : result.code };
      },
    },
    logger: {
      info: () => undefined,
      warn: (found: unknown) => {
        log?.warn({ code: codeOf(found) }, 'An email was not sent');
      },
    },
    keys: unsubscribeKeys(reveal(marketing.unsubscribe), marketing.unsubscribe.current),
    suppressionKeys: suppressionKeys(reveal(marketing.suppression), marketing.suppression.current),
    portalOrigin: mail.portalOrigin,
    contact: { mayContact, emailRecipient },
  });
  // A mailing that asks people to answer a form ends with a link to it.
  return (tx, { formId, ...input }) =>
    send(tx, {
      ...input,
      ...(formId === undefined
        ? {}
        : { link: { words: 'Answer the form here', path: signedInFormPath(formId) } }),
    });
}

export const engageComposition: ModuleFactory = (deps) => {
  const { platform, settings, jobs } = deps;
  const handlers = engageHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    audiences,
    forms: formInvitations,
    mayContactEach,
    agreedAt: lastAgreed,
    people: peopleByIds,
    organisations: async (tx, ids) => {
      const names = await organisationNames(tx, ids);
      const gone = await partiesGone(tx, [...names.keys()]);
      return new Map(
        [...names].map(([id, name]) => [id, { name, current: !gone.has(id) }] as const),
      );
    },
    programmes: programmeTitles,
    registrationForms,
    registrants,
    awards: {
      on: async (tx) =>
        (
          await tx
            .$extendTables<{ 'app.tenant_module': { module: string; enabled: boolean } }>()
            .selectFrom('app.tenant_module')
            .select('enabled')
            .where('module', '=', 'grants')
            .executeTakeFirst()
        )?.enabled === true,
      count: countPublicAwards,
      list: listPublicAwards,
    },
    publicAddress: async (tx) => {
      const { slug } = await tx
        .$extendTables<{ 'app.tenant': { slug: string } }>()
        .selectFrom('app.tenant')
        .select('slug')
        .executeTakeFirstOrThrow();
      return `${deps.mail.portalOrigin}/${encodeURIComponent(slug)}/what-we-fund`;
    },
    timeZone: async (tx) => {
      const { id } = await tx
        .$extendTables<{ 'app.tenant': { id: string } }>()
        .selectFrom('app.tenant')
        .select('id')
        .executeTakeFirstOrThrow();
      return platform.tenantTimeZone(tx, id);
    },
    canSend: settings.marketing !== undefined,
    service: serviceParts(deps),
    queueSend: async (tx, mailingId, by) => {
      await sendJob(
        tx,
        mailingSendQueue,
        { mailingId },
        { sender: jobs, requestId: by.requestId, causingUserId: by.membershipId },
        by.startAfter === undefined ? {} : { startAfter: by.startAfter },
      );
    },
  });

  const send = mailingSender(checkedSender(deps), lastAgreed);
  const sendJobHandler: ModuleJob = {
    queue: mailingSendQueue,
    handler: async (trx, job) => {
      const payload = mailingSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const { mailingId } = payload.data;
      const outcome = await send(trx, { mailingId, requestId: job.context.requestId });
      if (outcome === 'missing') throw new JobError('not_found');
      // The next batch is a job of its own, sent with this one's work.
      if (outcome === 'more') await sendJob(trx, mailingSendQueue, { mailingId }, job.context);
    },
  };

  return {
    routes: [
      route(engageRoutes.listMailings, handlers.listMailings),
      route(engageRoutes.listAudienceOptions, handlers.listAudienceOptions),
      route(engageRoutes.getMailing, handlers.getMailing),
      route(engageRoutes.estimateAudience, handlers.estimateAudience),
      route(engageRoutes.getFormReplies, handlers.getFormReplies),
      route(engageRoutes.listDeliveries, handlers.listDeliveries),
      route(engageRoutes.listPersonDeliveries, handlers.listPersonDeliveries),
      route(engageRoutes.createMailing, handlers.createMailing, {
        replay: ({ tx, context, id }) =>
          handlers.getMailing({
            tx,
            context,
            input: { params: { mailingId: platform.created(id) } },
          }),
      }),
      route(
        engageRoutes.updateMailing,
        handlers.updateMailing,
        changeOf('engage.mailing', 'mailingId'),
      ),
      route(engageRoutes.removeMailing, handlers.removeMailing),
      route(engageRoutes.sendMailing, handlers.sendMailing),
      route(engageRoutes.cancelMailing, handlers.cancelMailing),
      route(engageRoutes.retryMailing, handlers.retryMailing),
      route(engageRoutes.listTemplates, handlers.listTemplates),
      route(engageRoutes.createTemplate, handlers.createTemplate, {
        replay: async ({ tx, id }) => {
          const template = await readTemplate(tx, platform.created(id));
          if (template === undefined) throw platform.notFound();
          return template;
        },
      }),
      route(
        engageRoutes.updateTemplate,
        handlers.updateTemplate,
        changeOf('engage.mailing_template', 'templateId'),
      ),
      route(
        engageRoutes.getTemplateHistory,
        recordHistory('engage.mailing_template', 'templateId'),
      ),
      route(engageRoutes.removeTemplate, handlers.removeTemplate),
      route(engageRoutes.listStories, handlers.listStories),
      route(engageRoutes.listPublishedStories, handlers.listPublishedStories),
      route(engageRoutes.getStory, handlers.getStory),
      route(engageRoutes.createStory, handlers.createStory, {
        replay: ({ tx, context, id }) =>
          handlers.getStory({ tx, context, input: { params: { storyId: platform.created(id) } } }),
      }),
      route(engageRoutes.updateStory, handlers.updateStory, changeOf('engage.story', 'storyId')),
      route(engageRoutes.removeStory, handlers.removeStory),
      route(engageRoutes.addStoryConsent, handlers.addStoryConsent),
      route(engageRoutes.removeStoryConsent, handlers.removeStoryConsent),
      route(engageRoutes.withdrawStoryConsent, handlers.withdrawStoryConsent),
      route(engageRoutes.publishStory, handlers.publishStory),
      route(engageRoutes.withdrawStory, handlers.withdrawStory),
      route(
        engageRoutes.getStoryHistory,
        recordHistory('engage.story', 'storyId', {
          parts: [
            { table: 'engage.story_consent', column: 'story_id' },
            { table: 'engage.story_picture', column: 'story_id' },
          ],
        }),
      ),
      route(engageRoutes.uploadStoryPicture, handlers.uploadStoryPicture, {
        replay: async ({ tx, id }) => {
          const file = await handlers.replayStoryPicture(tx, platform.created(id));
          if (file === undefined) throw platform.notFound();
          return file;
        },
      }),
      route(engageRoutes.addStoryPicture, handlers.addStoryPicture),
      route(
        engageRoutes.updateStoryPicture,
        handlers.updateStoryPicture,
        partOf(['engage.story', 'storyId'], ['engage.story_picture', 'pictureId']),
      ),
      route(engageRoutes.removeStoryPicture, handlers.removeStoryPicture),
      route(engageRoutes.getStoryPicture, handlers.getStoryPicture),
      route(engageRoutes.getEngageOverview, handlers.getEngageOverview),
      route(engageRoutes.getMailingHistory, recordHistory('engage.mailing', 'mailingId')),
      route(
        engageRoutes.getEventHistory,
        recordHistory('engage.event', 'eventId', {
          parts: [{ table: 'engage.event_attendee', column: 'event_id' }],
        }),
      ),
      route(engageRoutes.getPublicPage, handlers.getPublicPage),
      route(engageRoutes.updatePublicPage, handlers.updatePublicPage, publicPageChange),
      // Publishing twice, or taking down twice, answers the page as it is, so neither needs a key.
      route(engageRoutes.publishPublicPage, handlers.publishPublicPage),
      route(engageRoutes.unpublishPublicPage, handlers.unpublishPublicPage),
      route(engageRoutes.getPublicPageHistory, async ({ tx, context, input }) => {
        const { id } = await handlers.getPublicPage({ tx, context, input });
        if (id === null) return { events: [], nextCursor: null };
        return pageHistory({ tx, context, input: { ...input, params: { pageId: id } } });
      }),
      route(engageRoutes.listPageAwards, handlers.listPageAwards),
      route(engageRoutes.holdBackAward, handlers.holdBackAward),
      route(engageRoutes.listAwardAgain, handlers.listAwardAgain),
      route(engageRoutes.listEvents, handlers.listEvents),
      route(engageRoutes.listEventChoices, handlers.listEventChoices),
      route(engageRoutes.listAttendance, handlers.listAttendance),
      route(engageRoutes.getEvent, handlers.getEvent),
      route(engageRoutes.createEvent, handlers.createEvent, {
        replay: ({ tx, context, id }) =>
          handlers.getEvent({ tx, context, input: { params: { eventId: platform.created(id) } } }),
      }),
      // An API client's change of a record is replayed from the record as it reads now (ADR 0066).
      route(engageRoutes.updateEvent, handlers.updateEvent, {
        replay: handlers.getEvent,
        ...changeOf('engage.event', 'eventId'),
      }),
      route(engageRoutes.removeEvent, handlers.removeEvent),
      route(engageRoutes.cancelEvent, handlers.cancelEvent),
      route(engageRoutes.addAttendee, handlers.addAttendee, { replay: handlers.getEvent }),
      route(engageRoutes.changeAttendee, handlers.changeAttendee, {
        replay: handlers.getEvent,
        ...partOf(['engage.event', 'eventId'], ['engage.event_attendee', 'attendeeId']),
      }),
      route(engageRoutes.removeAttendee, handlers.removeAttendee),
      route(engageRoutes.takeRegistrations, handlers.takeRegistrations),
      route(engageRoutes.getMailingService, handlers.getMailingService),
      route(engageRoutes.linkMailingService, handlers.linkMailingService),
      route(engageRoutes.setMailingServiceKey, handlers.setMailingServiceKey, serviceKeyChange),
      route(engageRoutes.setMailingServiceAudience, handlers.setMailingServiceAudience),
      route(engageRoutes.estimateMailingServiceShare, handlers.estimateMailingServiceShare),
      route(engageRoutes.addMailingServiceShare, handlers.addMailingServiceShare),
      route(engageRoutes.endMailingServiceShare, handlers.endMailingServiceShare),
      route(engageRoutes.updateMailingService, handlers.updateMailingService),
      route(engageRoutes.endMailingService, handlers.endMailingService),
      route(engageRoutes.listMailingServicePeople, handlers.listMailingServicePeople),
      ...fundingPublicRoutes(deps),
    ],
    jobs: [sendJobHandler, ...serviceJobs(deps, audiences)],
    subjectData: [engageSubjectData],
    erasure: [engageErasure],
    warehouse: [engageWarehouse],
    repoints: [engageRepoint],
    subjectRules: engageSubjectRules,
  };
};
