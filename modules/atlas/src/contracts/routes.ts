// SPDX-License-Identifier: AGPL-3.0-or-later
//
// atlas's routes (ADR 0004, ADR 0086), all for staff over the whole tenant.
// The acting member always comes from the session.
// - Members who view the map read open data, the workspace's own grants
//   added up beside it, the gaps and the sources, and save views of their own.
// - Members who may also see an organisation, in CRM or on an application,
//   read who else funds it. Those who settle matches say which published
//   recipients it is.
// - Members who note gaps add them, move them on and give them to somebody.
// - Members who set the map up name its themes and stages, place what the
//   lookup could not, and change the settings.
// Where the data comes from is the operator's to say, so no route sets it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  factsFileSchema,
  factsQuerySchema,
  factsSchema,
  funderListSchema,
  funderSchema,
  fundersQuerySchema,
  gapGridSchema,
  grantListSchema,
  grantsQuerySchema,
  openGrantSchema,
  yearsQuerySchema,
} from './facts.ts';
import {
  organisationFundingSchema,
  organisationGrantsQuerySchema,
  organisationGrantsSchema,
  recipientAnswerSchema,
} from './recipients.ts';
import {
  atlasSettingsSchema,
  gapInputSchema,
  gapListSchema,
  gapNoteInputSchema,
  gapNoteSchema,
  gapOwnersSchema,
  gapSchema,
  gapUpdateSchema,
  gapsQuerySchema,
  atlasTodoSchema,
  overviewSchema,
  placeChoiceSchema,
  savedViewInputSchema,
  savedViewListSchema,
  savedViewSchema,
  settingsInputSchema,
  sourceListSchema,
  stageInputSchema,
  stageListSchema,
  stageSchema,
  stageUpdateSchema,
  themeInputSchema,
  themeListSchema,
  themeSchema,
  themeUpdateSchema,
  unplacedListSchema,
  unplacedQuerySchema,
  unplacedSchema,
} from './workspace.ts';

const base = { audience: 'console', module: 'atlas', scope: 'tenant' } as const;
const read = { ...base, permission: 'atlas.map.read' } as const;
const gaps = { ...base, permission: 'atlas.gaps.manage' } as const;
const matches = { ...base, permission: 'atlas.matches.manage' } as const;
const settings = { ...base, permission: 'atlas.settings.manage' } as const;

const at = '/console/funding-map';
const funder = { params: z.strictObject({ funderId: idSchema }) } as const;
const grant = { params: z.strictObject({ grantId: idSchema }) } as const;
const organisation = { params: z.strictObject({ organisationId: idSchema }) } as const;
const gap = { params: z.strictObject({ gapId: idSchema }) } as const;
const view = { params: z.strictObject({ viewId: idSchema }) } as const;
const theme = { params: z.strictObject({ themeId: idSchema }) } as const;
const stage = { params: z.strictObject({ stageId: idSchema }) } as const;

const gone = { 204: null } as const;

export const getOverview = defineRoute({
  ...read,
  method: 'GET',
  path: at,
  summary: 'Read what needs doing and the headline figures',
  responses: { 200: overviewSchema },
});

/** Without the figures, so that Home need not add up every grant there is. */
export const getAtlasTodo = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/todo`,
  summary: 'Read what needs doing',
  responses: { 200: atlasTodoSchema },
});

export const setUp = defineRoute({
  ...settings,
  method: 'POST',
  path: `${at}/set-up`,
  summary: 'Start with the usual themes and stages',
  responses: { 200: overviewSchema },
});

export const getFacts = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/facts`,
  summary: 'Read who funds what, broken down one way',
  query: factsQuerySchema,
  responses: { 200: factsSchema },
});

export const getFactsFile = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/facts-file`,
  summary: 'Download the same table with its credits',
  query: factsQuerySchema,
  responses: { 200: factsFileSchema },
});

export const getGapGrid = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/gap-grid`,
  summary: 'Read every place against every theme',
  query: yearsQuerySchema,
  responses: { 200: gapGridSchema },
});

export const listFunders = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/funders`,
  summary: 'List the funders in open data',
  query: fundersQuerySchema,
  responses: { 200: funderListSchema },
});

export const getFunder = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/funders/:funderId`,
  summary: 'Read what a funder has given, and where',
  ...funder,
  responses: { 200: funderSchema },
});

export const listOpenGrants = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/grants`,
  summary: 'List open grants',
  query: grantsQuerySchema,
  responses: { 200: grantListSchema },
});

export const getOpenGrant = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/grants/:grantId`,
  summary: 'Read an open grant',
  ...grant,
  responses: { 200: openGrantSchema },
});

/** Open to a member who may see organisations in CRM or applications; for anybody else there is none. */
export const getOrganisationFunding = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/organisations/:organisationId`,
  summary: 'Read who else has funded an organisation',
  ...organisation,
  responses: { 200: organisationFundingSchema },
});

export const listOrganisationGrants = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/organisations/:organisationId/grants`,
  summary: 'List the grants others have published to an organisation',
  ...organisation,
  query: organisationGrantsQuerySchema,
  responses: { 200: organisationGrantsSchema },
});

export const getOrganisationGrantsFile = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/organisations/:organisationId/grants-file`,
  summary: 'Download the same grants with their licences',
  ...organisation,
  responses: { 200: factsFileSchema },
});

export const answerRecipient = defineRoute({
  ...matches,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/organisations/:organisationId/matches`,
  summary: 'Say whether a published recipient is this organisation',
  ...organisation,
  body: recipientAnswerSchema,
  responses: { 200: organisationFundingSchema },
});

export const removeRecipientAnswer = defineRoute({
  ...matches,
  method: 'DELETE',
  path: `${at}/organisations/:organisationId/matches/:matchId`,
  summary: 'Take back what was said about a published recipient',
  params: z.strictObject({ organisationId: idSchema, matchId: idSchema }),
  responses: gone,
});

export const listSources = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/sources`,
  summary: 'Read where the data comes from, its licences and what was left out',
  responses: { 200: sourceListSchema },
});

export const listUnplaced = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/unplaced`,
  summary: 'List places nobody could put on the map',
  query: unplacedQuerySchema,
  responses: { 200: unplacedListSchema },
});

export const choosePlace = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/unplaced`,
  summary: 'Say where a place belongs, or take that back',
  body: placeChoiceSchema,
  responses: { 200: unplacedSchema },
});

export const listGaps = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/gaps`,
  summary: 'List the gaps noted',
  query: gapsQuerySchema,
  responses: { 200: gapListSchema },
});

export const noteGap = defineRoute({
  ...gaps,
  method: 'POST',
  idempotent: true,
  path: `${at}/gaps`,
  summary: 'Note a gap, with the figures of the day',
  body: gapInputSchema,
  responses: { 201: gapSchema },
});

export const getGap = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/gaps/:gapId`,
  summary: 'Read a gap, its notes and what has moved since',
  ...gap,
  responses: { 200: gapSchema },
});

export const updateGap = defineRoute({
  ...gaps,
  method: 'PUT',
  path: `${at}/gaps/:gapId`,
  summary: 'Change a gap or move it to another stage',
  ...gap,
  refusesStale: true,
  body: gapUpdateSchema,
  responses: { 200: gapSchema },
});

export const addGapNote = defineRoute({
  ...gaps,
  method: 'POST',
  idempotent: true,
  path: `${at}/gaps/:gapId/notes`,
  summary: 'Add a note to a gap',
  ...gap,
  body: gapNoteInputSchema,
  responses: { 201: gapNoteSchema },
});

export const getGapHistory = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/gaps/:gapId/history`,
  summary: 'Read what has been done to a gap, and by whom',
  ...gap,
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const listGapOwners = defineRoute({
  ...gaps,
  method: 'GET',
  path: `${at}/gap-owners`,
  summary: 'List who a gap can be given to',
  responses: { 200: gapOwnersSchema },
});

export const listSavedViews = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/views`,
  summary: 'List saved views',
  responses: { 200: savedViewListSchema },
});

export const saveView = defineRoute({
  ...read,
  method: 'POST',
  idempotent: true,
  path: `${at}/views`,
  summary: 'Save a view',
  body: savedViewInputSchema,
  responses: { 201: savedViewSchema },
});

export const removeView = defineRoute({
  ...read,
  method: 'DELETE',
  path: `${at}/views/:viewId`,
  summary: 'Remove a saved view',
  ...view,
  responses: gone,
});

export const listThemes = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/themes`,
  summary: 'List themes and the words that mark them',
  responses: { 200: themeListSchema },
});

export const addTheme = defineRoute({
  ...settings,
  method: 'POST',
  idempotent: true,
  path: `${at}/themes`,
  summary: 'Add a theme',
  body: themeInputSchema,
  responses: { 201: themeSchema },
});

export const updateTheme = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/themes/:themeId`,
  summary: 'Change, archive or bring back a theme',
  ...theme,
  body: themeUpdateSchema,
  responses: { 200: themeSchema },
});

export const listStages = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/stages`,
  summary: 'List the stages a gap moves through',
  responses: { 200: stageListSchema },
});

export const addStage = defineRoute({
  ...settings,
  method: 'POST',
  idempotent: true,
  path: `${at}/stages`,
  summary: 'Add a stage',
  body: stageInputSchema,
  responses: { 201: stageSchema },
});

export const updateStage = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/stages/:stageId`,
  summary: 'Change, archive or bring back a stage',
  ...stage,
  body: stageUpdateSchema,
  responses: { 200: stageSchema },
});

export const getSettings = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/settings`,
  summary: "Read the tool's settings",
  responses: { 200: atlasSettingsSchema },
});

export const updateSettings = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/settings`,
  summary: "Change the tool's settings",
  body: settingsInputSchema,
  responses: { 200: atlasSettingsSchema },
});

export const atlasRoutes = {
  getOverview,
  getAtlasTodo,
  setUp,
  getFacts,
  getFactsFile,
  getGapGrid,
  listFunders,
  getFunder,
  listOpenGrants,
  getOpenGrant,
  getOrganisationFunding,
  listOrganisationGrants,
  getOrganisationGrantsFile,
  answerRecipient,
  removeRecipientAnswer,
  listSources,
  listUnplaced,
  choosePlace,
  listGaps,
  noteGap,
  getGap,
  updateGap,
  addGapNote,
  getGapHistory,
  listGapOwners,
  listSavedViews,
  saveView,
  removeView,
  listThemes,
  addTheme,
  updateTheme,
  listStages,
  addStage,
  updateStage,
  getSettings,
  updateSettings,
} as const;
