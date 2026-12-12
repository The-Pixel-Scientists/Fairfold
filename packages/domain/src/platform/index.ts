// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Platform contracts: the `/platform` subpath of the domain package.

import '../jitless/index.ts';

export {
  appSchema,
  apps,
  clientGrantable,
  clientPermissions,
  decides,
  decidingPermissions,
  permissionSchema,
  permissions,
  reachScopeRules,
  restrictableRecords,
  restrictionReasons,
  scopeRules,
  type App,
  type Permission,
  type RestrictableRecord,
  type RestrictionReason,
  type ScopeRule,
} from './access.ts';
export {
  auditActionPattern,
  auditEntityType,
  defineAuditActions,
  isAuditAction,
  platformAuditActions,
  type AuditAction,
  type PlatformAuditAction,
} from './audit.ts';
export { productName, suiteName } from './brand.ts';
export {
  checkLogo,
  LOGO_MAX_BYTES,
  LOGO_MAX_HEIGHT,
  LOGO_MAX_WIDTH,
  type LogoCheck,
} from './logo.ts';
export {
  catalogueParams,
  fieldForIssue,
  messageForIssue,
  messages,
  type FieldProblem,
  type IssueLike,
} from './messages.ts';
export {
  moduleIds,
  moduleOn,
  moduleSchema,
  modules,
  switchableModuleIds,
  type ModuleId,
  type SwitchableModuleId,
} from './modules.ts';
export { currencies, formatMoney, moneySchema, type Currency, type Money } from './money.ts';
export {
  changeableRoles,
  CUSTOM_ROLE_PREFIX,
  customRoleKeySchema,
  fixedRoles,
  funderRolesFrom,
  grantablePermissions,
  isCustomRole,
  isRoleOf,
  permissionsFor,
  roleSchema,
  roles,
  shippedRoles,
  type FunderRoles,
  type Role,
} from './roles.ts';
export { reservedSlugs, slugPattern, slugSchema } from './tenant.ts';
export {
  capitalised,
  MAX_DEFAULT_STAGES,
  MAX_WORD_LENGTH,
  readDefaultStages,
  readWording,
  wordFor,
  wordingCatalogue,
  wordingEntries,
  wordingEntrySchema,
  wordingGroups,
  wordingKeySchema,
  wordingKeys,
  wordingLabel,
  wordingOf,
  wordingSettingsResponseSchema,
  wordingSettingsSchema,
  wordSchema,
  type Wording,
  type WordingEntry,
  type WordingGroup,
  type WordingKey,
  type WordingSettings,
} from './wording.ts';
export {
  brandColourSchema,
  checkTheme,
  contrastRatio,
  defaultTheme,
  deriveDarkShades,
  deriveShades,
  logoTypes,
  MIN_CONTRAST,
  presetLabels,
  presets,
  themeSchema,
  type LogoType,
  type Preset,
  type Theme,
  type ThemeCheck,
  type ThemeShades,
} from './theme.ts';
export {
  checkTokens,
  contrastPairs,
  defaultTokens,
  fonts,
  MIN_INTERFACE_CONTRAST,
  tokenDefinitions,
  tokenMessages,
  tokenPaths,
  tokenSetSchema,
  tokenValue,
  type ColourKey,
  type ContrastPair,
  type FontId,
  type TokenBlock,
  type TokenDefinition,
  type TokenSet,
} from './theme-tokens.ts';
