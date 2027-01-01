// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party module's server entry point (ADR 0016, ADR 0017). Other modules
// call the functions below in their own request transaction, so the whole
// request commits or rolls back together. A caller that gets `created: true`
// from ensurePersonForUser() writes the `party.person.created` audit event.
// `partyHandlers` and `partyResolvers` are for apps/api/src/modules.ts alone, which registers the
// routes and the scope rules. `partySubjectRules` is for the platform's audit
// writer alone. `partyWarehouse` feeds the warehouse snapshot.
// `partySubjectData` and `partyMergeSet` serve subject access. `partyErasure` and
// `partyErasureTarget` serve erasure. `partyRecordHandlers` serves the staff
// routes that change records. `createPartyMerges` is crm's merge, duplicate and
// resolve contract, over the re-points apps/api registers with `partyRepoint`.
// `partySearch` feeds the console search across tools. `partyReadsForCrm` is what crm reads of
// party's records. `partyConsentHistory` serves privacy, `partyNames` serves assure's screening
// and `partyNewRecords` serves crm's import.

export {
  addressInEmails,
  addressToFind,
  contactDetails,
  personAccounts,
  ensurePersonForUser,
  isCurrentContact,
  firstContacts,
  givenNames,
  peopleByEmail,
  peopleByIds,
  peopleByName,
  peopleByUserIds,
  personIdForUser,
  type PersonLabel,
} from './people.ts';
export {
  applicantNameRows,
  applicantsMatching,
  organisationDetails,
  organisationIds,
  organisationName,
  organisationNames,
  organisationPostcodes,
  organisationSummaries,
  organisationsByName,
  organisationsByReference,
  organisationsOfContact,
  organisationsSharingNumbers,
  partiesGone,
  peopleMatching,
  type OrganisationDetails,
  type SharedNumber,
} from './organisations.ts';
export {
  partyHandlers,
  partyResolvers,
  type PartyContext,
  type PartyDependencies,
} from './handlers.ts';
export { recordPersonChange } from './history.ts';
export { partyLastChanges } from './last-changes.ts';
export { partyProposals } from './proposals.ts';
export { partyRecordHandlers, type PartyRecordDependencies } from './record-handlers.ts';
export {
  consentAnswers,
  lastAgreed,
  serviceContacts,
  type ServiceContact,
  consentedPeople,
  contactsOfEach,
  currentContacts,
  emailRecipient,
  mayContact,
  mayContactEach,
  type ConsentAnswer,
} from './contact/index.ts';
export { ALL_MARKETING, recordStop, type HashAddress, type StopContext } from './contact/stops.ts';
export { preferenceHandlers, type PreferenceDependencies } from './preferences/index.ts';
export { consentPurposesIn, purposeAllows } from './purposes.ts';
export { partyReadsForCrm } from './crm-reads.ts';
export { createPartyMerges } from './merge.ts';
export { partyImportRecords } from './import-records.ts';
export { partyNewRecords, type NewRecordDependencies } from './new-records.ts';
export {
  partyConsentCounts,
  partyMailingReactions,
  partyConsentHistory,
  partyNames,
  type ReadContext,
  type ReadDependencies,
} from './reads.ts';
export type { PartyRequest } from './request.ts';
export { partyRepoint } from './repoint.ts';
export { partySubjectRules, type SubjectRule } from './audit.ts';
export { partySearch } from './search/index.ts';
export { organisationsForFigures, partyWarehouse } from './warehouse.ts';
export { partyPersonalData } from './warehouse-personal.ts';
export {
  fileErasureRequest,
  partyErasure,
  partyErasureTarget,
  type ErasureTarget,
} from './erasure.ts';
export { partiesMergedInto, partyMergeSet, partySubjectData } from './subject-data.ts';
export {
  readOrganisationSnapshot,
  readOrganisationSnapshotNames,
  takeOrganisationSnapshot,
  type SnapshotContext,
} from './snapshot.ts';
export {
  changeRequestHandlers,
  changesNeedApproval,
  type ChangeRequestDependencies,
} from './change-requests.ts';
export {
  saveAnsweredFields,
  savePartyAnswers,
  storedCustomValues,
  type PartyFieldRecord,
} from './fields.ts';
