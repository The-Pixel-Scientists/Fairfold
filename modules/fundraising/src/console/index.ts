// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's staff screens: supporters and what they gave, what they
// promised, campaigns, asks, legacies, thank-yous and Gift Aid. The console
// opens `/fundraising` with the default export, a page that loads when
// someone first opens the section; `fundraisingConsoleRoutes` adds the
// pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  ASKS_PATH,
  BANK_PATH,
  CAMPAIGNS_PATH,
  GIFT_AID_PATH,
  GIFTS_PATH,
  IMPORT_PATH,
  LEGACIES_PATH,
  LETTERS_PATH,
  NEW_DECLARATION_PATH,
  NEW_SERVICE_PATH,
  PAY_IN_PATH,
  PAYMENT_FILE_PATH,
  PAYMENTS_PATH,
  PROMISES_PATH,
  SERVICES_PATH,
  SETTINGS_PATH,
  SMALL_DONATIONS_PATH,
  SUPPORTERS_PATH,
  THANKS_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so typing mistakes never reach the API. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

type Load = NonNullable<RouteDefinition['load']>;

/** A record's list, its form, its page, and the form again to change it. */
const recordRoutes = (
  path: string,
  param: string,
  titles: { list: string; add: string; one: string; change: string },
  load: { list: Load; form: Load; one: Load },
): RouteDefinition[] => [
  { path, title: titles.list, load: load.list },
  { path: `${path}/new`, title: titles.add, load: load.form },
  { path: `${path}/:${param}`, title: titles.one, params: ids, load: load.one },
  { path: `${path}/:${param}/change`, title: titles.change, params: ids, load: load.form },
];

export const fundraisingConsoleRoutes: readonly RouteDefinition[] = [
  { path: SUPPORTERS_PATH, title: 'Supporters', load: () => import('./SupportersPage.tsx') },
  {
    path: `${SUPPORTERS_PATH}/:supporterId`,
    title: 'Supporter',
    params: ids,
    load: () => import('./SupporterPage.tsx'),
  },
  { path: IMPORT_PATH, title: 'Import gifts', load: () => import('./ImportPage.tsx') },
  ...recordRoutes(
    GIFTS_PATH,
    'giftId',
    { list: 'Gifts', add: 'Record a gift', one: 'Gift', change: 'Change a gift' },
    {
      list: () => import('./GiftsPage.tsx'),
      form: () => import('./GiftFormPage.tsx'),
      one: () => import('./GiftPage.tsx'),
    },
  ),
  { path: PAYMENTS_PATH, title: 'Payments', load: () => import('./PaymentsPage.tsx') },
  {
    path: PAYMENT_FILE_PATH,
    title: 'Take in a giving site’s file',
    load: () => import('./PaymentFilePage.tsx'),
  },
  { path: BANK_PATH, title: 'Money in the bank', load: () => import('./BankPage.tsx') },
  { path: PAY_IN_PATH, title: 'Pay gifts in together', load: () => import('./PayInPage.tsx') },
  {
    path: `${BANK_PATH}/:depositId`,
    title: 'Money that reached the bank',
    params: ids,
    load: () => import('./DepositPage.tsx'),
  },
  { path: SERVICES_PATH, title: 'Payment services', load: () => import('./ServicesPage.tsx') },
  {
    path: NEW_SERVICE_PATH,
    title: 'Connect a payment service',
    load: () => import('./ServiceFormPage.tsx'),
  },
  {
    path: `${SERVICES_PATH}/:paymentSourceId`,
    title: 'Payment service',
    params: ids,
    load: () => import('./ServicePage.tsx'),
  },
  {
    path: `${SERVICES_PATH}/:paymentSourceId/change`,
    title: 'Change a payment service',
    params: ids,
    load: () => import('./ServiceFormPage.tsx'),
  },
  ...recordRoutes(
    PROMISES_PATH,
    'promiseId',
    {
      list: 'Regular gifts and pledges',
      add: 'Record a promise',
      one: 'Regular gift or pledge',
      change: 'Change a promise',
    },
    {
      list: () => import('./PromisesPage.tsx'),
      form: () => import('./PromiseFormPage.tsx'),
      one: () => import('./PromisePage.tsx'),
    },
  ),
  ...recordRoutes(
    CAMPAIGNS_PATH,
    'campaignId',
    { list: 'Campaigns', add: 'Add a campaign', one: 'Campaign', change: 'Change a campaign' },
    {
      list: () => import('./CampaignsPage.tsx'),
      form: () => import('./CampaignFormPage.tsx'),
      one: () => import('./CampaignPage.tsx'),
    },
  ),
  ...recordRoutes(
    ASKS_PATH,
    'askId',
    { list: 'Pipeline', add: 'Add an ask', one: 'Ask', change: 'Change an ask' },
    {
      list: () => import('./AsksPage.tsx'),
      form: () => import('./AskFormPage.tsx'),
      one: () => import('./AskPage.tsx'),
    },
  ),
  ...recordRoutes(
    LEGACIES_PATH,
    'legacyId',
    { list: 'Legacies', add: 'Record a legacy', one: 'Legacy', change: 'Change a legacy' },
    {
      list: () => import('./LegaciesPage.tsx'),
      form: () => import('./LegacyFormPage.tsx'),
      one: () => import('./LegacyPage.tsx'),
    },
  ),
  { path: THANKS_PATH, title: 'Thank-yous', load: () => import('./ThanksPage.tsx') },
  { path: LETTERS_PATH, title: 'Thank-yous sent', load: () => import('./LettersPage.tsx') },
  {
    path: `${LETTERS_PATH}/:letterId`,
    title: 'Thank-you',
    params: ids,
    load: () => import('./LetterPage.tsx'),
  },
  { path: GIFT_AID_PATH, title: 'Gift Aid', load: () => import('./GiftAidPage.tsx') },
  {
    path: SMALL_DONATIONS_PATH,
    title: 'Small cash donations',
    load: () => import('./SmallDonationsPage.tsx'),
  },
  {
    path: NEW_DECLARATION_PATH,
    title: 'Record a declaration',
    load: () => import('./DeclarationFormPage.tsx'),
  },
  {
    path: `${GIFT_AID_PATH}/claims/:claimId`,
    title: 'Gift Aid claim',
    params: ids,
    load: () => import('./ClaimPage.tsx'),
  },
  { path: SETTINGS_PATH, title: 'Fundraising settings', load: () => import('./SettingsPage.tsx') },
];

export { OrganisationGivingPanel, PersonGivingPanel } from './GivingPanel.tsx';
export { default } from './Landing.tsx';
