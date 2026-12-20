// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Settings, theme, module and public tenant contracts: the
// `/platform/settings` subpath of the domain package.

import '../../jitless/index.ts';

export {
  configDiffSchemas,
  configEntityTypes,
  type ConfigDiff,
  type ConfigEntityType,
} from './config.ts';
export {
  addEmbedOrigin,
  embedOriginInputSchema,
  embedOriginListSchema,
  embedOriginPattern,
  embedOriginRoutes,
  embedOriginRowSchema,
  embedOriginSchema,
  getPublicEmbedOrigins,
  listEmbedOrigins,
  MAX_EMBED_ORIGIN_LENGTH,
  MAX_EMBED_ORIGINS,
  publicEmbedOriginRoutes,
  publicEmbedOriginsSchema,
  removeEmbedOrigin,
  type EmbedOriginInput,
  type EmbedOriginList,
  type EmbedOriginRow,
  type PublicEmbedOrigins,
} from './embed-origins.ts';
export {
  getConsentPurposes,
  getCustomFields,
  getLogo,
  getNavigation,
  getPublicTenant,
  getSettings,
  getTheme,
  getThemeCss,
  getWording,
  listModules,
  publicTenantRoutes,
  removeLogo,
  removeThemeTokens,
  settingsRoutes,
  switchModule,
  updateConsentPurposes,
  updateCustomFields,
  updateNavigation,
  updateSettings,
  updateTheme,
  updateThemeTokens,
  updateWording,
  uploadLogo,
} from './routes.ts';
export {
  logoUploadSchema,
  moduleListSchema,
  moduleStateSchema,
  publicTenantSchema,
  settingsResponseSchema,
  settingsSchema,
  tenantNameSchema,
  themeChangeSchema,
  themeSettingsSchema,
  themeTokensChangeSchema,
  themeTokensSchema,
  timeZones,
  timeZoneSchema,
  type PublicTenant,
  type Settings,
  type ThemeSettings,
  type ThemeTokens,
} from './schemas.ts';
export {
  COMFORTABLE_SELECTOR,
  DARK_SCHEME_SELECTOR,
  presetTokens,
  themeCss,
  themeProperties,
  tokensFromPreset,
  type PresetLook,
  type ThemeLook,
} from './theme-css.ts';
export {
  parseTokenStylesheet,
  stylesheetMessages,
  TOKEN_STYLESHEET_MAX_BYTES,
  tokenStylesheet,
  type StylesheetProblem,
  type StylesheetResult,
} from './token-stylesheet.ts';
