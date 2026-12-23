// SPDX-License-Identifier: AGPL-3.0-or-later

export const FUNDRAISING_PATH = '/fundraising';
export const SUPPORTERS_PATH = '/fundraising/supporters';
export const GIFTS_PATH = '/fundraising/gifts';
export const NEW_GIFT_PATH = '/fundraising/gifts/new';
export const IMPORT_PATH = '/fundraising/gifts/import';
export const PROMISES_PATH = '/fundraising/promises';
export const NEW_PROMISE_PATH = '/fundraising/promises/new';
export const LEGACIES_PATH = '/fundraising/legacies';
export const NEW_LEGACY_PATH = '/fundraising/legacies/new';
export const CAMPAIGNS_PATH = '/fundraising/campaigns';
export const NEW_CAMPAIGN_PATH = '/fundraising/campaigns/new';
export const ASKS_PATH = '/fundraising/asks';
export const NEW_ASK_PATH = '/fundraising/asks/new';
export const GIFT_AID_PATH = '/fundraising/gift-aid';
export const NEW_DECLARATION_PATH = '/fundraising/gift-aid/declarations/new';
export const THANKS_PATH = '/fundraising/thanks';
export const LETTERS_PATH = '/fundraising/letters';
export const SETTINGS_PATH = '/fundraising/settings';

export const supporterPath = (supporterId: string) => `${SUPPORTERS_PATH}/${supporterId}`;
export const giftPath = (giftId: string) => `${GIFTS_PATH}/${giftId}`;
export const changeGiftPath = (giftId: string) => `${giftPath(giftId)}/change`;
export const promisePath = (promiseId: string) => `${PROMISES_PATH}/${promiseId}`;
export const changePromisePath = (promiseId: string) => `${promisePath(promiseId)}/change`;
export const legacyPath = (legacyId: string) => `${LEGACIES_PATH}/${legacyId}`;
export const changeLegacyPath = (legacyId: string) => `${legacyPath(legacyId)}/change`;
export const campaignPath = (campaignId: string) => `${CAMPAIGNS_PATH}/${campaignId}`;
export const changeCampaignPath = (campaignId: string) => `${campaignPath(campaignId)}/change`;
export const askPath = (askId: string) => `${ASKS_PATH}/${askId}`;
export const changeAskPath = (askId: string) => `${askPath(askId)}/change`;
export const claimPath = (claimId: string) => `${GIFT_AID_PATH}/claims/${claimId}`;
export const letterPath = (letterId: string) => `${LETTERS_PATH}/${letterId}`;

/** A page opened with something already chosen. Only ids and the names of filters go in an address. */
export const withQuery = (path: string, values: Readonly<Record<string, string>>): string =>
  `${path}?${new URLSearchParams(values).toString()}`;
