// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API and asks of it. Defined once, here, so
// useLoad reads again only when the page asks it to.

import { keepingOthers } from '@pixel-scientists/ui/tool';
import type { OpenedAt } from '@pixel-scientists/ui/tool';
import { call, ProblemError } from '@pixel-scientists/domain/api';
import { idSchema } from '@pixel-scientists/domain';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';

import {
  askQuerySchema,
  campaignQuerySchema,
  claimQuerySchema,
  fundraisingRoutes as routes,
  fundraisingSettingsSchema,
  giftQuerySchema,
  legacyQuerySchema,
  letterQuerySchema,
  promiseQuerySchema,
  supporterQuerySchema,
  thanksQuerySchema,
} from '../contracts/index.ts';
import type {
  AskInput,
  CampaignInput,
  DeclarationChange,
  DeclarationInput,
  FundraisingSettingsInput,
  GiftImport,
  GiftInput,
  ImportCheck,
  LegacyInput,
  PromiseInput,
  SavedFundraisingSettings,
  ScheduleLayout,
  SentClaim,
  SettledClaim,
  StopPromise,
  Supporter,
  ThankInput,
  VoidReason,
} from '../contracts/index.ts';

/** The address's search as a query, or none where someone edited it into something else. */
function queryFrom<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  search: string,
): T | Record<string, never> {
  const parsed = schema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return parsed.success ? parsed.data : {};
}

/** An id the address names for a form to start from, or nothing. */
export function idFrom(search: string, name: string): string {
  const value = new URLSearchParams(search).get(name) ?? '';
  return idSchema.safeParse(value).success ? value : '';
}

export const loadSettings = () => call(routes.getFundraisingSettings, {});
export const loadChoices = () => call(routes.getFundraisingChoices, {});
/** Changes the parts given, and keeps what a colleague has changed since `settings` was read. */
export const saveSettings = keepingOthers<SavedFundraisingSettings, FundraisingSettingsInput>({
  load: loadSettings,
  input: (settings) => fundraisingSettingsSchema.parse(settings),
  send: (body, options) => call(routes.setFundraisingSettings, { body }, options),
});

/** The organisation's words, and the campaigns, funds and people a form can offer. */
export async function loadFormChoices() {
  const [settings, choices] = await Promise.all([loadSettings(), loadChoices()]);
  return { settings, choices };
}

export type FormChoices = Awaited<ReturnType<typeof loadFormChoices>>;

export const loadOverview = () => call(routes.getFundraisingOverview, {});

export const loadSupporters = (search: string) =>
  call(routes.listSupporters, { query: queryFrom(supporterQuerySchema, search) });
/** Every supporter the address's search finds, for a download. */
export const loadEverySupporter = (search: string) =>
  call(routes.listSupporters, {
    query: { ...queryFrom(supporterQuerySchema, search), page: '1', all: 'yes' },
  });
export const loadSupporter = (supporterId: string) =>
  call(routes.getSupporter, { params: { supporterId } });
/** A supporter, or null for someone with no fundraising history yet. */
export async function findSupporter(supporterId: string): Promise<Supporter | null> {
  try {
    return await loadSupporter(supporterId);
  } catch (error) {
    if (error instanceof ProblemError && error.status === 404) return null;
    throw error;
  }
}
/** Who a form starts with, if they are a supporter already. */
const loadDonor = async (supporterId: string) =>
  (await findSupporter(supporterId))?.supporter ?? null;
/** `key` is the supporter, a slash, and a number that changes to read them again. */
export const loadSupporterAgain = (key: string) => loadSupporter(key.split('/')[0] ?? '');

export async function loadGifts(search: string) {
  const [list, offered] = await Promise.all([
    call(routes.listGifts, { query: queryFrom(giftQuerySchema, search) }),
    loadFormChoices(),
  ]);
  return { list, ...offered };
}
/** Every gift the address's search finds, for a download. */
export const loadEveryGift = (search: string) =>
  call(routes.listGifts, {
    query: { ...queryFrom(giftQuerySchema, search), page: '1', all: 'yes' },
  });
export const loadGift = (giftId: string) => call(routes.getGift, { params: { giftId } });
export const loadGiftHistory = (giftId: string, query: RecordHistoryQuery) =>
  call(routes.getGiftHistory, { params: { giftId }, query });

/** The gifts a record brought in: the first page, which links to the rest. */
export const loadGiftsFrom = (key: string) => {
  const [name = '', id = ''] = key.split('/');
  return call(routes.listGifts, { query: { [name]: id } });
};

/**
 * What a gift can come from for one donor: their live promises, their open
 * asks and every open legacy. `key` is the donor, or nothing.
 */
export async function loadSources(donor: string) {
  const [promises, asks, legacies] = await Promise.all([
    donor === '' ? null : call(routes.listPromises, { query: { donor, show: 'live' } }),
    donor === '' ? null : call(routes.listAsks, { query: { party: donor, show: 'all' } }),
    call(routes.listLegacies, { query: { show: 'open' } }),
  ]);
  return {
    promises: promises?.promises ?? [],
    asks: asks?.asks ?? [],
    legacies: legacies.legacies,
  };
}

/** `key` is the gift to change, then the donor, promise, legacy and ask a new one starts from. */
export async function loadGiftForm(key: string) {
  const [giftId = '', donor = '', promiseId = '', legacyId = '', askId = ''] = key.split('/');
  const [offered, gift, supporter, promise, legacy, ask] = await Promise.all([
    loadFormChoices(),
    giftId === '' ? null : loadGift(giftId),
    donor === '' ? null : loadDonor(donor),
    promiseId === '' ? null : loadPromise(promiseId),
    legacyId === '' ? null : loadLegacy(legacyId),
    askId === '' ? null : loadAsk(askId),
  ]);
  return { ...offered, gift, donor: supporter, promise, legacy, ask };
}

export const saveGift = (giftId: string | null, body: GiftInput, options: OpenedAt) =>
  giftId === null
    ? call(routes.recordGift, { body })
    : call(routes.updateGift, { params: { giftId }, body }, options);
export const voidGift = (giftId: string, reason: VoidReason) =>
  call(routes.voidGift, { params: { giftId }, body: { reason } });

export async function loadImport() {
  const [offered, { imports }] = await Promise.all([
    loadFormChoices(),
    call(routes.listGiftImports, {}),
  ]);
  return { ...offered, imports };
}
export const checkImport = (body: ImportCheck) => call(routes.checkGiftImport, { body });
export const importGifts = (body: GiftImport, idempotencyKey: string) =>
  call(routes.importGifts, { body }, { idempotencyKey });

export const loadPromises = (search: string) =>
  call(routes.listPromises, { query: queryFrom(promiseQuerySchema, search) });
export const loadPromise = (promiseId: string) =>
  call(routes.getPromise, { params: { promiseId } });
export const loadPromiseHistory = (promiseId: string, query: RecordHistoryQuery) =>
  call(routes.getPromiseHistory, { params: { promiseId }, query });
/** `key` is the promise to change, then the donor and the ask a new one starts from. */
export async function loadPromiseForm(key: string) {
  const [promiseId = '', donor = '', askId = ''] = key.split('/');
  const [offered, promise, supporter, ask] = await Promise.all([
    loadFormChoices(),
    promiseId === '' ? null : loadPromise(promiseId),
    donor === '' ? null : loadDonor(donor),
    askId === '' ? null : loadAsk(askId),
  ]);
  return { ...offered, promise, donor: supporter, ask };
}
export const savePromise = (promiseId: string | null, body: PromiseInput, options: OpenedAt) =>
  promiseId === null
    ? call(routes.createPromise, { body })
    : call(routes.updatePromise, { params: { promiseId }, body }, options);
export const stopPromise = (promiseId: string, body: StopPromise) =>
  call(routes.stopPromise, { params: { promiseId }, body });
export const resumePromise = (promiseId: string) =>
  call(routes.resumePromise, { params: { promiseId } });
export const waivePromise = (promiseId: string) =>
  call(routes.waivePromise, { params: { promiseId } });

export async function loadLegacies(search: string) {
  const [list, { words }] = await Promise.all([
    call(routes.listLegacies, { query: queryFrom(legacyQuerySchema, search) }),
    loadSettings(),
  ]);
  return { list, words };
}
export const loadLegacy = (legacyId: string) => call(routes.getLegacy, { params: { legacyId } });
export const loadLegacyHistory = (legacyId: string, query: RecordHistoryQuery) =>
  call(routes.getLegacyHistory, { params: { legacyId }, query });
export async function loadLegacyForm(legacyId: string) {
  const [offered, legacy] = await Promise.all([
    loadFormChoices(),
    legacyId === '' ? null : loadLegacy(legacyId),
  ]);
  return { ...offered, legacy };
}
export const saveLegacy = (legacyId: string | null, body: LegacyInput, options: OpenedAt) =>
  legacyId === null
    ? call(routes.createLegacy, { body })
    : call(routes.updateLegacy, { params: { legacyId }, body }, options);

export async function loadCampaigns(search: string) {
  const [list, { words }] = await Promise.all([
    call(routes.listCampaigns, { query: queryFrom(campaignQuerySchema, search) }),
    loadSettings(),
  ]);
  return { list, words };
}
export const loadCampaign = (campaignId: string) =>
  call(routes.getCampaign, { params: { campaignId } });
export const loadCampaignHistory = (campaignId: string, query: RecordHistoryQuery) =>
  call(routes.getCampaignHistory, { params: { campaignId }, query });
export async function loadCampaignForm(campaignId: string) {
  const [offered, campaign] = await Promise.all([
    loadFormChoices(),
    campaignId === '' ? null : loadCampaign(campaignId),
  ]);
  return { ...offered, campaign };
}
export const saveCampaign = (campaignId: string | null, body: CampaignInput, options: OpenedAt) =>
  campaignId === null
    ? call(routes.createCampaign, { body })
    : call(routes.updateCampaign, { params: { campaignId }, body }, options);
export const closeCampaign = (campaignId: string, note: string) =>
  call(routes.closeCampaign, { params: { campaignId }, body: { note } });
export const reopenCampaign = (campaignId: string) =>
  call(routes.reopenCampaign, { params: { campaignId } });

export async function loadAsks(search: string) {
  const [list, offered] = await Promise.all([
    call(routes.listAsks, { query: queryFrom(askQuerySchema, search) }),
    loadFormChoices(),
  ]);
  return { list, ...offered };
}
export const loadAsk = (askId: string) => call(routes.getAsk, { params: { askId } });
export async function loadAskPage(askId: string) {
  const [ask, { words }] = await Promise.all([loadAsk(askId), loadSettings()]);
  return { ask, words };
}
export const loadAskHistory = (askId: string, query: RecordHistoryQuery) =>
  call(routes.getAskHistory, { params: { askId }, query });
/** `key` is the ask to change, then the supporter a new one is of. */
export async function loadAskForm(key: string) {
  const [askId = '', party = ''] = key.split('/');
  const [offered, ask, supporter] = await Promise.all([
    loadFormChoices(),
    askId === '' ? null : loadAsk(askId),
    party === '' ? null : loadDonor(party),
  ]);
  return { ...offered, ask, party: supporter };
}
export const saveAsk = (askId: string | null, body: AskInput, options: OpenedAt) =>
  askId === null
    ? call(routes.createAsk, { body })
    : call(routes.updateAsk, { params: { askId }, body }, options);
export const moveAsk = (askId: string, stageKey: string) =>
  call(routes.moveAsk, { params: { askId }, body: { stageKey } });

/** `key` is the address's search, and a number after a # that changes to read the list again. */
export async function loadThanks(key: string) {
  const search = key.split('#')[0] ?? '';
  const [list, settings] = await Promise.all([
    call(routes.listThanks, { query: queryFrom(thanksQuerySchema, search) }),
    loadSettings(),
  ]);
  return { list, settings };
}
export const thankDonors = (body: ThankInput, idempotencyKey: string) =>
  call(routes.thankDonors, { body }, { idempotencyKey });
export const loadLetters = (search: string) =>
  call(routes.listLetters, { query: queryFrom(letterQuerySchema, search) });
export const loadLetter = (letterId: string) => call(routes.getLetter, { params: { letterId } });

export const loadGiftAid = () => call(routes.getGiftAid, {});
/** `key` is the claim's id, a question mark, the address's search, and a number after a # that changes to read it again. */
export const loadClaim = (key: string) => {
  const [claimId = '', search = ''] = (key.split('#')[0] ?? '').split('?');
  return call(routes.getClaim, {
    params: { claimId },
    query: queryFrom(claimQuerySchema, search),
  });
};
export const loadClaimHistory = (claimId: string, query: RecordHistoryQuery) =>
  call(routes.getClaimHistory, { params: { claimId }, query });
export const startClaim = (toOn: string) => call(routes.startClaim, { body: { toOn } });
export const deleteClaim = (claimId: string) => call(routes.deleteClaim, { params: { claimId } });
export const removeClaimLine = (claimId: string, claimLineId: string) =>
  call(routes.removeClaimLine, { params: { claimId, claimLineId } });
export const loadSchedule = (claimId: string, layout: ScheduleLayout) =>
  call(routes.downloadClaimSchedule, { params: { claimId }, query: { layout } });
export const sendClaim = (claimId: string, body: SentClaim) =>
  call(routes.sendClaim, { params: { claimId }, body });
export const settleClaim = (claimId: string, body: SettledClaim) =>
  call(routes.settleClaim, { params: { claimId }, body });
export const stepClaimBack = (claimId: string) =>
  call(routes.stepClaimBack, { params: { claimId } });

/** The donor's gifts that a declaration could cover, or none before there is a donor. */
export const loadUndeclared = async (donor: string) =>
  donor === '' ? [] : (await call(routes.listGifts, { query: { donor, aid: 'undeclared' } })).gifts;
export async function loadDeclarationForm(donor: string) {
  const [settings, supporter] = await Promise.all([
    loadSettings(),
    donor === '' ? null : loadDonor(donor),
  ]);
  return { settings, donor: supporter };
}
export const saveDeclaration = (body: DeclarationInput) => call(routes.recordDeclaration, { body });
export const changeDeclaration = (declarationId: string, body: DeclarationChange) =>
  call(routes.updateDeclaration, { params: { declarationId }, body });
export const endDeclaration = (declarationId: string, endedOn: string) =>
  call(routes.endDeclaration, { params: { declarationId }, body: { endedOn } });
