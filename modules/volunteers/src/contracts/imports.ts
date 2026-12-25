// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people who volunteer already, brought in from a file. The browser
// reads the file and says which column is which. The service looks for each
// one on the shared record and says who volunteers already, and adds nobody
// until a person has looked. Someone in two roles has a row for each.

import { idSchema } from '@pixel-scientists/domain';
import { columnsNamed, foundBy } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { says, volunteersMessages } from './messages.ts';
import { countSchema, line, namedSchema, optionalLine } from './schemas.ts';
import { stageKinds } from './settings.ts';

export const MAX_IMPORT_VOLUNTEERS = 500;

export const volunteerImportFields = [
  'name',
  'firstName',
  'lastName',
  'email',
  'role',
  'sinceOn',
] as const;

export type VolunteerImportField = (typeof volunteerImportFields)[number];

export const volunteerImportLabels: Readonly<Record<VolunteerImportField, string>> = {
  name: 'Name',
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email address',
  role: 'Role',
  sinceOn: 'Volunteering since',
};

/** Words a heading is known by, for a first guess at which column is which. */
const headings: Readonly<Record<VolunteerImportField, readonly string[]>> = {
  name: ['name', 'full name', 'volunteer', 'volunteer name'],
  firstName: ['first name', 'firstname', 'given name', 'forename'],
  lastName: ['last name', 'lastname', 'surname', 'family name'],
  email: ['email', 'email address', 'e-mail', 'volunteer email'],
  role: ['role', 'volunteer role', 'volunteering role', 'position', 'job', 'team'],
  sinceOn: [
    'volunteering since',
    'volunteer since',
    'since',
    'started',
    'started on',
    'start date',
    'date started',
    'joined',
    'date joined',
  ],
};

export const guessVolunteerColumns = (
  row: readonly string[],
): Partial<Record<VolunteerImportField, number>> => columnsNamed(row, headings);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const rowsOf = <T extends z.ZodType>(row: T) =>
  z
    .array(row)
    .min(1, says(volunteersMessages.importRows))
    .max(MAX_IMPORT_VOLUNTEERS, says(volunteersMessages.importRows));

export const volunteerImportCheckSchema = z.strictObject({
  rows: rowsOf(z.strictObject({ name: optionalLine(200), email: optionalLine(254) })),
});

export type VolunteerImportCheck = z.infer<typeof volunteerImportCheckSchema>;

/** What was found for each row, in the order they were sent. */
export const volunteerImportCheckedSchema = z.object({
  /** Whether the caller may add the people the shared record does not have. */
  mayAddPeople: z.boolean(),
  rows: z.array(
    z.object({
      person: namedSchema.nullable(),
      by: z.enum(foundBy),
      /** They volunteered once, and have left. */
      left: z.boolean(),
      /** The roles they are in or have asked for, and what the stage they are at means. */
      roles: z.array(z.object({ id: idSchema, kind: z.enum(stageKinds) })),
    }),
  ),
});

export type VolunteerImportChecked = z.infer<typeof volunteerImportCheckedSchema>;

export const newVolunteerPersonSchema = z.strictObject({
  firstName: line(100, volunteersMessages.personName),
  lastName: line(100, volunteersMessages.personName),
  /** Empty for somebody who has none. */
  email: optionalLine(254).refine(
    (value) => value === '' || EMAIL.test(value),
    says(volunteersMessages.personEmail),
  ),
});

export type NewVolunteerPerson = z.infer<typeof newVolunteerPersonSchema>;

export const volunteerImportSchema = z.strictObject({
  /** Where everyone in the file stands now. */
  stageId: idSchema,
  rows: rowsOf(
    z
      .strictObject({
        /** Someone on the shared record, or a person to add to it. */
        personId: idSchema.nullable(),
        newPerson: newVolunteerPersonSchema.nullable(),
        roleId: idSchema,
        sinceOn: z.iso.date(says(volunteersMessages.givenOn)),
      })
      .refine((row) => (row.personId === null) !== (row.newPerson === null), {
        ...says(volunteersMessages.person),
        path: ['personId'],
      }),
  ),
});

export type VolunteerImport = z.infer<typeof volunteerImportSchema>;

export const volunteersImportedSchema = z.object({
  /** How many people were added to a role, each counted once. */
  people: countSchema,
  /** Rows for someone already in the role, or who has left. */
  skipped: countSchema,
});

export type VolunteersImported = z.infer<typeof volunteersImportedSchema>;

/** How many people these rows are for: someone in two roles has two rows. */
export const peopleIn = (rows: VolunteerImport['rows']): number =>
  new Set(
    rows.map(({ personId, newPerson }, index) =>
      newPerson === null
        ? personId
        : newPerson.email === ''
          ? index
          : newPerson.email.trim().toLowerCase(),
    ),
  ).size;
