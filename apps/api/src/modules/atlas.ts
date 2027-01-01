// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The atlas module's composition (ADR 0016, ADR 0086): its routes and its
// warehouse table, built from the platform's dependencies. Every handler
// runs in the request's transaction, so row-level security keeps each
// workspace's themes, gaps and views its own, and the platform has checked
// the module switch and the permission before it runs. Open grants data is
// the same for every workspace; the worker loads it (worker/jobs/open-grants.ts).

import { atlasRoutes as routes } from '@pixel-scientists/atlas/contracts';
import {
  atlasHandlers,
  atlasRepoint,
  atlasSubjectRules,
  atlasWarehouse,
  placeChange,
  recipientAnswerChange,
} from '@pixel-scientists/atlas/server';
import { announcedAwards } from '@pixel-scientists/grants/server';
import {
  organisationDetails,
  organisationPostcodes,
  partiesGone,
} from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { membersWith } from '../platform/members.ts';
import { memberNames } from '../platform/members/names.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

type Tables = {
  'app.tenant': {
    id: string;
    name: string;
    timezone: string;
    base_currency: string;
    fiscal_year_start_month: number;
  };
};

const tenant = (tx: TenantTransaction) =>
  tx
    .$extendTables<Tables>()
    .selectFrom('app.tenant')
    .select(['name', 'timezone', 'base_currency', 'fiscal_year_start_month'])
    .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
    .executeTakeFirstOrThrow();

export const atlasComposition: ModuleFactory = ({ platform }) => {
  const handlers = atlasHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    members: memberNames,
    gapOwners: (tx) => membersWith(tx, 'atlas.gaps.manage'),
    today: async (tx) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: (await tenant(tx)).timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date()),
    books: async (tx) => {
      const {
        name,
        base_currency: currency,
        fiscal_year_start_month: yearStart,
      } = await tenant(tx);
      return { name, currency, yearStart };
    },
    organisation: async (tx, organisationId) => {
      const found = await organisationDetails(tx, organisationId);
      if (found === null || (await partiesGone(tx, [organisationId])).size > 0) return null;
      return {
        name: found.name,
        identifiers: found.identifiers.map(({ scheme, identifier, verifiedAt }) => ({
          scheme,
          identifier,
          verified: verifiedAt !== null,
        })),
      };
    },
    ownGrants: async (tx, start, end) => {
      const awards = await announcedAwards(tx, { start, end });
      if (awards === null) return null;
      const postcodes = await organisationPostcodes(
        tx,
        awards.map(({ organisationId }) => organisationId).filter((id) => id !== null),
      );
      return awards.map(({ round, programme, summary, organisationId, ...award }) => ({
        ...award,
        about: [round, programme, summary].join('\n'),
        postcode: organisationId === null ? null : (postcodes.get(organisationId) ?? null),
      }));
    },
  });
  const { created } = platform;

  return {
    warehouse: [atlasWarehouse],
    repoints: [atlasRepoint],
    subjectRules: atlasSubjectRules,
    routes: [
      route(routes.getOverview, handlers.getOverview),
      route(routes.getAtlasTodo, handlers.getAtlasTodo),
      route(routes.setUp, handlers.setUp),
      route(routes.getFacts, handlers.getFacts),
      route(routes.getFactsFile, handlers.getFactsFile),
      route(routes.getGapGrid, handlers.getGapGrid),
      route(routes.listFunders, handlers.listFunders),
      route(routes.getFunder, handlers.getFunder),
      route(routes.listOpenGrants, handlers.listOpenGrants),
      route(routes.getOpenGrant, handlers.getOpenGrant),
      route(routes.getOrganisationFunding, handlers.getOrganisationFunding),
      route(routes.listOrganisationGrants, handlers.listOrganisationGrants),
      route(routes.getOrganisationGrantsFile, handlers.getOrganisationGrantsFile),
      route(routes.answerRecipient, handlers.answerRecipient, {
        lastChange: recipientAnswerChange,
      }),
      route(routes.removeRecipientAnswer, handlers.removeRecipientAnswer),
      route(routes.listSources, handlers.listSources),
      route(routes.listUnplaced, handlers.listUnplaced),
      route(routes.choosePlace, handlers.choosePlace, { lastChange: placeChange }),
      route(routes.listGaps, handlers.listGaps),
      route(routes.noteGap, handlers.noteGap, {
        replay: ({ tx, id }) => handlers.readGap(tx, created(id)),
      }),
      route(routes.getGap, handlers.getGap),
      route(routes.updateGap, handlers.updateGap, changeOf('atlas.gap', 'gapId')),
      route(routes.addGapNote, handlers.addGapNote, {
        replay: ({ tx, id, input }) => handlers.readNote(tx, input.params.gapId, created(id)),
      }),
      route(routes.getGapHistory, recordHistory('atlas.gap', 'gapId')),
      route(routes.listGapOwners, handlers.listGapOwners),
      route(routes.listSavedViews, handlers.listSavedViews),
      route(routes.saveView, handlers.saveView, {
        replay: ({ tx, context, id }) => handlers.readView(tx, context.membership, created(id)),
      }),
      route(routes.removeView, handlers.removeView),
      route(routes.listThemes, handlers.listThemes),
      route(routes.addTheme, handlers.addTheme, {
        replay: ({ tx, id }) => handlers.readTheme(tx, created(id)),
      }),
      route(routes.updateTheme, handlers.updateTheme, changeOf('atlas.theme', 'themeId')),
      route(routes.listStages, handlers.listStages),
      route(routes.addStage, handlers.addStage, {
        replay: ({ tx, id }) => handlers.readStage(tx, created(id)),
      }),
      route(routes.updateStage, handlers.updateStage, changeOf('atlas.gap_stage', 'stageId')),
      route(routes.getSettings, handlers.getSettings),
      route(routes.updateSettings, handlers.updateSettings, settingsChange('atlas.setting')),
    ],
  };
};
