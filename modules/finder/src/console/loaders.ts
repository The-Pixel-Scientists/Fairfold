// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to. A list's choices travel as the text
// they make, which changes only when a choice does.

import { call, ProblemError, upload } from '@pixel-scientists/domain/api';

import {
  answersQuerySchema,
  bidsQuerySchema,
  fundersQuerySchema,
  fundsQuerySchema,
  getAnswer,
  getBid,
  getBoard,
  getFigures,
  getFund,
  getFunder,
  getOrganisationBids,
  getOverview,
  getSettings,
  listAnswers,
  listBidOwners,
  listBids,
  listChoices,
  listFitQuestions,
  listFunderNames,
  listFunders,
  listFunds,
  listStages,
  listSuggestions,
  uploadBidFile,
} from '../contracts/index.ts';
import type {
  AnswersQuery,
  BidsQuery,
  FiguresQuery,
  FundersQuery,
  FundsQuery,
  OrganisationBids,
} from '../contracts/index.ts';

/** Choices as they stand in an address, or none where somebody has edited it into nonsense. */
const reading =
  <T>(schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }) =>
  (search: string): T | Record<string, never> => {
    const read = schema.safeParse(Object.fromEntries(new URLSearchParams(search)));
    return read.success ? read.data : {};
  };
export const bidChoices = (search: string): BidsQuery => reading(bidsQuerySchema)(search);
export const funderChoices = (search: string): FundersQuery => reading(fundersQuerySchema)(search);
export const fundChoices = (search: string): FundsQuery => reading(fundsQuerySchema)(search);
export const answerChoices = (search: string): AnswersQuery => reading(answersQuerySchema)(search);

const page = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

export const loadBids = (search: string, cursor?: string) =>
  call(listBids, { query: { ...bidChoices(search), ...page(cursor) } });
export const loadFunders = (search: string, cursor?: string) =>
  call(listFunders, { query: { ...funderChoices(search), ...page(cursor) } });
export const loadFunds = (search: string, cursor?: string) =>
  call(listFunds, { query: { ...fundChoices(search), ...page(cursor) } });
export const loadAnswers = (search: string, cursor?: string) =>
  call(listAnswers, { query: { ...answerChoices(search), ...page(cursor) } });

export const loadOverview = () => call(getOverview, {});
export const loadSettings = () => call(getSettings, {});
export const loadStages = () => call(listStages, {});
export const loadFitQuestions = () => call(listFitQuestions, {});
export const loadChoices = () => call(listChoices, {});
export const loadOwners = () => call(listBidOwners, {});
export const loadSuggestions = () => call(listSuggestions, {});
export const loadFunderNames = () => call(listFunderNames, {});

export const loadBid = (bidId: string) => call(getBid, { params: { bidId } });
export const loadFunder = (funderId: string) => call(getFunder, { params: { funderId } });
/** The bids to an organisation, or null for one that is no funder of ours. */
export async function findOrganisationBids(
  organisationId: string,
): Promise<OrganisationBids | null> {
  try {
    return await call(getOrganisationBids, { params: { organisationId } });
  } catch (error) {
    if (error instanceof ProblemError && error.status === 404) return null;
    throw error;
  }
}
export const loadFund = (fundId: string) => call(getFund, { params: { fundId } });
export const loadAnswer = (answerId: string) => call(getAnswer, { params: { answerId } });

export const loadBoard = (owner: string) =>
  call(getBoard, { query: owner === '' ? {} : { owner } });

export const loadFigures = (key: string) =>
  call(getFigures, { query: JSON.parse(key) as FiguresQuery });

/** What a form for a bid chooses from: funders with their funds, and who can look after one. */
export async function loadBidForm() {
  const [{ funders }, { owners }, { currency }] = await Promise.all([
    loadFunderNames(),
    loadOwners(),
    loadSettings(),
  ]);
  return { funders, owners, currency };
}
export type BidFormChoices = Awaited<ReturnType<typeof loadBidForm>>;

export async function loadBidToEdit(bidId: string) {
  const [bid, choices] = await Promise.all([loadBid(bidId), loadBidForm()]);
  return { bid, choices };
}

/** What moving a bid or saying how it went chooses from. */
export async function loadMoves() {
  const [{ stages }, { choices }] = await Promise.all([loadStages(), loadChoices()]);
  return {
    stages: stages.filter(({ archived }) => !archived),
    reasons: choices.filter(({ list, archived }) => list === 'result_reason' && !archived),
  };
}

export const loadBudgetHeadings = async () =>
  (await loadChoices()).choices.filter(
    ({ list, archived }) => list === 'budget_heading' && !archived,
  );
export const loadTopics = async () =>
  (await loadChoices()).choices.filter(
    ({ list, archived }) => list === 'answer_topic' && !archived,
  );

export const sendBidFile = (file: File) => upload(uploadBidFile, {}, file);
