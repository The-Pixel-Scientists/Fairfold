// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The members an organisation has already, brought in from a file. The
// browser reads the file and says which column is which. The service looks
// for each one on the shared record and says who is a member already, and
// adds nobody until a person has looked.

import { idSchema } from '@pixel-scientists/domain';
import { columnsNamed } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  memberNumberSchema,
  memberStatuses,
  partyKinds,
  termShape,
  termsInOrder,
} from './members.ts';
import { membershipMessages, says } from './messages.ts';
import { choice, line, namedSchema, optionalLine } from './schemas.ts';

export const MAX_IMPORT_MEMBERS = 500;

export const memberImportFields = [
  'name',
  'firstName',
  'lastName',
  'email',
  'grade',
  'number',
  'joinedOn',
  'startsOn',
  'endsOn',
] as const;

export type MemberImportField = (typeof memberImportFields)[number];

export const memberImportLabels: Readonly<Record<MemberImportField, string>> = {
  name: 'Name',
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email address',
  grade: 'Grade',
  number: 'Member number',
  joinedOn: 'Day they first joined',
  startsOn: 'Day their term started',
  endsOn: 'Last day of their term',
};

/** Words a heading is known by, for a first guess at which column is which. */
const headings: Readonly<Record<MemberImportField, readonly string[]>> = {
  name: ['name', 'full name', 'member', 'member name', 'organisation', 'organisation name'],
  firstName: ['first name', 'firstname', 'given name', 'forename'],
  lastName: ['last name', 'lastname', 'surname', 'family name'],
  email: ['email', 'email address', 'e-mail', 'member email'],
  grade: ['grade', 'membership grade', 'membership type', 'type', 'category', 'level', 'tier'],
  number: ['number', 'member number', 'membership number', 'member no', 'member id', 'no'],
  joinedOn: ['joined', 'date joined', 'join date', 'member since', 'joined on', 'start date'],
  startsOn: ['term started', 'term start', 'last renewed', 'renewed', 'renewed on'],
  endsOn: [
    'expires',
    'expiry',
    'expiry date',
    'expires on',
    'end date',
    'valid until',
    'paid until',
    'paid to',
    'term ends',
  ],
};

export const guessMemberColumns = (
  row: readonly string[],
): Partial<Record<MemberImportField, number>> => columnsNamed(row, headings);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const rowsOf = <T extends z.ZodType>(row: T) =>
  z
    .array(row)
    .min(1, says(membershipMessages.importRows))
    .max(MAX_IMPORT_MEMBERS, says(membershipMessages.importRows));

const kind = choice(partyKinds, membershipMessages.party);

export const memberImportCheckSchema = z.strictObject({
  kind,
  rows: rowsOf(
    z.strictObject({
      name: optionalLine(200),
      email: optionalLine(254),
      number: memberNumberSchema.nullable(),
    }),
  ),
});

export type MemberImportCheck = z.infer<typeof memberImportCheckSchema>;

/** What was found for each row, in the order they were sent. */
export const memberImportCheckedSchema = z.object({
  rows: z.array(
    z.object({
      party: namedSchema.nullable(),
      /** How they were found. A name alone is a guess for a person to check, and
       * `several` have the name, so nobody was chosen. */
      by: z.enum(['email', 'name', 'several', 'none']),
      /** Where they stand, for someone membership has a record of already. */
      held: z.enum(memberStatuses).nullable(),
      /** Another member has the number in the file. */
      numberTaken: z.boolean(),
    }),
  ),
});

export type MemberImportChecked = z.infer<typeof memberImportCheckedSchema>;

export const newMemberPersonSchema = z.strictObject({
  firstName: line(100, membershipMessages.personName),
  lastName: line(100, membershipMessages.personName),
  /** Empty for somebody who has none. */
  email: optionalLine(254).refine(
    (value) => value === '' || EMAIL.test(value),
    says(membershipMessages.personEmail),
  ),
});

export type NewMemberPerson = z.infer<typeof newMemberPersonSchema>;

export const memberImportSchema = z.strictObject({
  kind,
  rows: rowsOf(
    termsInOrder(
      z.strictObject({
        /** Someone on the shared record, or a person to add to it. */
        partyId: idSchema.nullable(),
        newPerson: newMemberPersonSchema.nullable(),
        gradeId: idSchema,
        ...termShape,
      }),
    ).refine((row) => (row.partyId === null) !== (row.newPerson === null), {
      ...says(membershipMessages.party),
      path: ['partyId'],
    }),
  ),
});

export type MemberImport = z.infer<typeof memberImportSchema>;
