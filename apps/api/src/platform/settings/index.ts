// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The settings, theme and module routes (S03-04), matched with their
// contracts. The logo routes are in logo.ts.

import {
  getConsentPurposes,
  getCustomFields,
  getNavigation,
  getSettings,
  getTheme,
  getWording,
  listModules,
  removeLogo,
  removeThemeTokens,
  switchModule,
  updateConsentPurposes,
  updateCustomFields,
  updateNavigation,
  updateSettings,
  updateTheme,
  updateThemeTokens,
  updateWording,
  uploadLogo,
} from '@pixel-scientists/domain/platform/settings';

import { route, type Route } from '../../routes/register.ts';
import { tenantChange } from '../../routes/stale.ts';
import { embedOriginRoutes } from './embed-origins/index.ts';
import { LOGO_BODY_LIMIT_BYTES, removeLogoHandler, uploadLogoHandler } from './logo.ts';
import { listModulesHandler, switchModuleHandler } from './modules.ts';
import { getSettingsHandler, updateSettingsHandler } from './tenant.ts';
import { getConsentPurposesHandler, updateConsentPurposesHandler } from './consent-purposes.ts';
import { getCustomFieldsHandler, updateCustomFieldsHandler } from './fields.ts';
import { getNavigationHandler, updateNavigationHandler } from './navigation.ts';
import { portalCssRoutes } from './portal-css/index.ts';
import { getThemeHandler, updateThemeHandler } from './theme.ts';
import { removeThemeTokensHandler, updateThemeTokensHandler } from './tokens.ts';
import { getWordingHandler, updateWordingHandler } from './wording.ts';

export const settingsRoutes = (options: {
  servesEmbeds: boolean;
  /** Whether funders may use their own CSS on the portal (ADR 0046). */
  portalCss: boolean;
  /** The portal's address. */
  portalOrigin: string;
}): readonly Route[] => [
  route(getSettings, getSettingsHandler),
  route(updateSettings, updateSettingsHandler, tenantChange),
  route(getWording, getWordingHandler),
  route(updateWording, updateWordingHandler, tenantChange),
  route(getNavigation, getNavigationHandler),
  route(updateNavigation, updateNavigationHandler),
  route(getCustomFields, getCustomFieldsHandler),
  route(updateCustomFields, updateCustomFieldsHandler),
  route(getConsentPurposes, getConsentPurposesHandler),
  route(updateConsentPurposes, updateConsentPurposesHandler, tenantChange),
  route(getTheme, getThemeHandler),
  route(updateTheme, updateThemeHandler),
  route(updateThemeTokens, updateThemeTokensHandler),
  route(removeThemeTokens, removeThemeTokensHandler),
  route(uploadLogo, uploadLogoHandler, { bodyLimit: LOGO_BODY_LIMIT_BYTES }),
  route(removeLogo, removeLogoHandler),
  route(listModules, listModulesHandler),
  route(switchModule, switchModuleHandler),
  ...portalCssRoutes({ allowed: options.portalCss, portalOrigin: options.portalOrigin }),
  ...embedOriginRoutes(options),
];
