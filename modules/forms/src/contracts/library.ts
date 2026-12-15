// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own fields (platform/fields.ts), as the form builder offers
// them to ask as questions. A form answered by a signed-in person saves the
// answers to fields on people to that person (forms/saves.ts). Field
// definitions are set-up, never personal data.

import { defineRoute } from '@pixel-scientists/domain/api';
import {
  customFieldClassifications,
  customFieldRecords,
  customFieldTypes,
  type CustomFieldClassification,
  type CustomFieldRecord,
  type CustomFieldType,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { classified } from './schemas.ts';

const keys = <T extends string>(record: Record<T, string>) => Object.keys(record) as [T, ...T[]];

const libraryChoiceSchema = classified(z.strictObject({ key: z.string(), label: z.string() }), {
  key: 'internal',
  label: 'internal',
});

export const libraryFieldSchema = classified(
  z.strictObject({
    key: z.string(),
    label: z.string(),
    help: z.string(),
    type: z.enum(keys<CustomFieldType>(customFieldTypes)),
    records: z.array(z.enum(keys<CustomFieldRecord>(customFieldRecords))),
    classification: z.enum(keys<CustomFieldClassification>(customFieldClassifications)),
    options: z.array(libraryChoiceSchema),
  }),
  {
    key: 'internal',
    label: 'internal',
    help: 'internal',
    type: 'internal',
    records: 'internal',
    classification: 'internal',
    options: 'internal',
  },
);

export const fieldLibrarySchema = classified(
  z.strictObject({ fields: z.array(libraryFieldSchema) }),
  { fields: 'internal' },
);

export type FieldLibrary = z.infer<typeof fieldLibrarySchema>;

export const getFieldLibrary = defineRoute({
  audience: 'console',
  module: 'forms',
  scope: 'tenant',
  permission: 'forms.forms.manage',
  method: 'GET',
  path: '/console/form-field-library',
  summary: "List the funder's own fields that a form can ask as questions",
  responses: { 200: fieldLibrarySchema },
});

export const libraryRoutes = { getFieldLibrary } as const;
