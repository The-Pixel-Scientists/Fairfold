// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's routes (ADR 0004): console only, over the whole tenant, each
// under one of the engage permissions. The acting member always comes from
// the session.
//
// - Members who view mailings read them, the lists and segments one can go
//   to, an estimate of who one would reach, and what became of each
//   delivery.
// - Members who write mailings make, change and remove drafts.
// - Members who send mailings queue one for its audience, and cancel one
//   that has not finished. Sending is its own permission, so the member who
//   writes need not be the member who sends.
// - The link to the mailing service (ADR 0131) is in mailing-service.ts. The
//   same members set it up as send mailings, because it decides where
//   people's addresses go, and most of that asks them to confirm it is them.
// - Members who view mailings also read stories and the consent behind
//   them; the stories published now are a read an API client or an agent
//   may make. Members who manage stories write them, record and withdraw
//   consent, publish them and take them down.
// - Members who view mailings also read events, who came to each, and the
//   events of one person or organisation. Members who manage events make,
//   change, cancel and remove them and record who was invited, registered
//   and came.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileViewSchema, MAX_FILE_BYTES, pictureTypes } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  audienceEstimateSchema,
  audienceOptionsSchema,
  deliveryPageSchema,
  deliveryQuerySchema,
  personDeliveryListSchema,
  personDeliveryQuerySchema,
  formRepliesSchema,
  mailingInputSchema,
  mailingListSchema,
  mailingSchema,
  sendInputSchema,
} from './mailings.ts';
import {
  attendanceListSchema,
  attendanceQuerySchema,
  attendeeChangeSchema,
  attendeeInputSchema,
  eventChoicesSchema,
  eventInputSchema,
  eventListSchema,
  eventSchema,
  registrationsTakenSchema,
} from './events.ts';
import {
  consentEndInputSchema,
  consentInputSchema,
  publishedStoriesSchema,
  storyInputSchema,
  storyListSchema,
  storySchema,
} from './stories.ts';
import { mailingServiceRoutes } from './mailing-service.ts';
import { engageOverviewSchema } from './overview.ts';
import {
  fundingQuerySchema,
  fundingSchema,
  holdBackSchema,
  pageAwardPageSchema,
  pageAwardQuerySchema,
  pageSettingsSchema,
  publicPageSchema,
  publicStoriesQuerySchema,
  publicStoryPageSchema,
  publicStoryReadSchema,
  slugParams,
} from './page.ts';
import { pictureChangeSchema, pictureInputSchema } from './pictures.ts';
import { templateInputSchema, templateListSchema, templateSchema } from './templates.ts';

const base = { audience: 'console', module: 'engage', scope: 'tenant' } as const;
const read = { ...base, permission: 'engage.mailings.read' } as const;
const manage = { ...base, permission: 'engage.mailings.manage' } as const;
const send = { ...base, permission: 'engage.mailings.send' } as const;
const stories = { ...base, permission: 'engage.stories.manage' } as const;
const events = { ...base, permission: 'engage.events.manage' } as const;
const page = { ...base, permission: 'engage.page.manage' } as const;

const mailing = { params: z.strictObject({ mailingId: idSchema }) } as const;
const story = { params: z.strictObject({ storyId: idSchema }) } as const;
const consent = {
  params: z.strictObject({ storyId: idSchema, consentId: idSchema }),
} as const;
const picture = {
  params: z.strictObject({ storyId: idSchema, pictureId: idSchema }),
} as const;
const award = { params: z.strictObject({ applicationId: idSchema }) } as const;
const event = { params: z.strictObject({ eventId: idSchema }) } as const;
const attendee = {
  params: z.strictObject({ eventId: idSchema, attendeeId: idSchema }),
} as const;

export const listMailings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/mailings',
  outside: { carries: 'internal', tool: 'list_mailings' },
  summary: 'List mailings, newest first',
  responses: { 200: mailingListSchema },
});

export const listAudienceOptions = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/mailing-audiences',
  summary: 'List the lists and segments a mailing can go to',
  responses: { 200: audienceOptionsSchema },
});

export const getMailing = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId',
  summary: 'Read a mailing with its message and delivery counts',
  responses: { 200: mailingSchema },
});

export const estimateAudience = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId/audience',
  summary: 'Estimate who a mailing would reach now and who the consent check would leave out',
  responses: { 200: audienceEstimateSchema },
});

export const getFormReplies = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId/form-replies',
  summary: 'Count how many of the people a mailing reached have answered the form it asked about',
  responses: { 200: formRepliesSchema },
});

export const listDeliveries = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId/deliveries',
  summary: "List a mailing's deliveries with what became of each",
  query: deliveryQuerySchema,
  responses: { 200: deliveryPageSchema },
});

export const listPersonDeliveries = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/mailing-deliveries',
  summary: 'List the mailings sent to one person, newest first',
  query: personDeliveryQuerySchema,
  responses: { 200: personDeliveryListSchema },
});

export const createMailing = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/mailings',
  summary: 'Make a draft mailing',
  body: mailingInputSchema,
  responses: { 201: mailingSchema },
});

export const updateMailing = defineRoute({
  ...manage,
  ...mailing,
  method: 'PUT',
  refusesStale: true,
  path: '/console/mailings/:mailingId',
  summary: 'Change a draft mailing',
  body: mailingInputSchema,
  responses: { 200: mailingSchema },
});

export const removeMailing = defineRoute({
  ...manage,
  ...mailing,
  method: 'DELETE',
  path: '/console/mailings/:mailingId',
  summary: 'Remove a draft mailing',
  responses: { 204: null },
});

export const sendMailing = defineRoute({
  ...send,
  ...mailing,
  method: 'POST',
  path: '/console/mailings/:mailingId/send',
  summary:
    'Queue a mailing for everyone in its audience who agreed to its purpose, now or at a later time',
  body: sendInputSchema,
  responses: { 200: mailingSchema },
});

export const cancelMailing = defineRoute({
  ...send,
  ...mailing,
  method: 'POST',
  path: '/console/mailings/:mailingId/cancel',
  summary: 'Stop a mailing that has not finished sending',
  responses: { 200: mailingSchema },
});

export const retryMailing = defineRoute({
  ...send,
  ...mailing,
  method: 'POST',
  path: '/console/mailings/:mailingId/retry',
  summary:
    "Try a sent mailing's failed emails again, checking each person's consent again as it sends",
  responses: { 200: mailingSchema },
});

export const listStories = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/stories',
  outside: { carries: 'internal', tool: 'list_stories' },
  summary:
    'List stories, newest first, with how many of the people in each have consent that holds',
  responses: { 200: storyListSchema },
});

export const listPublishedStories = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/published-stories',
  summary: 'List the stories published now, newest first, with their words',
  // A published story may name the people who agreed to be in it.
  outside: { carries: 'personal', tool: 'list_published_stories' },
  responses: { 200: publishedStoriesSchema },
});

export const getStory = defineRoute({
  ...read,
  ...story,
  method: 'GET',
  path: '/console/stories/:storyId',
  summary: 'Read a story with the consent of each person in it',
  responses: { 200: storySchema },
});

export const createStory = defineRoute({
  ...stories,
  method: 'POST',
  idempotent: true,
  path: '/console/stories',
  summary: 'Write a draft story',
  body: storyInputSchema,
  responses: { 201: storySchema },
});

export const updateStory = defineRoute({
  ...stories,
  ...story,
  method: 'PUT',
  refusesStale: true,
  path: '/console/stories/:storyId',
  summary: 'Change a draft story',
  body: storyInputSchema,
  responses: { 200: storySchema },
});

export const removeStory = defineRoute({
  ...stories,
  ...story,
  method: 'DELETE',
  path: '/console/stories/:storyId',
  summary: 'Remove a draft story',
  responses: { 204: null },
});

export const addStoryConsent = defineRoute({
  ...stories,
  ...story,
  method: 'POST',
  path: '/console/stories/:storyId/consents',
  summary: "Record a person's consent to be in a draft story",
  body: consentInputSchema,
  responses: { 200: storySchema },
});

export const removeStoryConsent = defineRoute({
  ...stories,
  ...consent,
  method: 'DELETE',
  path: '/console/stories/:storyId/consents/:consentId',
  summary: 'Remove a consent recorded in error against a draft story',
  responses: { 200: storySchema },
});

export const withdrawStoryConsent = defineRoute({
  ...stories,
  ...consent,
  method: 'POST',
  path: '/console/stories/:storyId/consents/:consentId/withdraw',
  summary: 'Record that a person withdrew consent, which takes a published story down',
  body: consentEndInputSchema,
  responses: { 200: storySchema },
});

export const publishStory = defineRoute({
  ...stories,
  ...story,
  method: 'POST',
  path: '/console/stories/:storyId/publish',
  summary: 'Publish a draft story whose people all have consent that holds',
  responses: { 200: storySchema },
});

export const withdrawStory = defineRoute({
  ...stories,
  ...story,
  method: 'POST',
  path: '/console/stories/:storyId/withdraw',
  summary: 'Take a published story down',
  responses: { 200: storySchema },
});

export const getStoryHistory = defineRoute({
  ...read,
  ...story,
  method: 'GET',
  path: '/console/stories/:storyId/history',
  summary: 'Read the changes to a story, its consents and its pictures, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const uploadStoryPicture = defineRoute({
  ...stories,
  method: 'POST',
  idempotent: true,
  path: '/console/story-picture-files',
  summary:
    'Upload a picture to add to a story, stripped of hidden details and scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const addStoryPicture = defineRoute({
  ...stories,
  ...story,
  method: 'POST',
  path: '/console/stories/:storyId/pictures',
  summary: 'Add an uploaded picture to a draft story, with what it shows and who is in it',
  body: pictureInputSchema,
  responses: { 200: storySchema },
});

export const updateStoryPicture = defineRoute({
  ...stories,
  ...picture,
  method: 'PUT',
  path: '/console/stories/:storyId/pictures/:pictureId',
  refusesStale: true,
  summary: "Change what a draft story's picture says about itself",
  body: pictureChangeSchema,
  responses: { 200: storySchema },
});

export const removeStoryPicture = defineRoute({
  ...stories,
  ...picture,
  method: 'DELETE',
  path: '/console/stories/:storyId/pictures/:pictureId',
  summary: 'Take a picture away from a story and delete its file, published or not',
  responses: { 200: storySchema },
});

export const getStoryPicture = defineRoute({
  ...read,
  ...picture,
  method: 'GET',
  path: '/console/stories/:storyId/pictures/:pictureId',
  summary: "Read one of a story's pictures",
  responses: { 200: { raw: pictureTypes } },
});

export const getEngageOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/communications-overview',
  summary: 'Read what needs doing in Communications, and what went out in the last twelve months',
  responses: { 200: engageOverviewSchema },
});

export const getMailingHistory = defineRoute({
  ...read,
  ...mailing,
  method: 'GET',
  path: '/console/mailings/:mailingId/history',
  summary: 'Read the changes to a mailing, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const getEventHistory = defineRoute({
  ...read,
  ...event,
  method: 'GET',
  path: '/console/events/:eventId/history',
  summary: 'Read the changes to an event and who was recorded against it, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

// The public page. Its awards list has the page's own permission and not the
// read one, because it names the awards staff keep out of sight and why.

export const getPublicPage = defineRoute({
  ...page,
  method: 'GET',
  path: '/console/public-page',
  summary: 'Read how the public page of what the funder funds is set up',
  responses: { 200: publicPageSchema },
});

export const updatePublicPage = defineRoute({
  ...page,
  method: 'PUT',
  path: '/console/public-page',
  summary: "Change the public page's words and what it shows",
  refusesStale: true,
  body: pageSettingsSchema,
  responses: { 200: publicPageSchema },
});

export const publishPublicPage = defineRoute({
  ...page,
  method: 'POST',
  path: '/console/public-page/publish',
  summary: 'Publish the page, so anyone can read it',
  responses: { 200: publicPageSchema },
});

export const unpublishPublicPage = defineRoute({
  ...page,
  method: 'POST',
  path: '/console/public-page/unpublish',
  summary: 'Take the page down, so nobody outside can read it',
  responses: { 200: publicPageSchema },
});

export const getPublicPageHistory = defineRoute({
  ...page,
  method: 'GET',
  path: '/console/public-page/history',
  summary: 'Read the changes to the public page and the awards kept off it, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const listPageAwards = defineRoute({
  ...page,
  method: 'GET',
  path: '/console/public-page/awards',
  summary: 'List the awards the public page shows, or the ones kept off it with why',
  query: pageAwardQuerySchema,
  responses: { 200: pageAwardPageSchema },
});

export const holdBackAward = defineRoute({
  ...page,
  ...award,
  method: 'POST',
  path: '/console/public-page/awards/:applicationId/hold-back',
  summary: 'Keep an award off the public page, saying why',
  body: holdBackSchema,
  responses: { 204: null },
});

export const listAwardAgain = defineRoute({
  ...page,
  ...award,
  method: 'POST',
  path: '/console/public-page/awards/:applicationId/list',
  summary: 'Put an award back on the public page',
  responses: { 204: null },
});

// What anyone reads, with no session (ADR 0019, ADR 0071). The API answers
// these only through engage's three public functions, which find the tenant
// from the slug themselves. An unknown funder, one that is suspended and one
// with Communications off are the same not found; a page that is not
// published is said to be so, because the portal's front page asks.

const anyone = {
  audience: 'public',
  module: 'engage',
  permission: null,
  scope: null,
  method: 'GET',
} as const;
const publicStory = { params: slugParams.extend({ storyId: idSchema }) } as const;

export const getFunding = defineRoute({
  ...anyone,
  path: '/public/tenants/:slug/funding',
  summary: "Read a funder's published page of what it funds, with the awards a filter finds",
  params: slugParams,
  query: fundingQuerySchema,
  responses: { 200: fundingSchema },
});

export const listPublicStories = defineRoute({
  ...anyone,
  path: '/public/tenants/:slug/stories',
  summary: 'List the stories a funder has published on its page, newest first',
  params: slugParams,
  query: publicStoriesQuerySchema,
  responses: { 200: publicStoryPageSchema },
});

export const getPublicStory = defineRoute({
  ...anyone,
  ...publicStory,
  path: '/public/tenants/:slug/stories/:storyId',
  summary: 'Read one published story',
  responses: { 200: publicStoryReadSchema },
});

export const getPublicStoryPicture = defineRoute({
  ...anyone,
  path: '/public/tenants/:slug/stories/:storyId/pictures/:pictureId',
  summary: 'Read a picture in a published story',
  params: slugParams.extend({ storyId: idSchema, pictureId: idSchema }),
  responses: { 200: { raw: pictureTypes } },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicPageRoutes = {
  getFunding,
  listPublicStories,
  getPublicStory,
  getPublicStoryPicture,
} as const;

export const listEvents = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/events',
  outside: { carries: 'internal', tool: 'list_events' },
  summary: 'List events, latest first, with how many people came to each',
  responses: { 200: eventListSchema },
});

export const listEventChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/event-choices',
  outside: { carries: 'internal' },
  summary: 'List the programmes and registration forms an event can link to',
  responses: { 200: eventChoicesSchema },
});

export const listAttendance = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/event-attendance',
  summary: "List one person's or one organisation's events and their part in each",
  query: attendanceQuerySchema,
  responses: { 200: attendanceListSchema },
});

export const getEvent = defineRoute({
  ...read,
  ...event,
  method: 'GET',
  path: '/console/events/:eventId',
  outside: { carries: 'personal' },
  summary: 'Read an event with everyone recorded against it',
  responses: { 200: eventSchema },
});

export const createEvent = defineRoute({
  ...events,
  method: 'POST',
  idempotent: true,
  path: '/console/events',
  outside: { carries: 'personal' },
  summary: 'Make an event',
  body: eventInputSchema,
  responses: { 201: eventSchema },
});

export const updateEvent = defineRoute({
  ...events,
  ...event,
  method: 'PUT',
  refusesStale: true,
  path: '/console/events/:eventId',
  outside: { carries: 'personal' },
  summary: 'Change an event that has not been cancelled',
  body: eventInputSchema,
  responses: { 200: eventSchema },
});

export const removeEvent = defineRoute({
  ...events,
  ...event,
  method: 'DELETE',
  path: '/console/events/:eventId',
  summary: 'Remove an event no one is recorded against',
  responses: { 204: null },
});

export const cancelEvent = defineRoute({
  ...events,
  ...event,
  method: 'POST',
  path: '/console/events/:eventId/cancel',
  summary: 'Cancel an event, keeping who was recorded against it',
  responses: { 200: eventSchema },
});

export const addAttendee = defineRoute({
  ...events,
  ...event,
  method: 'POST',
  idempotent: true,
  path: '/console/events/:eventId/attendees',
  outside: { carries: 'personal' },
  summary: 'Record a person against an event',
  body: attendeeInputSchema,
  responses: { 200: eventSchema },
});

export const changeAttendee = defineRoute({
  ...events,
  ...attendee,
  method: 'PUT',
  path: '/console/events/:eventId/attendees/:attendeeId',
  refusesStale: true,
  outside: { carries: 'personal' },
  summary: "Change a person's part in an event",
  body: attendeeChangeSchema,
  responses: { 200: eventSchema },
});

export const removeAttendee = defineRoute({
  ...events,
  ...attendee,
  method: 'DELETE',
  path: '/console/events/:eventId/attendees/:attendeeId',
  summary: 'Remove a person recorded against an event in error',
  responses: { 200: eventSchema },
});

export const takeRegistrations = defineRoute({
  ...events,
  ...event,
  method: 'POST',
  path: '/console/events/:eventId/registrations',
  summary: "Add everyone who signed in and sent the event's registration form as registered",
  responses: { 200: registrationsTakenSchema },
});

const template = { params: z.strictObject({ templateId: idSchema }) } as const;

export const listTemplates = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/mailing-templates',
  summary: 'List mailing templates, by name',
  responses: { 200: templateListSchema },
});

export const createTemplate = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/mailing-templates',
  summary: 'Make a mailing template',
  body: templateInputSchema,
  responses: { 201: templateSchema },
});

export const updateTemplate = defineRoute({
  ...manage,
  ...template,
  method: 'PUT',
  refusesStale: true,
  path: '/console/mailing-templates/:templateId',
  summary: "Change a mailing template's name or words; mailings made from it keep theirs",
  body: templateInputSchema,
  responses: { 200: templateSchema },
});

export const getTemplateHistory = defineRoute({
  ...read,
  ...template,
  method: 'GET',
  path: '/console/mailing-templates/:templateId/history',
  summary: 'Read the changes to a mailing template, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const removeTemplate = defineRoute({
  ...manage,
  ...template,
  method: 'DELETE',
  path: '/console/mailing-templates/:templateId',
  summary: 'Remove a mailing template; mailings made from it keep their words',
  responses: { 204: null },
});

export const engageRoutes = {
  listMailings,
  listAudienceOptions,
  getMailing,
  estimateAudience,
  getFormReplies,
  listDeliveries,
  listPersonDeliveries,
  createMailing,
  updateMailing,
  removeMailing,
  sendMailing,
  cancelMailing,
  retryMailing,
  listTemplates,
  createTemplate,
  updateTemplate,
  getTemplateHistory,
  removeTemplate,
  listStories,
  listPublishedStories,
  getStory,
  createStory,
  updateStory,
  removeStory,
  addStoryConsent,
  removeStoryConsent,
  withdrawStoryConsent,
  publishStory,
  withdrawStory,
  getStoryHistory,
  uploadStoryPicture,
  addStoryPicture,
  updateStoryPicture,
  removeStoryPicture,
  getStoryPicture,
  getEngageOverview,
  getMailingHistory,
  getEventHistory,
  getPublicPage,
  updatePublicPage,
  publishPublicPage,
  unpublishPublicPage,
  getPublicPageHistory,
  listPageAwards,
  holdBackAward,
  listAwardAgain,
  listEvents,
  listEventChoices,
  listAttendance,
  getEvent,
  createEvent,
  updateEvent,
  removeEvent,
  cancelEvent,
  addAttendee,
  changeAttendee,
  removeAttendee,
  takeRegistrations,
  ...mailingServiceRoutes,
} as const;
