// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bringing data in from another system: what every import's screens share.

export {
  DateOrderField,
  IMPORT_SOURCE_ID,
  IMPORT_SOURCE_NAME_ID,
  ImportSetupProblem,
  ImportSourceField,
  MATCHING_NAME_ID,
  MatchingField,
  SaveMatchingField,
  ValueMeanings,
} from './ImportFields.tsx';
export {
  fittingMatching,
  noSource,
  useSaveMatching,
  sourceIdOf,
  useImportSetup,
  type ImportSetupState,
  type SourceChoice,
} from './setup.ts';
