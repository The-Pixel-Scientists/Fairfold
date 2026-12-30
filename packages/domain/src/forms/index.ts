// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The form engine: the `/forms` subpath of the domain package.

import '../jitless/index.ts';

export {
  addressSchema,
  answersSchema,
  answerValueSchema,
  cellValueSchema,
  tableRowsSchema,
  ukAddressSchema,
  type Address,
  type UkAddress,
} from './answers.ts';
export { carriedAnswers, type Answered } from './carry.ts';
export { cleanAnswers, isBlankText, isNoAnswer } from './clean.ts';
export {
  monitoringAnswerLabel,
  monitoringQuestions,
  monitoringTemplate,
  preferNotToSay,
} from './monitoring.ts';
export { canSee, projectionAudiences, type ProjectionAudience } from './audience.ts';
export {
  answerClassifications,
  answersUpTo,
  classificationOf,
  loweredClassifications,
} from './classification.ts';
export {
  audiencesSchema,
  CELL_MAX_CHARACTERS,
  classifications,
  columnIdSchema,
  conditionSchema,
  fieldAudiences,
  fieldIdSchema,
  fieldSchema,
  fieldsOf,
  LONG_TEXT_MAX_CHARACTERS,
  optionValueSchema,
  questionsOf,
  savedRecords,
  savesToSchema,
  sectionIdSchema,
  sectionSchema,
  SHORT_TEXT_MAX_CHARACTERS,
  TABLE_MAX_ROWS,
  tableColumnSchema,
  type Classification,
  type Condition,
  type FileField,
  type FormField,
  type Measures,
  type Question,
  type SavedRecord,
  type SavesTo,
  type TableColumn,
  type TableField,
} from './definition.ts';
export { checkEligibility, type EligibilityResult } from './eligibility.ts';
export { checkFile } from './file.ts';
export { formMessages, MAX_FIELDS } from './messages.ts';
export {
  asksForFigures,
  measuredAnswers,
  measuresOf,
  questionFromIndicator,
  type AskableIndicator,
  type MeasuredAnswer,
  type MeasureUnit,
} from './measures.ts';
export { answerWords, answerWordsSchema, type AnswerWords, type PlainWords } from './in-words.ts';
export { projectAnswers } from './project.ts';
export {
  changedFieldTypes,
  definitionProblems,
  formDefinitionSchema,
  parseDefinition,
  type FormDefinition,
} from './rules.ts';
export { askableFields, questionFromField, savedValues, savesToOf } from './saves.ts';
export { canCompare, tableTotals, type TableTotal } from './table.ts';
export { validateAnswers, type ValidationMode } from './validate.ts';
export { visibleFields, type Answers } from './visibility.ts';
export { countCharacters, countWords } from './words.ts';
