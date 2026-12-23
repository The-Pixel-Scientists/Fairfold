// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a share says: the chosen sections of the profile as it stands, in
// the one shape both sides keep. The page an approver reads and the copy a
// funder is given are both built here, so what was seen is what goes.

import {
  documentCodes,
  profileSections,
  sharedContentSchema,
  SHARED_YEARS,
  type AskedDocument,
  type DocumentSummary,
  type ProfileSection,
  type SharedContent,
  type SharedPerson,
} from '../contracts/index.ts';
import type { PassportDependencies, Tx } from './context.ts';
import { readAccounts, readDetails, readExtraDetails, readPeople, readYears } from './profile.ts';

export const knownSections = (stored: readonly string[]): ProfileSection[] =>
  profileSections.filter((section) => stored.includes(section));

/** The documents a request asks for, as they were stored: written only from a checked request. */
export const askedDocuments = (stored: unknown): AskedDocument[] =>
  (stored as AskedDocument[]).map(({ code, name, needed }) => ({
    code: documentCodes.find((known) => known === code) ?? null,
    name,
    needed,
  }));

export const storedContent = (stored: unknown): SharedContent => sharedContentSchema.parse(stored);

/** The chosen sections as they are now, or null before there is a profile. */
export async function currentContent(
  tx: Tx,
  sections: readonly ProfileSection[],
): Promise<SharedContent | null> {
  const details = await readDetails(tx);
  if (details === null) return null;
  const chosen = new Set(sections);
  return {
    name: details.name,
    details: chosen.has('details')
      ? {
          otherName: details.otherName,
          legalForm: details.legalForm,
          charityNumber: details.charityNumber,
          companyNumber: details.companyNumber,
          foundedOn: details.foundedOn,
          purpose: details.purpose,
          activities: details.activities,
          beneficiaries: details.beneficiaries,
          worksIn: details.worksIn,
        }
      : null,
    contact: chosen.has('contact')
      ? {
          email: details.email,
          phone: details.phone,
          website: details.website,
          addressLine1: details.addressLine1,
          addressLine2: details.addressLine2,
          town: details.town,
          postcode: details.postcode,
          country: details.country,
        }
      : null,
    figures: chosen.has('figures')
      ? (await readYears(tx)).slice(0, SHARED_YEARS).map((year) => ({
          endedOn: year.endedOn,
          currency: year.currency,
          incomeMinor: year.incomeMinor,
          spendingMinor: year.spendingMinor,
          reservesMinor: year.reservesMinor,
          employees: year.employees,
          volunteers: year.volunteers,
          accountsChecked: year.accountsChecked,
        }))
      : null,
    bank: chosen.has('bank')
      ? (await readAccounts(tx)).map(({ accountName, bankName, lastFour }) => ({
          accountName,
          bankName,
          lastFour,
        }))
      : null,
    extraDetails: chosen.has('extra_details')
      ? (await readExtraDetails(tx)).map(({ label, answer }) => ({ label, answer }))
      : null,
  };
}

/** Who would go in a share today: everybody serving who has a name on record. */
export async function currentPeople(
  tx: Tx,
  deps: Pick<PassportDependencies, 'people' | 'today'>,
): Promise<(SharedPerson & { readonly personId: string })[]> {
  const today = await deps.today(tx);
  return (await readPeople(tx, deps.people))
    .filter(({ name, endedOn }) => name !== null && (endedOn === null || endedOn >= today))
    .map(({ personId, name, role, isTrustee, isMainContact, isSignatory, startedOn }) => ({
      personId,
      name,
      role,
      isTrustee,
      isMainContact,
      isSignatory,
      startedOn,
    }));
}

const plain = (text: string) => text.trim().toLowerCase();

/**
 * The organisation's own document that best answers an asked one: of the
 * kind with the same code, or a kind or title with the same name. One that
 * has run out is offered only when there is nothing better.
 */
export function suggestion(
  asked: AskedDocument,
  documents: readonly DocumentSummary[],
  codeOf: ReadonlyMap<string, string | null>,
): DocumentSummary | null {
  const matches = documents.filter(
    ({ archived, kindId, kindName, title }) =>
      !archived &&
      ((asked.code !== null && codeOf.get(kindId) === asked.code) ||
        plain(kindName) === plain(asked.name) ||
        plain(title) === plain(asked.name)),
  );
  const newest = (a: DocumentSummary, b: DocumentSummary) =>
    Number(a.state === 'run_out') - Number(b.state === 'run_out') ||
    (b.approvedOn ?? '').localeCompare(a.approvedOn ?? '');
  return matches.sort(newest)[0] ?? null;
}
