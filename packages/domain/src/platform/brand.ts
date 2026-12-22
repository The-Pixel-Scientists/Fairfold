// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The names people see. Code identifiers never carry a brand (ADR 0021), so
// renaming the product changes this file and the docs.

/** The suite every module belongs to, as in "Fairfold API". */
export const suiteName = 'Fairfold';

/**
 * This product, shown in app headers and page titles. The product is
 * Fairfold, and each tool is named for what it does (ADR 0021, amended
 * 20 December 2026), so never "Fairfold Grants".
 */
export const productName = suiteName;

/** Each tool's plain name, by module id, as in the menu: "CRM", "Payments". */
export const toolNames = {
  grants: 'Grants',
  crm: 'CRM',
  assure: 'Due Diligence',
  forms: 'Forms',
  privacy: 'Data Protection',
  insight: 'Reporting',
  impact: 'Impact',
  finance: 'Payments',
  governance: 'Governance',
  engage: 'Communications',
  connect: 'Integrations',
  dca: 'Activities',
  funds: 'Fund Accounting',
  people: 'Recruitment',
  volunteers: 'Volunteers',
  field: 'Field App',
  finder: 'Bid Manager',
  fundraising: 'Fundraising',
  cases: 'Case Management',
  membership: 'Membership',
  assist: 'Assistant',
  atlas: 'Funding Map',
  passport: 'Organisation Profile',
} as const;
