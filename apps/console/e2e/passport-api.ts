// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Organisation Profile screens: an
// organisation with a profile half looked after, a funder's request waiting
// for it, and a profile it asked for itself. Everybody in it is made up.
// Each answer has the shape of its contract, which the compiler checks.

import type {
  DocumentKind,
  OrganisationProfile,
  ProfileDocument,
  ProfileRequest,
  ReceivedProfile,
  RequestTemplate,
  Share,
  SharedContent,
} from '@pixel-scientists/passport/contracts';
import type { Page } from '@playwright/test';

import { consoleSession, stubApi } from './auth-api.ts';
import type { Handler, Reply, SentRequest } from './auth-api.ts';

const ok = (body: unknown): Reply => ({ status: 200, body });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ids = {
  policy: uuid(1),
  accounts: uuid(2),
  share: uuid(3),
  shared: uuid(4),
  request: uuid(5),
  received: uuid(6),
  organisation: uuid(7),
};

const STAMP = '2026-11-03T09:00:00.000Z';

const everything = [
  'passport.profile.read',
  'passport.profile.manage',
  'passport.shares.approve',
  'passport.settings.manage',
  'passport.received.read',
  'passport.requests.manage',
  'party.records.read',
];

const kinds: DocumentKind[] = [
  {
    id: uuid(10),
    code: 'safeguarding_policy',
    name: 'Safeguarding policy',
    guidance: 'Approved by the trustees every year.',
    needed: true,
    lastsMonths: 12,
    remindDays: 30,
    archived: false,
    updatedAt: STAMP,
  },
  {
    id: uuid(11),
    code: 'annual_accounts',
    name: 'Annual accounts',
    guidance: null,
    needed: true,
    lastsMonths: null,
    remindDays: 30,
    archived: false,
    updatedAt: STAMP,
  },
  {
    id: uuid(12),
    code: 'equality_policy',
    name: 'Equality and diversity policy',
    guidance: null,
    needed: true,
    lastsMonths: 36,
    remindDays: 60,
    archived: false,
    updatedAt: STAMP,
  },
];

const profile: OrganisationProfile = {
  details: {
    id: uuid(20),
    name: 'Harbour Lane Community Kitchen',
    otherName: 'Harbour Lane',
    legalForm: 'Charitable incorporated organisation',
    charityNumber: '0000001',
    companyNumber: null,
    foundedOn: '2014-05-12',
    purpose: 'Good food and company for anyone in the neighbourhood who wants it.',
    activities: 'A lunch club four days a week, a food pantry and cooking classes.',
    beneficiaries: 'About 400 people a year, most of them living alone.',
    worksIn: 'Bradford and Keighley',
    email: 'office@harbourlane.example',
    phone: null,
    website: 'https://harbourlane.example',
    addressLine1: '4 Harbour Lane',
    addressLine2: null,
    town: 'Bradford',
    postcode: 'ZZ1 1ZZ',
    country: 'GB',
    confirmedAt: null,
    updatedAt: STAMP,
  },
  extraDetails: [
    { id: uuid(21), label: 'Social media', answer: 'We post once a week.', updatedAt: STAMP },
  ],
  people: [
    {
      id: uuid(22),
      personId: uuid(23),
      name: 'Mary Somerville',
      role: 'Chair',
      isTrustee: true,
      isMainContact: true,
      isSignatory: true,
      startedOn: '2021-06-01',
      endedOn: null,
      updatedAt: STAMP,
    },
    {
      id: uuid(24),
      personId: uuid(25),
      name: 'Ada Example',
      role: 'Treasurer',
      isTrustee: true,
      isMainContact: false,
      isSignatory: false,
      startedOn: null,
      endedOn: null,
      updatedAt: STAMP,
    },
  ],
  documents: [
    {
      id: ids.policy,
      kindId: uuid(10),
      kindName: 'Safeguarding policy',
      title: 'Safeguarding policy',
      archived: false,
      versionId: uuid(30),
      number: 2,
      approvedOn: '2025-11-01',
      expiresOn: '2026-11-01',
      state: 'run_out',
    },
    {
      id: ids.accounts,
      kindId: uuid(11),
      kindName: 'Annual accounts',
      title: 'Accounts to March 2026',
      archived: false,
      versionId: uuid(31),
      number: 1,
      approvedOn: '2026-07-14',
      expiresOn: null,
      state: 'current',
    },
  ],
  years: [
    {
      id: uuid(40),
      endedOn: '2026-03-31',
      currency: 'GBP',
      incomeMinor: 18_450_000,
      spendingMinor: 17_920_000,
      reservesMinor: 4_100_000,
      employees: 5,
      volunteers: 42,
      accountsChecked: 'examined',
      documentId: ids.accounts,
      updatedAt: STAMP,
    },
    {
      id: uuid(41),
      endedOn: '2025-03-31',
      currency: 'GBP',
      incomeMinor: 15_200_000,
      spendingMinor: 15_900_000,
      reservesMinor: 3_570_000,
      employees: 4,
      volunteers: 38,
      accountsChecked: 'examined',
      documentId: null,
      updatedAt: STAMP,
    },
  ],
  bankAccounts: [
    {
      id: uuid(42),
      accountName: 'Harbour Lane Community Kitchen',
      bankName: 'Example Bank',
      lastFour: '0042',
      documentId: null,
      updatedAt: STAMP,
    },
  ],
  todo: [
    { kind: 'share_waiting', id: ids.share, name: 'Eastmere Trust', on: '2026-12-20' },
    { kind: 'document_run_out', id: ids.policy, name: 'Safeguarding policy', on: '2026-11-01' },
    { kind: 'document_missing', id: uuid(12), name: 'Equality and diversity policy', on: null },
    { kind: 'not_confirmed', id: null, name: null, on: null },
  ],
  currency: 'GBP',
  ready: { done: 6, of: 9 },
};

const version = (number: number, expiresOn: string) => ({
  id: uuid(28 + number),
  number,
  file: {
    id: uuid(50 + number),
    name: `safeguarding-${String(number)}.pdf`,
    type: 'application/pdf' as const,
    bytes: 48_213,
    uploadedAt: STAMP,
  },
  approvedOn: null,
  expiresOn,
  note: number === 2 ? 'Agreed at the November meeting.' : null,
  addedBy: 'Ada Example',
  addedAt: STAMP,
  updatedAt: STAMP,
});

const document: ProfileDocument = {
  id: ids.policy,
  kindId: uuid(10),
  kindName: 'Safeguarding policy',
  title: 'Safeguarding policy',
  archived: false,
  versionId: uuid(30),
  number: 2,
  approvedOn: '2025-11-01',
  expiresOn: '2026-11-01',
  state: 'run_out',
  updatedAt: STAMP,
  versions: [version(2, '2026-11-01'), version(1, '2025-11-01')],
  sharedWith: [{ shareId: ids.shared, funder: 'Eastmere Trust', number: 1, at: STAMP }],
};

const content: SharedContent = {
  name: 'Harbour Lane Community Kitchen',
  details: {
    otherName: 'Harbour Lane',
    legalForm: 'Charitable incorporated organisation',
    charityNumber: '0000001',
    companyNumber: null,
    foundedOn: '2014-05-12',
    purpose: 'Good food and company for anyone in the neighbourhood who wants it.',
    activities: 'A lunch club four days a week.',
    beneficiaries: null,
    worksIn: 'Bradford and Keighley',
  },
  contact: null,
  figures: [
    {
      endedOn: '2026-03-31',
      currency: 'GBP',
      incomeMinor: 18_450_000,
      spendingMinor: 17_920_000,
      reservesMinor: 4_100_000,
      employees: 5,
      volunteers: 42,
      accountsChecked: 'examined',
    },
  ],
  bank: null,
  extraDetails: null,
};

const chair = {
  name: 'Mary Somerville',
  role: 'Chair',
  isTrustee: true,
  isMainContact: true,
  isSignatory: true,
  startedOn: '2021-06-01',
};

const policyAsked = {
  code: 'safeguarding_policy' as const,
  name: 'Safeguarding policy',
  needed: true,
};

const share: Share = {
  id: ids.share,
  connectionId: uuid(60),
  funder: 'Eastmere Trust',
  purpose: 'Community Fund 2027, stage 2',
  status: 'waiting',
  closesOn: '2026-12-20',
  openedAt: STAMP,
  decidedAt: null,
  asked: ['details', 'people', 'figures', 'bank'],
  sections: ['details', 'people', 'figures'],
  documents: [
    {
      position: 0,
      asked: policyAsked,
      documentId: ids.policy,
      versionId: uuid(30),
      title: 'Safeguarding policy',
      number: 2,
      approvedOn: '2025-11-01',
      expiresOn: '2026-11-01',
      notHeld: false,
      delivered: false,
    },
    {
      position: 1,
      asked: { code: null, name: 'Letter from a partner', needed: false },
      documentId: null,
      versionId: null,
      title: null,
      number: null,
      approvedOn: null,
      expiresOn: null,
      notHeld: true,
      delivered: false,
    },
  ],
  content,
  people: [chair],
  decidedBy: null,
  reason: null,
  updatedAt: STAMP,
  reading: 'synthetic-reading',
};

const approved: Share = {
  ...share,
  id: ids.shared,
  status: 'approved',
  decidedAt: STAMP,
  decidedBy: 'Ada Example',
  documents: share.documents.map((row) => ({ ...row, delivered: row.title !== null })),
};

const summaryOf = (row: Share) => ({
  id: row.id,
  connectionId: row.connectionId,
  funder: row.funder,
  purpose: row.purpose,
  status: row.status,
  closesOn: row.closesOn,
  openedAt: row.openedAt,
  decidedAt: row.decidedAt,
});

const request: ProfileRequest = {
  id: ids.request,
  organisationId: ids.organisation,
  organisationName: 'Millbrook Youth Theatre',
  applicationId: null,
  purpose: 'Small grants 2027',
  status: 'open',
  closesOn: '2026-12-31',
  madeAt: STAMP,
  receivedId: null,
  mayBeOther: false,
  sections: ['details', 'people'],
  documents: [policyAsked],
  opened: false,
  askedAgain: false,
  answeredAt: null,
  otherOrganisation: null,
};

const requestSummary = {
  id: request.id,
  organisationId: request.organisationId,
  organisationName: request.organisationName,
  applicationId: request.applicationId,
  purpose: request.purpose,
  status: request.status,
  closesOn: request.closesOn,
  madeAt: request.madeAt,
  receivedId: request.receivedId,
  mayBeOther: request.mayBeOther,
};

const received: ReceivedProfile = {
  id: ids.received,
  requestId: ids.request,
  organisationId: ids.organisation,
  organisationName: 'Millbrook Youth Theatre',
  applicationId: null,
  purpose: 'Small grants 2026',
  receivedAt: STAMP,
  asked: ['details', 'people', 'figures', 'bank'],
  sections: ['details', 'people', 'figures'],
  content: { ...content, name: 'Millbrook Youth Theatre' },
  people: [{ ...chair, id: uuid(70), personId: null, updatedAt: STAMP }],
  documents: [
    {
      id: uuid(71),
      asked: policyAsked,
      title: 'Keeping young people safe',
      approvedOn: '2026-02-01',
      expiresOn: '2027-02-01',
      notHeld: false,
      file: version(1, '2027-02-01').file,
    },
  ],
  newerId: null,
  earlier: null,
  otherOrganisation: null,
};

const templates: RequestTemplate[] = [
  {
    id: uuid(80),
    name: 'Small grants checks',
    sections: ['details', 'people'],
    documents: [policyAsked],
    forApplicants: true,
    updatedAt: STAMP,
  },
];

export interface PassportOptions {
  permissions?: string[];
  /** Before anybody has started a profile. */
  empty?: boolean;
  more?: Record<string, Handler>;
}

const nothing: OrganisationProfile = {
  details: null,
  extraDetails: [],
  people: [],
  documents: [],
  years: [],
  bankAccounts: [],
  todo: [],
  currency: 'GBP',
  ready: { done: 0, of: 9 },
};

export function stubPassport(
  page: Page,
  { permissions = everything, empty = false, more = {} }: PassportOptions = {},
): Promise<SentRequest[]> {
  const at = '/console/organisation-profile';
  return stubApi(page, {
    'GET /auth/session': ok(consoleSession({ permissions, modules: ['grants', 'passport'] })),
    [`GET ${at}`]: ok(empty ? nothing : profile),
    [`GET ${at}/history`]: ok({ events: [], nextCursor: null }),
    [`GET ${at}/document-kinds`]: ok({ kinds }),
    [`GET ${at}/documents/${ids.policy}`]: ok(document),
    [`GET ${at}/documents/${ids.policy}/history`]: ok({ events: [], nextCursor: null }),
    'GET /console/profile-shares': ok({
      shares: empty ? [] : [summaryOf(share), summaryOf(approved)],
      nextCursor: null,
    }),
    [`GET /console/profile-shares/${ids.share}`]: ok(share),
    [`GET /console/profile-shares/${ids.shared}`]: ok(approved),
    'GET /console/profile-connections': ok({
      connections: [
        {
          id: uuid(60),
          funder: 'Eastmere Trust',
          allowed: true,
          firstOpenedAt: STAMP,
          shares: 1,
          lastSharedAt: STAMP,
        },
        {
          id: uuid(61),
          funder: 'Northern Example Fund',
          allowed: false,
          firstOpenedAt: STAMP,
          shares: 0,
          lastSharedAt: null,
        },
      ],
    }),
    'GET /console/profile-requests': ok({
      requests: empty ? [] : [requestSummary],
      nextCursor: null,
      counts: empty ? [] : [{ status: 'open', count: 1 }],
    }),
    [`GET /console/profile-requests/${ids.request}`]: ok(request),
    [`POST /console/profile-requests/${ids.request}/code`]: ok({
      request,
      code: '01234-56789-ABCDE-FGHJK',
    }),
    [`GET /console/received-profiles/${ids.received}`]: ok(received),
    'GET /console/profile-request-templates': ok({ templates }),
    ...more,
  });
}
