// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Made by scripts/generate.ts from apps/api/openapi.json. Do not edit.

/* eslint-disable @typescript-eslint/no-redundant-type-constituents -- A field that takes one of Fairfold's own values or the funder's lists both. */

/** Every route an API client may call: what it takes, and what it answers. */
export interface Routes {
  /** List organisations by name, searching by name or identifier, a page at a time */
  'GET /console/organisations': {
    params: undefined;
    query: { readonly search?: string; readonly cursor?: string };
    body: undefined;
    answer: {
      readonly organisations: readonly {
        readonly id: string;
        readonly name: string;
        readonly legalForm:
          | 'registered_charity'
          | 'charitable_incorporated_organisation'
          | 'company_limited_by_guarantee'
          | 'community_interest_company'
          | 'community_benefit_society'
          | 'unincorporated_group'
          | 'public_body'
          | 'other';
        readonly identifiers: readonly {
          readonly scheme: string;
          readonly identifier: string;
          readonly verified: boolean;
        }[];
      }[];
      readonly nextCursor: string | null;
    };
  };
  /** Read an organisation with its identifiers and contacts */
  'GET /console/organisations/{organisationId}': {
    params: { readonly organisationId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly name: string;
      readonly legalForm:
        | 'registered_charity'
        | 'charitable_incorporated_organisation'
        | 'company_limited_by_guarantee'
        | 'community_interest_company'
        | 'community_benefit_society'
        | 'unincorporated_group'
        | 'public_body'
        | 'other';
      readonly identifiers: readonly {
        readonly scheme: string;
        readonly identifier: string;
        readonly verified: boolean;
        readonly id: string;
        readonly updatedAt: string;
      }[];
      readonly registeredAddress: {
        readonly line1: string;
        readonly line2: string | null;
        readonly town: string;
        readonly postcode: string;
        readonly countryCode: string;
      };
      readonly website: string | null;
      readonly contacts: readonly {
        readonly personId: string;
        readonly givenName: string | null;
        readonly familyName: string | null;
        readonly email: string | null;
        readonly relationshipId: string;
        readonly startsOn: string | null;
      }[];
      readonly updatedAt: string;
      readonly mergedInto?: string;
    };
  };
  /** Change an organisation's details */
  'PUT /console/organisations/{organisationId}': {
    params: { readonly organisationId: string };
    query: undefined;
    body: {
      readonly name: string;
      readonly legalForm:
        | 'registered_charity'
        | 'charitable_incorporated_organisation'
        | 'company_limited_by_guarantee'
        | 'community_interest_company'
        | 'community_benefit_society'
        | 'unincorporated_group'
        | 'public_body'
        | 'other';
      readonly registeredAddress: {
        readonly line1: string;
        readonly line2?: string;
        readonly town: string;
        readonly postcode: string;
        readonly countryCode?: string;
      };
      readonly website?: string;
    };
    answer: {
      readonly id: string;
      readonly name: string;
      readonly legalForm:
        | 'registered_charity'
        | 'charitable_incorporated_organisation'
        | 'company_limited_by_guarantee'
        | 'community_interest_company'
        | 'community_benefit_society'
        | 'unincorporated_group'
        | 'public_body'
        | 'other';
      readonly registeredAddress: {
        readonly line1: string;
        readonly line2: string | null;
        readonly town: string;
        readonly postcode: string;
        readonly countryCode: string;
      };
      readonly website: string | null;
      readonly identifiers: readonly {
        readonly id: string;
        readonly scheme: string;
        readonly identifier: string;
        readonly verification: {
          readonly verifiedAt: string;
          readonly verifiedBy: string;
          readonly verifiedByName: string | null;
        } | null;
        readonly updatedAt: string;
      }[];
      readonly relationships: readonly {
        readonly id: string;
        readonly type: 'contact_for';
        readonly from: {
          readonly id: string;
          readonly kind: 'organisation' | 'person';
          readonly name: string | null;
        };
        readonly to: {
          readonly id: string;
          readonly kind: 'organisation' | 'person';
          readonly name: string | null;
        };
        readonly startsOn: string | null;
        readonly endsOn: string | null;
      }[];
    };
  };
  /** Read a person with their organisations and contact choices */
  'GET /console/people/{personId}': {
    params: { readonly personId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly givenName: string | null;
      readonly familyName: string | null;
      readonly email: string | null;
      readonly phone: string | null;
      readonly hasAccount?: boolean;
      readonly organisations: readonly { readonly id: string; readonly name: string }[];
      readonly consents: readonly {
        readonly purpose: string;
        readonly channel: 'email' | 'sms' | 'phone' | 'post';
        readonly state: 'given' | 'withdrawn';
        readonly privacyNoticeVersion: string;
        readonly recordedAt: string;
      }[];
      readonly updatedAt: string;
      readonly mergedInto?: string;
    };
  };
  /** Change a person's name and phone number, or the email address of someone with no account */
  'PUT /console/people/{personId}': {
    params: { readonly personId: string };
    query: undefined;
    body: {
      readonly givenName: string;
      readonly familyName: string;
      readonly phone?: string;
      readonly email?: string;
    };
    answer: {
      readonly id: string;
      readonly givenName: string | null;
      readonly familyName: string | null;
      readonly email: string | null;
      readonly phone: string | null;
      readonly relationships: readonly {
        readonly id: string;
        readonly type: 'contact_for';
        readonly from: {
          readonly id: string;
          readonly kind: 'organisation' | 'person';
          readonly name: string | null;
        };
        readonly to: {
          readonly id: string;
          readonly kind: 'organisation' | 'person';
          readonly name: string | null;
        };
        readonly startsOn: string | null;
        readonly endsOn: string | null;
      }[];
    };
  };
  /** List other records with the same email address or name as a person */
  'GET /console/people/{personId}/same-person-records': {
    params: { readonly personId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly records: readonly {
        readonly id: string;
        readonly name: string;
        readonly sameEmail: boolean;
        readonly sameName: boolean;
      }[];
      readonly more: boolean;
    };
  };
  /** Read an organisation's values for the funder's own fields */
  'GET /console/organisations/{organisationId}/fields': {
    params: { readonly organisationId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly fields: readonly {
        readonly key: string;
        readonly label: string;
        readonly help: string;
        readonly type:
          | 'text'
          | 'long_text'
          | 'number'
          | 'money'
          | 'date'
          | 'yes_no'
          | 'choice'
          | 'select'
          | 'multi_choice'
          | 'email'
          | 'url'
          | 'phone';
        readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
        readonly classification: 'internal' | 'public' | 'personal';
        readonly options: readonly {
          readonly key: string;
          readonly label: string;
          readonly retired?: true;
        }[];
      }[];
      readonly values: Readonly<
        Record<string, string | number | boolean | readonly string[] | null>
      >;
      readonly currency:
        | 'GBP'
        | 'EUR'
        | 'USD'
        | 'CAD'
        | 'AUD'
        | 'NZD'
        | 'CHF'
        | 'SEK'
        | 'NOK'
        | 'DKK'
        | 'PLN'
        | 'CZK'
        | 'HUF'
        | 'RON'
        | 'JPY'
        | 'KRW'
        | 'CNY'
        | 'HKD'
        | 'SGD'
        | 'TWD'
        | 'INR'
        | 'PKR'
        | 'BDT'
        | 'LKR'
        | 'NPR'
        | 'MYR'
        | 'IDR'
        | 'PHP'
        | 'THB'
        | 'VND'
        | 'AED'
        | 'SAR'
        | 'QAR'
        | 'ILS'
        | 'TRY'
        | 'EGP'
        | 'MAD'
        | 'NGN'
        | 'GHS'
        | 'KES'
        | 'UGX'
        | 'TZS'
        | 'RWF'
        | 'ETB'
        | 'ZAR'
        | 'ZMW'
        | 'MWK'
        | 'XOF'
        | 'XAF'
        | 'BRL'
        | 'MXN'
        | 'ARS'
        | 'CLP'
        | 'COP'
        | 'PEN';
      readonly figures: readonly {
        readonly source: string;
        readonly about: 'organisation' | 'grant';
        readonly asOf: string | null;
        readonly readAt: string;
        readonly figures: readonly {
          readonly field: {
            readonly key: string;
            readonly label: string;
            readonly help: string;
            readonly type:
              | 'text'
              | 'long_text'
              | 'number'
              | 'money'
              | 'date'
              | 'yes_no'
              | 'choice'
              | 'select'
              | 'multi_choice'
              | 'email'
              | 'url'
              | 'phone';
            readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
            readonly classification: 'internal' | 'public' | 'personal';
            readonly options: readonly {
              readonly key: string;
              readonly label: string;
              readonly retired?: true;
            }[];
          };
          readonly value: string | number | boolean | readonly string[] | null;
          readonly tone: ('green' | 'amber' | 'red') | null;
        }[];
      }[];
      readonly updatedAt?: string;
    };
  };
  /** Change an organisation's values for the funder's own fields */
  'PUT /console/organisations/{organisationId}/fields': {
    params: { readonly organisationId: string };
    query: undefined;
    body: {
      readonly values: Readonly<
        Record<string, string | number | boolean | readonly string[] | null>
      >;
    };
    answer: {
      readonly fields: readonly {
        readonly key: string;
        readonly label: string;
        readonly help: string;
        readonly type:
          | 'text'
          | 'long_text'
          | 'number'
          | 'money'
          | 'date'
          | 'yes_no'
          | 'choice'
          | 'select'
          | 'multi_choice'
          | 'email'
          | 'url'
          | 'phone';
        readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
        readonly classification: 'internal' | 'public' | 'personal';
        readonly options: readonly {
          readonly key: string;
          readonly label: string;
          readonly retired?: true;
        }[];
      }[];
      readonly values: Readonly<
        Record<string, string | number | boolean | readonly string[] | null>
      >;
      readonly currency:
        | 'GBP'
        | 'EUR'
        | 'USD'
        | 'CAD'
        | 'AUD'
        | 'NZD'
        | 'CHF'
        | 'SEK'
        | 'NOK'
        | 'DKK'
        | 'PLN'
        | 'CZK'
        | 'HUF'
        | 'RON'
        | 'JPY'
        | 'KRW'
        | 'CNY'
        | 'HKD'
        | 'SGD'
        | 'TWD'
        | 'INR'
        | 'PKR'
        | 'BDT'
        | 'LKR'
        | 'NPR'
        | 'MYR'
        | 'IDR'
        | 'PHP'
        | 'THB'
        | 'VND'
        | 'AED'
        | 'SAR'
        | 'QAR'
        | 'ILS'
        | 'TRY'
        | 'EGP'
        | 'MAD'
        | 'NGN'
        | 'GHS'
        | 'KES'
        | 'UGX'
        | 'TZS'
        | 'RWF'
        | 'ETB'
        | 'ZAR'
        | 'ZMW'
        | 'MWK'
        | 'XOF'
        | 'XAF'
        | 'BRL'
        | 'MXN'
        | 'ARS'
        | 'CLP'
        | 'COP'
        | 'PEN';
      readonly figures: readonly {
        readonly source: string;
        readonly about: 'organisation' | 'grant';
        readonly asOf: string | null;
        readonly readAt: string;
        readonly figures: readonly {
          readonly field: {
            readonly key: string;
            readonly label: string;
            readonly help: string;
            readonly type:
              | 'text'
              | 'long_text'
              | 'number'
              | 'money'
              | 'date'
              | 'yes_no'
              | 'choice'
              | 'select'
              | 'multi_choice'
              | 'email'
              | 'url'
              | 'phone';
            readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
            readonly classification: 'internal' | 'public' | 'personal';
            readonly options: readonly {
              readonly key: string;
              readonly label: string;
              readonly retired?: true;
            }[];
          };
          readonly value: string | number | boolean | readonly string[] | null;
          readonly tone: ('green' | 'amber' | 'red') | null;
        }[];
      }[];
      readonly updatedAt?: string;
    };
  };
  /** Read a person's values for the funder's own fields */
  'GET /console/people/{personId}/fields': {
    params: { readonly personId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly fields: readonly {
        readonly key: string;
        readonly label: string;
        readonly help: string;
        readonly type:
          | 'text'
          | 'long_text'
          | 'number'
          | 'money'
          | 'date'
          | 'yes_no'
          | 'choice'
          | 'select'
          | 'multi_choice'
          | 'email'
          | 'url'
          | 'phone';
        readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
        readonly classification: 'internal' | 'public' | 'personal';
        readonly options: readonly {
          readonly key: string;
          readonly label: string;
          readonly retired?: true;
        }[];
      }[];
      readonly values: Readonly<
        Record<string, string | number | boolean | readonly string[] | null>
      >;
      readonly currency:
        | 'GBP'
        | 'EUR'
        | 'USD'
        | 'CAD'
        | 'AUD'
        | 'NZD'
        | 'CHF'
        | 'SEK'
        | 'NOK'
        | 'DKK'
        | 'PLN'
        | 'CZK'
        | 'HUF'
        | 'RON'
        | 'JPY'
        | 'KRW'
        | 'CNY'
        | 'HKD'
        | 'SGD'
        | 'TWD'
        | 'INR'
        | 'PKR'
        | 'BDT'
        | 'LKR'
        | 'NPR'
        | 'MYR'
        | 'IDR'
        | 'PHP'
        | 'THB'
        | 'VND'
        | 'AED'
        | 'SAR'
        | 'QAR'
        | 'ILS'
        | 'TRY'
        | 'EGP'
        | 'MAD'
        | 'NGN'
        | 'GHS'
        | 'KES'
        | 'UGX'
        | 'TZS'
        | 'RWF'
        | 'ETB'
        | 'ZAR'
        | 'ZMW'
        | 'MWK'
        | 'XOF'
        | 'XAF'
        | 'BRL'
        | 'MXN'
        | 'ARS'
        | 'CLP'
        | 'COP'
        | 'PEN';
      readonly figures: readonly {
        readonly source: string;
        readonly about: 'organisation' | 'grant';
        readonly asOf: string | null;
        readonly readAt: string;
        readonly figures: readonly {
          readonly field: {
            readonly key: string;
            readonly label: string;
            readonly help: string;
            readonly type:
              | 'text'
              | 'long_text'
              | 'number'
              | 'money'
              | 'date'
              | 'yes_no'
              | 'choice'
              | 'select'
              | 'multi_choice'
              | 'email'
              | 'url'
              | 'phone';
            readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
            readonly classification: 'internal' | 'public' | 'personal';
            readonly options: readonly {
              readonly key: string;
              readonly label: string;
              readonly retired?: true;
            }[];
          };
          readonly value: string | number | boolean | readonly string[] | null;
          readonly tone: ('green' | 'amber' | 'red') | null;
        }[];
      }[];
      readonly updatedAt?: string;
    };
  };
  /** Change a person's values for the funder's own fields */
  'PUT /console/people/{personId}/fields': {
    params: { readonly personId: string };
    query: undefined;
    body: {
      readonly values: Readonly<
        Record<string, string | number | boolean | readonly string[] | null>
      >;
    };
    answer: {
      readonly fields: readonly {
        readonly key: string;
        readonly label: string;
        readonly help: string;
        readonly type:
          | 'text'
          | 'long_text'
          | 'number'
          | 'money'
          | 'date'
          | 'yes_no'
          | 'choice'
          | 'select'
          | 'multi_choice'
          | 'email'
          | 'url'
          | 'phone';
        readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
        readonly classification: 'internal' | 'public' | 'personal';
        readonly options: readonly {
          readonly key: string;
          readonly label: string;
          readonly retired?: true;
        }[];
      }[];
      readonly values: Readonly<
        Record<string, string | number | boolean | readonly string[] | null>
      >;
      readonly currency:
        | 'GBP'
        | 'EUR'
        | 'USD'
        | 'CAD'
        | 'AUD'
        | 'NZD'
        | 'CHF'
        | 'SEK'
        | 'NOK'
        | 'DKK'
        | 'PLN'
        | 'CZK'
        | 'HUF'
        | 'RON'
        | 'JPY'
        | 'KRW'
        | 'CNY'
        | 'HKD'
        | 'SGD'
        | 'TWD'
        | 'INR'
        | 'PKR'
        | 'BDT'
        | 'LKR'
        | 'NPR'
        | 'MYR'
        | 'IDR'
        | 'PHP'
        | 'THB'
        | 'VND'
        | 'AED'
        | 'SAR'
        | 'QAR'
        | 'ILS'
        | 'TRY'
        | 'EGP'
        | 'MAD'
        | 'NGN'
        | 'GHS'
        | 'KES'
        | 'UGX'
        | 'TZS'
        | 'RWF'
        | 'ETB'
        | 'ZAR'
        | 'ZMW'
        | 'MWK'
        | 'XOF'
        | 'XAF'
        | 'BRL'
        | 'MXN'
        | 'ARS'
        | 'CLP'
        | 'COP'
        | 'PEN';
      readonly figures: readonly {
        readonly source: string;
        readonly about: 'organisation' | 'grant';
        readonly asOf: string | null;
        readonly readAt: string;
        readonly figures: readonly {
          readonly field: {
            readonly key: string;
            readonly label: string;
            readonly help: string;
            readonly type:
              | 'text'
              | 'long_text'
              | 'number'
              | 'money'
              | 'date'
              | 'yes_no'
              | 'choice'
              | 'select'
              | 'multi_choice'
              | 'email'
              | 'url'
              | 'phone';
            readonly records: readonly ('organisation' | 'person' | 'grant' | 'programme')[];
            readonly classification: 'internal' | 'public' | 'personal';
            readonly options: readonly {
              readonly key: string;
              readonly label: string;
              readonly retired?: true;
            }[];
          };
          readonly value: string | number | boolean | readonly string[] | null;
          readonly tone: ('green' | 'amber' | 'red') | null;
        }[];
      }[];
      readonly updatedAt?: string;
    };
  };
  /** Add an unverified identifier to an organisation */
  'POST /console/organisations/{organisationId}/identifiers': {
    params: { readonly organisationId: string };
    query: undefined;
    body: { readonly scheme: string; readonly identifier: string };
    answer: {
      readonly id: string;
      readonly scheme: string;
      readonly identifier: string;
      readonly verification: {
        readonly verifiedAt: string;
        readonly verifiedBy: string;
        readonly verifiedByName: string | null;
      } | null;
      readonly updatedAt: string;
    };
  };
  /** Add a person to an organisation, such as its contact */
  'POST /console/organisations/{organisationId}/relationships': {
    params: { readonly organisationId: string };
    query: undefined;
    body: { readonly type: 'contact_for'; readonly personId: string; readonly startsOn?: string };
    answer: {
      readonly id: string;
      readonly type: 'contact_for';
      readonly from: {
        readonly id: string;
        readonly kind: 'organisation' | 'person';
        readonly name: string | null;
      };
      readonly to: {
        readonly id: string;
        readonly kind: 'organisation' | 'person';
        readonly name: string | null;
      };
      readonly startsOn: string | null;
      readonly endsOn: string | null;
    };
  };
  /** End a relationship on a date; it is kept, never deleted */
  'PATCH /console/relationships/{relationshipId}': {
    params: { readonly relationshipId: string };
    query: undefined;
    body: { readonly endsOn: string };
    answer: {
      readonly id: string;
      readonly type: 'contact_for';
      readonly from: {
        readonly id: string;
        readonly kind: 'organisation' | 'person';
        readonly name: string | null;
      };
      readonly to: {
        readonly id: string;
        readonly kind: 'organisation' | 'person';
        readonly name: string | null;
      };
      readonly startsOn: string | null;
      readonly endsOn: string | null;
    };
  };
  /** List submissions, filtered and in the order asked for, a page at a time */
  'GET /console/submissions': {
    params: undefined;
    query: {
      readonly programmeId?: string;
      readonly roundId?: string;
      readonly stageId?: string;
      readonly status?: 'submitted' | 'withdrawn';
      readonly eligibility?: 'eligible' | 'stopped';
      readonly late?: string;
      readonly outcome?: ('accepted' | 'waitlisted' | 'declined') | 'none';
      readonly q?: string;
      readonly organisationId?: string;
      readonly applicantPersonId?: string;
      readonly sort?: 'organisation' | 'round' | 'stage' | 'submitted';
      readonly dir?: 'asc' | 'desc';
      readonly cursor?: string;
    };
    body: undefined;
    answer: {
      readonly submissions: readonly {
        readonly id: string;
        readonly programme: { readonly id: string; readonly title: string };
        readonly round: { readonly id: string; readonly title: string };
        readonly stage: { readonly id: string; readonly name: string };
        readonly organisation: { readonly id: string; readonly name: string };
        readonly applicantKind?: 'organisation' | 'individual';
        readonly status: 'submitted' | 'withdrawn';
        readonly submittedAt: string;
        readonly late: boolean;
        readonly eligibility: ('eligible' | 'stopped') | null;
        readonly eligibilityAsked?: boolean;
        readonly submissionRoute?: 'portal' | 'assisted' | 'imported';
        readonly decision?: {
          readonly outcome: 'accepted' | 'waitlisted' | 'declined';
          readonly released: boolean;
        } | null;
        readonly withApplicant?: boolean;
      }[];
      readonly total: number;
      readonly nextCursor: string | null;
    };
  };
  /** Read a submission with its answers, organisation, eligibility checks and history */
  'GET /console/submissions/{submissionId}': {
    params: { readonly submissionId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly programme: { readonly id: string; readonly title: string };
      readonly round: { readonly id: string; readonly title: string };
      readonly stage: { readonly id: string; readonly name: string };
      readonly organisation: {
        readonly id: string;
        readonly name: string;
        readonly legalForm: string;
        readonly identifiers: readonly {
          readonly scheme: string;
          readonly identifier: string;
          readonly verified: boolean;
        }[];
      };
      readonly applicantKind?: 'organisation' | 'individual';
      readonly status: 'submitted' | 'withdrawn';
      readonly submittedAt: string;
      readonly late: boolean;
      readonly eligibility: ('eligible' | 'stopped') | null;
      readonly eligibilityAsked?: boolean;
      readonly submissionRoute?: 'portal' | 'assisted' | 'imported';
      readonly decision?: {
        readonly outcome: 'accepted' | 'waitlisted' | 'declined';
        readonly released: boolean;
      } | null;
      readonly withApplicant?: boolean;
      readonly form: {
        readonly id: string;
        readonly version: number;
        readonly definition: {
          readonly sections: readonly {
            readonly id: string;
            readonly title: string;
            readonly introduction?: string;
            readonly conditions: readonly (
              | { readonly field: string; readonly equals: string | boolean }
              | { readonly field: string; readonly includes: string }
            )[];
            readonly fields: readonly (
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'short_text';
                  readonly maxWords?: number;
                  readonly maxCharacters?: number;
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'long_text';
                  readonly maxWords?: number;
                  readonly maxCharacters?: number;
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'number';
                  readonly wholeNumber: boolean;
                  readonly min?: number;
                  readonly max?: number;
                  readonly measures?: {
                    readonly frameworkId: string;
                    readonly indicatorId: string;
                    readonly currency?:
                      | 'GBP'
                      | 'EUR'
                      | 'USD'
                      | 'CAD'
                      | 'AUD'
                      | 'NZD'
                      | 'CHF'
                      | 'SEK'
                      | 'NOK'
                      | 'DKK'
                      | 'PLN'
                      | 'CZK'
                      | 'HUF'
                      | 'RON'
                      | 'JPY'
                      | 'KRW'
                      | 'CNY'
                      | 'HKD'
                      | 'SGD'
                      | 'TWD'
                      | 'INR'
                      | 'PKR'
                      | 'BDT'
                      | 'LKR'
                      | 'NPR'
                      | 'MYR'
                      | 'IDR'
                      | 'PHP'
                      | 'THB'
                      | 'VND'
                      | 'AED'
                      | 'SAR'
                      | 'QAR'
                      | 'ILS'
                      | 'TRY'
                      | 'EGP'
                      | 'MAD'
                      | 'NGN'
                      | 'GHS'
                      | 'KES'
                      | 'UGX'
                      | 'TZS'
                      | 'RWF'
                      | 'ETB'
                      | 'ZAR'
                      | 'ZMW'
                      | 'MWK'
                      | 'XOF'
                      | 'XAF'
                      | 'BRL'
                      | 'MXN'
                      | 'ARS'
                      | 'CLP'
                      | 'COP'
                      | 'PEN';
                  };
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'currency';
                  readonly currency:
                    | 'GBP'
                    | 'EUR'
                    | 'USD'
                    | 'CAD'
                    | 'AUD'
                    | 'NZD'
                    | 'CHF'
                    | 'SEK'
                    | 'NOK'
                    | 'DKK'
                    | 'PLN'
                    | 'CZK'
                    | 'HUF'
                    | 'RON'
                    | 'JPY'
                    | 'KRW'
                    | 'CNY'
                    | 'HKD'
                    | 'SGD'
                    | 'TWD'
                    | 'INR'
                    | 'PKR'
                    | 'BDT'
                    | 'LKR'
                    | 'NPR'
                    | 'MYR'
                    | 'IDR'
                    | 'PHP'
                    | 'THB'
                    | 'VND'
                    | 'AED'
                    | 'SAR'
                    | 'QAR'
                    | 'ILS'
                    | 'TRY'
                    | 'EGP'
                    | 'MAD'
                    | 'NGN'
                    | 'GHS'
                    | 'KES'
                    | 'UGX'
                    | 'TZS'
                    | 'RWF'
                    | 'ETB'
                    | 'ZAR'
                    | 'ZMW'
                    | 'MWK'
                    | 'XOF'
                    | 'XAF'
                    | 'BRL'
                    | 'MXN'
                    | 'ARS'
                    | 'CLP'
                    | 'COP'
                    | 'PEN';
                  readonly minMinor: number;
                  readonly maxMinor?: number;
                  readonly measures?: {
                    readonly frameworkId: string;
                    readonly indicatorId: string;
                    readonly currency?:
                      | 'GBP'
                      | 'EUR'
                      | 'USD'
                      | 'CAD'
                      | 'AUD'
                      | 'NZD'
                      | 'CHF'
                      | 'SEK'
                      | 'NOK'
                      | 'DKK'
                      | 'PLN'
                      | 'CZK'
                      | 'HUF'
                      | 'RON'
                      | 'JPY'
                      | 'KRW'
                      | 'CNY'
                      | 'HKD'
                      | 'SGD'
                      | 'TWD'
                      | 'INR'
                      | 'PKR'
                      | 'BDT'
                      | 'LKR'
                      | 'NPR'
                      | 'MYR'
                      | 'IDR'
                      | 'PHP'
                      | 'THB'
                      | 'VND'
                      | 'AED'
                      | 'SAR'
                      | 'QAR'
                      | 'ILS'
                      | 'TRY'
                      | 'EGP'
                      | 'MAD'
                      | 'NGN'
                      | 'GHS'
                      | 'KES'
                      | 'UGX'
                      | 'TZS'
                      | 'RWF'
                      | 'ETB'
                      | 'ZAR'
                      | 'ZMW'
                      | 'MWK'
                      | 'XOF'
                      | 'XAF'
                      | 'BRL'
                      | 'MXN'
                      | 'ARS'
                      | 'CLP'
                      | 'COP'
                      | 'PEN';
                  };
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'date';
                  readonly earliest?: string;
                  readonly latest?: string;
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'email';
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'phone';
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'url';
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'single_choice';
                  readonly options: readonly { readonly value: string; readonly label: string }[];
                  readonly scale?: true;
                  readonly eligibility?: {
                    readonly stopValues: readonly string[];
                    readonly explanation: string;
                  };
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'dropdown';
                  readonly options: readonly { readonly value: string; readonly label: string }[];
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'multiple_choice';
                  readonly options: readonly { readonly value: string; readonly label: string }[];
                  readonly minSelections?: number;
                  readonly maxSelections?: number;
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'yes_no';
                  readonly eligibility?: {
                    readonly stopWhen: boolean;
                    readonly explanation: string;
                  };
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'uk_address';
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'address';
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'table';
                  readonly rowNoun: string;
                  readonly minRows: number;
                  readonly maxRows: number;
                  readonly columns: readonly (
                    | {
                        readonly id: string;
                        readonly label: string;
                        readonly required: boolean;
                        readonly total: boolean;
                        readonly type: 'short_text';
                        readonly maxCharacters: number;
                      }
                    | {
                        readonly id: string;
                        readonly label: string;
                        readonly required: boolean;
                        readonly total: boolean;
                        readonly type: 'number';
                        readonly wholeNumber: boolean;
                        readonly min?: number;
                        readonly max?: number;
                        readonly mustEqual?: string;
                      }
                    | {
                        readonly id: string;
                        readonly label: string;
                        readonly required: boolean;
                        readonly total: boolean;
                        readonly type: 'currency';
                        readonly currency:
                          | 'GBP'
                          | 'EUR'
                          | 'USD'
                          | 'CAD'
                          | 'AUD'
                          | 'NZD'
                          | 'CHF'
                          | 'SEK'
                          | 'NOK'
                          | 'DKK'
                          | 'PLN'
                          | 'CZK'
                          | 'HUF'
                          | 'RON'
                          | 'JPY'
                          | 'KRW'
                          | 'CNY'
                          | 'HKD'
                          | 'SGD'
                          | 'TWD'
                          | 'INR'
                          | 'PKR'
                          | 'BDT'
                          | 'LKR'
                          | 'NPR'
                          | 'MYR'
                          | 'IDR'
                          | 'PHP'
                          | 'THB'
                          | 'VND'
                          | 'AED'
                          | 'SAR'
                          | 'QAR'
                          | 'ILS'
                          | 'TRY'
                          | 'EGP'
                          | 'MAD'
                          | 'NGN'
                          | 'GHS'
                          | 'KES'
                          | 'UGX'
                          | 'TZS'
                          | 'RWF'
                          | 'ETB'
                          | 'ZAR'
                          | 'ZMW'
                          | 'MWK'
                          | 'XOF'
                          | 'XAF'
                          | 'BRL'
                          | 'MXN'
                          | 'ARS'
                          | 'CLP'
                          | 'COP'
                          | 'PEN';
                        readonly minMinor: number;
                        readonly maxMinor?: number;
                        readonly mustEqual?: string;
                      }
                    | {
                        readonly id: string;
                        readonly label: string;
                        readonly required: boolean;
                        readonly total: boolean;
                        readonly type: 'dropdown';
                        readonly options: readonly {
                          readonly value: string;
                          readonly label: string;
                        }[];
                      }
                  )[];
                }
              | {
                  readonly id: string;
                  readonly label: string;
                  readonly hint?: string;
                  readonly required: boolean;
                  readonly identity: boolean;
                  readonly audiences:
                    'aggregate_only' | readonly ('applicant' | 'staff' | 'reviewer')[];
                  readonly classification?: 'public' | 'internal' | 'personal' | 'special_category';
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                  readonly bankQuestion?: string;
                  readonly savesTo?: {
                    readonly record: 'organisation' | 'person' | 'grant';
                    readonly key: string;
                  };
                  readonly type: 'file';
                  readonly allowedTypes: readonly (
                    | 'application/pdf'
                    | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                    | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                    | 'application/vnd.oasis.opendocument.text'
                    | 'application/vnd.oasis.opendocument.spreadsheet'
                    | 'image/jpeg'
                    | 'image/png'
                  )[];
                  readonly maxBytes: number;
                  readonly maxFiles: number;
                }
              | {
                  readonly id: string;
                  readonly type: 'content';
                  readonly body: string;
                  readonly conditions: readonly (
                    | { readonly field: string; readonly equals: string | boolean }
                    | { readonly field: string; readonly includes: string }
                  )[];
                }
            )[];
          }[];
        };
      };
      readonly notAsked?: readonly string[];
      /** Answers by field id, as staff may see them on the pinned form version. */
      readonly answers: Readonly<
        Record<
          string,
          | string
          | number
          | boolean
          | readonly string[]
          | {
              readonly amountMinor: number;
              readonly currency:
                | 'GBP'
                | 'EUR'
                | 'USD'
                | 'CAD'
                | 'AUD'
                | 'NZD'
                | 'CHF'
                | 'SEK'
                | 'NOK'
                | 'DKK'
                | 'PLN'
                | 'CZK'
                | 'HUF'
                | 'RON'
                | 'JPY'
                | 'KRW'
                | 'CNY'
                | 'HKD'
                | 'SGD'
                | 'TWD'
                | 'INR'
                | 'PKR'
                | 'BDT'
                | 'LKR'
                | 'NPR'
                | 'MYR'
                | 'IDR'
                | 'PHP'
                | 'THB'
                | 'VND'
                | 'AED'
                | 'SAR'
                | 'QAR'
                | 'ILS'
                | 'TRY'
                | 'EGP'
                | 'MAD'
                | 'NGN'
                | 'GHS'
                | 'KES'
                | 'UGX'
                | 'TZS'
                | 'RWF'
                | 'ETB'
                | 'ZAR'
                | 'ZMW'
                | 'MWK'
                | 'XOF'
                | 'XAF'
                | 'BRL'
                | 'MXN'
                | 'ARS'
                | 'CLP'
                | 'COP'
                | 'PEN';
            }
          | {
              readonly line1: string;
              readonly line2?: string;
              readonly town: string;
              readonly county?: string;
              readonly postcode: string;
            }
          | {
              readonly line1: string;
              readonly line2?: string;
              readonly town: string;
              readonly county?: string;
              readonly postcode: string;
              readonly country: string;
            }
          | readonly Readonly<
              Record<
                string,
                | string
                | number
                | {
                    readonly amountMinor: number;
                    readonly currency:
                      | 'GBP'
                      | 'EUR'
                      | 'USD'
                      | 'CAD'
                      | 'AUD'
                      | 'NZD'
                      | 'CHF'
                      | 'SEK'
                      | 'NOK'
                      | 'DKK'
                      | 'PLN'
                      | 'CZK'
                      | 'HUF'
                      | 'RON'
                      | 'JPY'
                      | 'KRW'
                      | 'CNY'
                      | 'HKD'
                      | 'SGD'
                      | 'TWD'
                      | 'INR'
                      | 'PKR'
                      | 'BDT'
                      | 'LKR'
                      | 'NPR'
                      | 'MYR'
                      | 'IDR'
                      | 'PHP'
                      | 'THB'
                      | 'VND'
                      | 'AED'
                      | 'SAR'
                      | 'QAR'
                      | 'ILS'
                      | 'TRY'
                      | 'EGP'
                      | 'MAD'
                      | 'NGN'
                      | 'GHS'
                      | 'KES'
                      | 'UGX'
                      | 'TZS'
                      | 'RWF'
                      | 'ETB'
                      | 'ZAR'
                      | 'ZMW'
                      | 'MWK'
                      | 'XOF'
                      | 'XAF'
                      | 'BRL'
                      | 'MXN'
                      | 'ARS'
                      | 'CLP'
                      | 'COP'
                      | 'PEN';
                  }
                | null
              >
            >[]
          | null
        >
      >;
      readonly answersChangedAt?: string;
      readonly contact: {
        readonly personId: string;
        readonly givenName: string | null;
        readonly familyName: string | null;
        readonly email: string | null;
      };
      readonly sentAlso?: readonly {
        readonly submissionId: string;
        readonly name: string;
        readonly withdrawn: boolean;
      }[];
      readonly sameNumber?: readonly {
        readonly organisationId: string;
        readonly name: string;
        readonly identifier: string;
        readonly submissionId: string | null;
        readonly waitUntil: string | null;
      }[];
      readonly submittedBy?: { readonly membershipId: string; readonly name: string | null } | null;
      readonly feedbackGiven?: string;
      readonly host?: {
        readonly id: string;
        readonly name: string;
        readonly href: string | null;
      } | null;
      readonly organisationSnapshot?: {
        readonly id: string;
        readonly organisationId: string;
        readonly name: string;
        readonly legalForm:
          | 'registered_charity'
          | 'charitable_incorporated_organisation'
          | 'company_limited_by_guarantee'
          | 'community_interest_company'
          | 'community_benefit_society'
          | 'unincorporated_group'
          | 'public_body'
          | 'other';
        readonly registeredAddress: {
          readonly line1: string;
          readonly line2: string | null;
          readonly town: string;
          readonly postcode: string;
          readonly countryCode: string;
        };
        readonly website: string | null;
        readonly identifiers: readonly {
          readonly scheme: string;
          readonly identifier: string;
          readonly verifiedAt: string | null;
        }[];
        readonly takenBy: string;
        readonly takenAt: string;
      } | null;
      readonly currentOrganisation?: {
        readonly name: string;
        readonly legalForm:
          | 'registered_charity'
          | 'charitable_incorporated_organisation'
          | 'company_limited_by_guarantee'
          | 'community_interest_company'
          | 'community_benefit_society'
          | 'unincorporated_group'
          | 'public_body'
          | 'other';
        readonly registeredAddress: {
          readonly line1: string;
          readonly line2: string | null;
          readonly town: string;
          readonly postcode: string;
          readonly countryCode: string;
        };
        readonly website: string | null;
        readonly identifiers: readonly {
          readonly scheme: string;
          readonly identifier: string;
          readonly verifiedAt: string | null;
        }[];
        readonly href: string | null;
      };
      readonly withdrawnAt: string | null;
      readonly eligibilityChecks: readonly {
        readonly outcome: 'eligible' | 'stopped';
        readonly fieldId: string | null;
        readonly checkedAt: string;
      }[];
      readonly history: readonly (
        | { readonly event: 'submitted'; readonly at: string; readonly by: string | null }
        | {
            readonly event: 'stage_changed';
            readonly at: string;
            readonly by: string | null;
            readonly from: { readonly id: string; readonly name: string } | null;
            readonly to: { readonly id: string; readonly name: string };
          }
        | { readonly event: 'withdrawn'; readonly at: string; readonly by: string | null }
        | {
            readonly event: 'sent_back' | 'sent_again' | 'taken_back';
            readonly at: string;
            readonly by: string | null;
          }
      )[];
    };
  };
  /** Add up the payments not yet made, month by month */
  'GET /console/commitments': {
    params: undefined;
    query: { readonly from?: string; readonly months?: string; readonly programme?: string };
    body: undefined;
    answer: {
      readonly currency:
        | 'GBP'
        | 'EUR'
        | 'USD'
        | 'CAD'
        | 'AUD'
        | 'NZD'
        | 'CHF'
        | 'SEK'
        | 'NOK'
        | 'DKK'
        | 'PLN'
        | 'CZK'
        | 'HUF'
        | 'RON'
        | 'JPY'
        | 'KRW'
        | 'CNY'
        | 'HKD'
        | 'SGD'
        | 'TWD'
        | 'INR'
        | 'PKR'
        | 'BDT'
        | 'LKR'
        | 'NPR'
        | 'MYR'
        | 'IDR'
        | 'PHP'
        | 'THB'
        | 'VND'
        | 'AED'
        | 'SAR'
        | 'QAR'
        | 'ILS'
        | 'TRY'
        | 'EGP'
        | 'MAD'
        | 'NGN'
        | 'GHS'
        | 'KES'
        | 'UGX'
        | 'TZS'
        | 'RWF'
        | 'ETB'
        | 'ZAR'
        | 'ZMW'
        | 'MWK'
        | 'XOF'
        | 'XAF'
        | 'BRL'
        | 'MXN'
        | 'ARS'
        | 'CLP'
        | 'COP'
        | 'PEN';
      readonly missingRates: readonly (
        | 'GBP'
        | 'EUR'
        | 'USD'
        | 'CAD'
        | 'AUD'
        | 'NZD'
        | 'CHF'
        | 'SEK'
        | 'NOK'
        | 'DKK'
        | 'PLN'
        | 'CZK'
        | 'HUF'
        | 'RON'
        | 'JPY'
        | 'KRW'
        | 'CNY'
        | 'HKD'
        | 'SGD'
        | 'TWD'
        | 'INR'
        | 'PKR'
        | 'BDT'
        | 'LKR'
        | 'NPR'
        | 'MYR'
        | 'IDR'
        | 'PHP'
        | 'THB'
        | 'VND'
        | 'AED'
        | 'SAR'
        | 'QAR'
        | 'ILS'
        | 'TRY'
        | 'EGP'
        | 'MAD'
        | 'NGN'
        | 'GHS'
        | 'KES'
        | 'UGX'
        | 'TZS'
        | 'RWF'
        | 'ETB'
        | 'ZAR'
        | 'ZMW'
        | 'MWK'
        | 'XOF'
        | 'XAF'
        | 'BRL'
        | 'MXN'
        | 'ARS'
        | 'CLP'
        | 'COP'
        | 'PEN'
      )[];
      readonly months: readonly {
        readonly month: string;
        readonly liabilityMinor: number;
        readonly contingentMinor: number;
        readonly payments: number;
        readonly paidMinor: number;
      }[];
      readonly later: {
        readonly liabilityMinor: number;
        readonly contingentMinor: number;
        readonly payments: number;
      };
      readonly unscheduled: { readonly awards: number; readonly amountMinor: number };
      readonly thisMonth: string;
      readonly carriedForward: {
        readonly yearEnd: string;
        readonly liabilityMinor: number;
        readonly contingentMinor: number;
        readonly payments: number;
      };
    };
  };
  /** Read every progress report not yet accepted, by step of the overdue ladder */
  'GET /console/progress-reports': {
    params: undefined;
    query: {
      readonly step?: 'escalate' | 'overdue' | 'due_soon' | 'to_review' | 'upcoming' | 'accepted';
    };
    body: undefined;
    answer: {
      readonly reports: readonly {
        readonly id: string;
        readonly submissionId: string;
        readonly organisation: { readonly id: string; readonly name: string };
        readonly title: string;
        readonly dueOn: string;
        readonly state: 'due' | 'submitted' | 'returned' | 'accepted';
        readonly step: 'escalate' | 'overdue' | 'due_soon' | 'to_review' | 'upcoming' | 'accepted';
        readonly daysLate: number;
        readonly reminders: number;
        readonly remindedAt: string | null;
      }[];
      readonly counts: Readonly<Record<string, number>>;
    };
  };
  /** List outcomes frameworks by name, archived frameworks last */
  'GET /console/outcome-frameworks': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly frameworks: readonly {
        readonly id: string;
        readonly name: string;
        readonly description: string;
        readonly outcomeCount: number;
        readonly indicatorCount: number;
        readonly version: number;
        readonly archivedAt: string | null;
        readonly updatedAt: string;
      }[];
    };
  };
  /** Read a framework with its outcomes and indicators */
  'GET /console/outcome-frameworks/{frameworkId}': {
    params: { readonly frameworkId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly name: string;
      readonly description: string;
      readonly outcomes: Readonly<
        Record<string, { readonly name: string; readonly description: string }>
      >;
      readonly indicators: Readonly<
        Record<
          string,
          {
            readonly outcomeId: string;
            readonly name: string;
            readonly unit: 'count' | 'people' | 'percentage' | 'money' | 'hours' | 'number';
            readonly unitLabel: string;
            readonly direction: 'increase' | 'decrease';
            readonly aggregation: 'sum' | 'average' | 'latest';
            readonly currency:
              | (
                  | 'GBP'
                  | 'EUR'
                  | 'USD'
                  | 'CAD'
                  | 'AUD'
                  | 'NZD'
                  | 'CHF'
                  | 'SEK'
                  | 'NOK'
                  | 'DKK'
                  | 'PLN'
                  | 'CZK'
                  | 'HUF'
                  | 'RON'
                  | 'JPY'
                  | 'KRW'
                  | 'CNY'
                  | 'HKD'
                  | 'SGD'
                  | 'TWD'
                  | 'INR'
                  | 'PKR'
                  | 'BDT'
                  | 'LKR'
                  | 'NPR'
                  | 'MYR'
                  | 'IDR'
                  | 'PHP'
                  | 'THB'
                  | 'VND'
                  | 'AED'
                  | 'SAR'
                  | 'QAR'
                  | 'ILS'
                  | 'TRY'
                  | 'EGP'
                  | 'MAD'
                  | 'NGN'
                  | 'GHS'
                  | 'KES'
                  | 'UGX'
                  | 'TZS'
                  | 'RWF'
                  | 'ETB'
                  | 'ZAR'
                  | 'ZMW'
                  | 'MWK'
                  | 'XOF'
                  | 'XAF'
                  | 'BRL'
                  | 'MXN'
                  | 'ARS'
                  | 'CLP'
                  | 'COP'
                  | 'PEN'
                )
              | null;
          }
        >
      >;
      readonly version: number;
      readonly archivedAt: string | null;
      readonly createdAt: string;
      readonly updatedAt: string;
    };
  };
  /** Read each indicator's combined results beside its target and baseline */
  'GET /console/outcome-frameworks/{frameworkId}/summary': {
    params: { readonly frameworkId: string };
    query: { readonly programmeId?: string; readonly from?: string; readonly to?: string };
    body: undefined;
    answer: {
      readonly frameworkId: string;
      readonly version: number;
      readonly indicators: readonly {
        readonly indicatorId: string;
        readonly value: number | null;
        readonly resultCount: number;
        readonly latestPeriodEnd: string | null;
        readonly target: number | null;
        readonly towardsTarget: number | null;
        readonly baseline: number | null;
      }[];
    };
  };
  /** List a framework's results, latest period first, a page at a time */
  'GET /console/indicator-results': {
    params: undefined;
    query: {
      readonly frameworkId: string;
      readonly indicatorId?: string;
      readonly programmeId?: string;
      readonly applicationId?: string;
      readonly projectId?: string;
      readonly cursor?: string;
    };
    body: undefined;
    answer: {
      readonly results: readonly {
        readonly id: string;
        readonly frameworkId: string;
        readonly indicatorId: string;
        readonly programmeId: string | null;
        readonly applicationId: string | null;
        readonly reportId: string | null;
        readonly projectId: string | null;
        readonly formId: string | null;
        readonly caseServiceId: string | null;
        readonly periodStart: string;
        readonly periodEnd: string;
        readonly value: number;
        readonly source: 'manual' | 'monitoring_report' | 'project' | 'form' | 'casework';
        readonly recordedAt: string;
        readonly updatedAt: string;
        readonly evidenceCount: number;
        readonly report: string | null;
        readonly form: string | null;
        readonly caseService: string | null;
      }[];
      readonly nextCursor: string | null;
    };
  };
  /** Record a result for an indicator over a period */
  'POST /console/indicator-results': {
    params: undefined;
    query: undefined;
    body: {
      readonly frameworkId: string;
      readonly indicatorId: string;
      readonly programmeId: string | null;
      readonly applicationId?: string | null;
      readonly reportId?: string | null;
      readonly projectId?: string | null;
      readonly periodStart: string;
      readonly periodEnd: string;
      readonly value: number;
      readonly note: string;
      readonly evidence: readonly { readonly fileId: string; readonly caption: string }[];
    };
    answer: {
      readonly id: string;
      readonly frameworkId: string;
      readonly indicatorId: string;
      readonly programmeId: string | null;
      readonly applicationId: string | null;
      readonly reportId: string | null;
      readonly projectId: string | null;
      readonly formId: string | null;
      readonly caseServiceId: string | null;
      readonly periodStart: string;
      readonly periodEnd: string;
      readonly value: number;
      readonly note: string;
      readonly evidence: readonly { readonly fileId: string; readonly caption: string }[];
      readonly source: 'manual' | 'monitoring_report' | 'project' | 'form' | 'casework';
      readonly recordedAt: string;
      readonly updatedAt: string;
    };
  };
  /** Read a result with its note and evidence */
  'GET /console/indicator-results/{resultId}': {
    params: { readonly resultId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly frameworkId: string;
      readonly indicatorId: string;
      readonly programmeId: string | null;
      readonly applicationId: string | null;
      readonly reportId: string | null;
      readonly projectId: string | null;
      readonly formId: string | null;
      readonly caseServiceId: string | null;
      readonly periodStart: string;
      readonly periodEnd: string;
      readonly value: number;
      readonly note: string;
      readonly evidence: readonly { readonly fileId: string; readonly caption: string }[];
      readonly source: 'manual' | 'monitoring_report' | 'project' | 'form' | 'casework';
      readonly recordedAt: string;
      readonly updatedAt: string;
    };
  };
  /** Correct a result's figure, note or evidence */
  'PUT /console/indicator-results/{resultId}': {
    params: { readonly resultId: string };
    query: undefined;
    body: {
      readonly value: number;
      readonly note: string;
      readonly evidence: readonly { readonly fileId: string; readonly caption: string }[];
    };
    answer: {
      readonly id: string;
      readonly frameworkId: string;
      readonly indicatorId: string;
      readonly programmeId: string | null;
      readonly applicationId: string | null;
      readonly reportId: string | null;
      readonly projectId: string | null;
      readonly formId: string | null;
      readonly caseServiceId: string | null;
      readonly periodStart: string;
      readonly periodEnd: string;
      readonly value: number;
      readonly note: string;
      readonly evidence: readonly { readonly fileId: string; readonly caption: string }[];
      readonly source: 'manual' | 'monitoring_report' | 'project' | 'form' | 'casework';
      readonly recordedAt: string;
      readonly updatedAt: string;
    };
  };
  /** Add a learning note to a framework or one of its outcomes */
  'POST /console/learning-notes': {
    params: undefined;
    query: undefined;
    body: {
      readonly frameworkId: string;
      readonly outcomeId: string | null;
      readonly text: string;
    };
    answer: {
      readonly id: string;
      readonly frameworkId: string;
      readonly outcomeId: string | null;
      readonly text: string;
      readonly createdAt: string;
    };
  };
  /** List the figures grantees reported against a framework's indicators, latest first */
  'GET /console/reported-figures': {
    params: undefined;
    query: {
      readonly frameworkId: string;
      readonly state?: 'submitted' | 'queried' | 'accepted' | 'open';
      readonly cursor?: string;
    };
    body: undefined;
    answer: {
      readonly figures: readonly {
        readonly id: string;
        readonly frameworkId: string;
        readonly indicatorId: string;
        readonly applicationId: string;
        readonly programmeId: string;
        readonly reportId: string | null;
        readonly report: string | null;
        readonly periodStart: string;
        readonly periodEnd: string;
        readonly value: number;
        readonly note: string;
        readonly state: 'submitted' | 'queried' | 'accepted';
        readonly question: string;
        readonly resultId: string | null;
        readonly evidence: readonly {
          readonly id: string;
          readonly name: string;
          readonly type:
            | 'application/pdf'
            | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            | 'application/vnd.oasis.opendocument.text'
            | 'application/vnd.oasis.opendocument.spreadsheet'
            | 'image/jpeg'
            | 'image/png'
            | 'text/csv';
          readonly bytes: number;
          readonly uploadedAt: string;
        }[];
        readonly reportedAt: string;
        readonly updatedAt: string;
        readonly grant: string;
        readonly overlaps: readonly {
          readonly periodStart: string;
          readonly periodEnd: string;
          readonly value: number;
          readonly accepted: boolean;
        }[];
      }[];
      readonly counts: {
        readonly submitted: number;
        readonly queried: number;
        readonly accepted: number;
      };
      readonly nextCursor: string | null;
    };
  };
  /** List the figures one grant's grantee reported, across every framework, latest first */
  'GET /console/grant-figures': {
    params: undefined;
    query: { readonly applicationId: string };
    body: undefined;
    answer: {
      readonly figures: readonly {
        readonly id: string;
        readonly frameworkId: string;
        readonly indicatorId: string;
        readonly applicationId: string;
        readonly programmeId: string;
        readonly reportId: string | null;
        readonly report: string | null;
        readonly periodStart: string;
        readonly periodEnd: string;
        readonly value: number;
        readonly note: string;
        readonly state: 'submitted' | 'queried' | 'accepted';
        readonly question: string;
        readonly resultId: string | null;
        readonly reportedAt: string;
        readonly updatedAt: string;
        readonly evidenceCount: number;
        readonly framework: { readonly id: string; readonly name: string };
        readonly indicator: {
          readonly name: string;
          readonly unit: 'count' | 'people' | 'percentage' | 'money' | 'hours' | 'number';
          readonly unitLabel: string;
          readonly currency:
            | (
                | 'GBP'
                | 'EUR'
                | 'USD'
                | 'CAD'
                | 'AUD'
                | 'NZD'
                | 'CHF'
                | 'SEK'
                | 'NOK'
                | 'DKK'
                | 'PLN'
                | 'CZK'
                | 'HUF'
                | 'RON'
                | 'JPY'
                | 'KRW'
                | 'CNY'
                | 'HKD'
                | 'SGD'
                | 'TWD'
                | 'INR'
                | 'PKR'
                | 'BDT'
                | 'LKR'
                | 'NPR'
                | 'MYR'
                | 'IDR'
                | 'PHP'
                | 'THB'
                | 'VND'
                | 'AED'
                | 'SAR'
                | 'QAR'
                | 'ILS'
                | 'TRY'
                | 'EGP'
                | 'MAD'
                | 'NGN'
                | 'GHS'
                | 'KES'
                | 'UGX'
                | 'TZS'
                | 'RWF'
                | 'ETB'
                | 'ZAR'
                | 'ZMW'
                | 'MWK'
                | 'XOF'
                | 'XAF'
                | 'BRL'
                | 'MXN'
                | 'ARS'
                | 'CLP'
                | 'COP'
                | 'PEN'
              )
            | null;
        };
      }[];
    };
  };
  /** Read what one of the charity's own projects achieved against its frameworks */
  'GET /console/project-outcomes': {
    params: undefined;
    query: { readonly projectId: string };
    body: undefined;
    answer: {
      readonly name: string;
      readonly frameworks: readonly {
        readonly id: string;
        readonly name: string;
        readonly archived: boolean;
        readonly indicators: readonly {
          readonly id: string;
          readonly name: string;
          readonly outcome: string;
          readonly unit: 'count' | 'people' | 'percentage' | 'money' | 'hours' | 'number';
          readonly unitLabel: string;
          readonly currency:
            | (
                | 'GBP'
                | 'EUR'
                | 'USD'
                | 'CAD'
                | 'AUD'
                | 'NZD'
                | 'CHF'
                | 'SEK'
                | 'NOK'
                | 'DKK'
                | 'PLN'
                | 'CZK'
                | 'HUF'
                | 'RON'
                | 'JPY'
                | 'KRW'
                | 'CNY'
                | 'HKD'
                | 'SGD'
                | 'TWD'
                | 'INR'
                | 'PKR'
                | 'BDT'
                | 'LKR'
                | 'NPR'
                | 'MYR'
                | 'IDR'
                | 'PHP'
                | 'THB'
                | 'VND'
                | 'AED'
                | 'SAR'
                | 'QAR'
                | 'ILS'
                | 'TRY'
                | 'EGP'
                | 'MAD'
                | 'NGN'
                | 'GHS'
                | 'KES'
                | 'UGX'
                | 'TZS'
                | 'RWF'
                | 'ETB'
                | 'ZAR'
                | 'ZMW'
                | 'MWK'
                | 'XOF'
                | 'XAF'
                | 'BRL'
                | 'MXN'
                | 'ARS'
                | 'CLP'
                | 'COP'
                | 'PEN'
              )
            | null;
          readonly value: number | null;
          readonly resultCount: number;
          readonly latestPeriodEnd: string | null;
        }[];
      }[];
      readonly results: readonly {
        readonly id: string;
        readonly frameworkId: string;
        readonly indicatorId: string;
        readonly periodStart: string;
        readonly periodEnd: string;
        readonly value: number;
        readonly evidenceCount: number;
      }[];
      readonly more: number;
    };
  };
  /** Read an organisation with its lists, external references and timeline summary */
  'GET /console/crm/organisations/{organisationId}': {
    params: { readonly organisationId: string };
    query: undefined;
    body: undefined;
    answer:
      | {
          readonly state: 'current';
          readonly status: 'active' | 'archived';
          /** Personal data. */
          readonly organisation: {
            readonly id: string;
            readonly name: string;
            readonly legalForm:
              | 'registered_charity'
              | 'charitable_incorporated_organisation'
              | 'company_limited_by_guarantee'
              | 'community_interest_company'
              | 'community_benefit_society'
              | 'unincorporated_group'
              | 'public_body'
              | 'other';
            readonly identifiers: readonly {
              readonly scheme: string;
              readonly identifier: string;
              readonly verified: boolean;
              readonly id: string;
              readonly updatedAt: string;
            }[];
            readonly registeredAddress: {
              readonly line1: string;
              readonly line2: string | null;
              readonly town: string;
              readonly postcode: string;
              readonly countryCode: string;
            };
            readonly website: string | null;
            readonly contacts: readonly {
              readonly personId: string;
              readonly givenName: string | null;
              readonly familyName: string | null;
              readonly email: string | null;
              readonly relationshipId: string;
              readonly startsOn: string | null;
            }[];
            readonly updatedAt: string;
            readonly mergedInto?: string;
          };
          readonly lists: readonly { readonly id: string; readonly name: string }[];
          readonly externalReferences: readonly {
            readonly id: string;
            readonly system: 'twenty' | 'salesforce' | 'other' | 'orcid';
            readonly source: string | null;
            readonly externalId: string;
            readonly url: string | null;
            readonly addedAt: string;
          }[];
          readonly timeline: { readonly interactions: number; readonly latestAt: string | null };
        }
      | { readonly state: 'merged'; readonly survivorId: string };
  };
  /** Read a person with their lists, external references and timeline summary */
  'GET /console/crm/people/{personId}': {
    params: { readonly personId: string };
    query: undefined;
    body: undefined;
    answer:
      | {
          readonly state: 'current';
          readonly status: 'active' | 'archived';
          /** Personal data. */
          readonly person: {
            readonly id: string;
            readonly givenName: string | null;
            readonly familyName: string | null;
            readonly email: string | null;
            readonly phone: string | null;
            readonly hasAccount?: boolean;
            readonly organisations: readonly { readonly id: string; readonly name: string }[];
            readonly consents: readonly {
              readonly purpose: string;
              readonly channel: 'email' | 'sms' | 'phone' | 'post';
              readonly state: 'given' | 'withdrawn';
              readonly privacyNoticeVersion: string;
              readonly recordedAt: string;
            }[];
            readonly updatedAt: string;
            readonly mergedInto?: string;
          };
          readonly lists: readonly { readonly id: string; readonly name: string }[];
          readonly externalReferences: readonly {
            readonly id: string;
            readonly system: 'twenty' | 'salesforce' | 'other' | 'orcid';
            readonly source: string | null;
            readonly externalId: string;
            readonly url: string | null;
            readonly addedAt: string;
          }[];
          readonly timeline: { readonly interactions: number; readonly latestAt: string | null };
        }
      | { readonly state: 'merged'; readonly survivorId: string }
      | { readonly state: 'erased' };
  };
  /** Read an organisation's or person's timeline, newest first */
  'GET /console/crm/parties/{partyId}/timeline': {
    params: { readonly partyId: string };
    query: { readonly cursor?: string };
    body: undefined;
    answer: {
      readonly interactions: readonly {
        readonly id: string;
        readonly kind:
          'note' | 'call' | 'meeting' | 'email' | 'application_submitted' | 'decision_released';
        readonly occurredAt: string;
        readonly module:
          | 'platform'
          | 'party'
          | 'grants'
          | 'crm'
          | 'assure'
          | 'forms'
          | 'privacy'
          | 'insight'
          | 'impact'
          | 'finance'
          | 'governance'
          | 'engage'
          | 'connect'
          | 'dca'
          | 'funds'
          | 'people'
          | 'volunteers'
          | 'field'
          | 'finder'
          | 'fundraising'
          | 'cases'
          | 'membership'
          | 'assist'
          | 'atlas'
          | 'passport';
        readonly source: {
          readonly module:
            | 'platform'
            | 'party'
            | 'grants'
            | 'crm'
            | 'assure'
            | 'forms'
            | 'privacy'
            | 'insight'
            | 'impact'
            | 'finance'
            | 'governance'
            | 'engage'
            | 'connect'
            | 'dca'
            | 'funds'
            | 'people'
            | 'volunteers'
            | 'field'
            | 'finder'
            | 'fundraising'
            | 'cases'
            | 'membership'
            | 'assist'
            | 'atlas'
            | 'passport';
          readonly entityType: string;
          readonly entityId: string;
        } | null;
        readonly summary: string | null;
        readonly recordedBy: string | null;
        readonly loggedEmailId: string | null;
        readonly about: {
          readonly applicationId: string;
          readonly title: string;
          readonly outcome: string | null;
        } | null;
      }[];
      readonly nextCursor: string | null;
    };
  };
  /** Record a note, call, meeting or email on a timeline */
  'POST /console/crm/parties/{partyId}/interactions': {
    params: { readonly partyId: string };
    query: undefined;
    body: {
      readonly kind: 'note' | 'call' | 'meeting' | 'email';
      readonly occurredAt: string;
      readonly summary: string;
    };
    answer: {
      readonly id: string;
      readonly kind:
        'note' | 'call' | 'meeting' | 'email' | 'application_submitted' | 'decision_released';
      readonly occurredAt: string;
      readonly module:
        | 'platform'
        | 'party'
        | 'grants'
        | 'crm'
        | 'assure'
        | 'forms'
        | 'privacy'
        | 'insight'
        | 'impact'
        | 'finance'
        | 'governance'
        | 'engage'
        | 'connect'
        | 'dca'
        | 'funds'
        | 'people'
        | 'volunteers'
        | 'field'
        | 'finder'
        | 'fundraising'
        | 'cases'
        | 'membership'
        | 'assist'
        | 'atlas'
        | 'passport';
      readonly source: {
        readonly module:
          | 'platform'
          | 'party'
          | 'grants'
          | 'crm'
          | 'assure'
          | 'forms'
          | 'privacy'
          | 'insight'
          | 'impact'
          | 'finance'
          | 'governance'
          | 'engage'
          | 'connect'
          | 'dca'
          | 'funds'
          | 'people'
          | 'volunteers'
          | 'field'
          | 'finder'
          | 'fundraising'
          | 'cases'
          | 'membership'
          | 'assist'
          | 'atlas'
          | 'passport';
        readonly entityType: string;
        readonly entityId: string;
      } | null;
      readonly summary: string | null;
      readonly recordedBy: string | null;
      readonly loggedEmailId: string | null;
      readonly about: {
        readonly applicationId: string;
        readonly title: string;
        readonly outcome: string | null;
      } | null;
    };
  };
  /** List the records like one about to be added, strongest first */
  'POST /console/crm/new-records/similar': {
    params: undefined;
    query: undefined;
    body:
      | {
          readonly kind: 'organisation';
          readonly input: {
            readonly name: string;
            readonly legalForm:
              | 'registered_charity'
              | 'charitable_incorporated_organisation'
              | 'company_limited_by_guarantee'
              | 'community_interest_company'
              | 'community_benefit_society'
              | 'unincorporated_group'
              | 'public_body'
              | 'other';
            readonly identifiers: readonly {
              readonly scheme: string;
              readonly identifier: string;
            }[];
            readonly registeredAddress: {
              readonly line1: string;
              readonly line2?: string;
              readonly town: string;
              readonly postcode: string;
              readonly countryCode?: string;
            };
            readonly website?: string;
          };
        }
      | {
          readonly kind: 'person';
          readonly input: {
            readonly givenName: string;
            readonly familyName: string;
            readonly phone?: string;
            readonly email: string | null;
          };
        };
    answer: {
      readonly similar: readonly {
        readonly id: string;
        readonly kind: 'organisation' | 'person';
        /** Personal data. */
        readonly label: string;
        readonly signals: readonly (
          | 'verified_identifier'
          | 'claimed_identifier'
          | 'name'
          | 'name_and_postcode'
          | 'email'
          | 'name_and_organisation'
        )[];
      }[];
    };
  };
  /** Add an organisation or a person by hand */
  'POST /console/crm/new-records': {
    params: undefined;
    query: undefined;
    body:
      | {
          readonly kind: 'organisation';
          readonly input: {
            readonly name: string;
            readonly legalForm:
              | 'registered_charity'
              | 'charitable_incorporated_organisation'
              | 'company_limited_by_guarantee'
              | 'community_interest_company'
              | 'community_benefit_society'
              | 'unincorporated_group'
              | 'public_body'
              | 'other';
            readonly identifiers: readonly {
              readonly scheme: string;
              readonly identifier: string;
            }[];
            readonly registeredAddress: {
              readonly line1: string;
              readonly line2?: string;
              readonly town: string;
              readonly postcode: string;
              readonly countryCode?: string;
            };
            readonly website?: string;
          };
        }
      | {
          readonly kind: 'person';
          readonly input: {
            readonly givenName: string;
            readonly familyName: string;
            readonly phone?: string;
            readonly email: string | null;
          };
        };
    answer: { readonly id: string; readonly kind: 'organisation' | 'person' };
  };
  /** List an organisation's or person's external references */
  'GET /console/crm/parties/{partyId}/external-references': {
    params: { readonly partyId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly references: readonly {
        readonly id: string;
        readonly system: 'twenty' | 'salesforce' | 'other' | 'orcid';
        readonly source: string | null;
        readonly externalId: string;
        readonly url: string | null;
        readonly addedAt: string;
      }[];
      readonly sources: readonly string[];
    };
  };
  /** Add the id an organisation or person has in another system */
  'POST /console/crm/parties/{partyId}/external-references': {
    params: { readonly partyId: string };
    query: undefined;
    body: {
      readonly system: 'twenty' | 'salesforce' | 'other' | 'orcid';
      readonly externalId: string;
      readonly source?: string;
      readonly url?: string;
    };
    answer: {
      readonly id: string;
      readonly system: 'twenty' | 'salesforce' | 'other' | 'orcid';
      readonly source: string | null;
      readonly externalId: string;
      readonly url: string | null;
      readonly addedAt: string;
    };
  };
  /** Find the organisation or person that has an id in another system */
  'POST /console/crm/external-references/match': {
    params: undefined;
    query: undefined;
    body: {
      readonly system: 'twenty' | 'salesforce' | 'other' | 'orcid';
      readonly source?: string;
      readonly externalId: string;
    };
    answer: {
      readonly match: { readonly partyId: string; readonly kind: 'organisation' | 'person' } | null;
    };
  };
  /** List the kinds of relationship: Fairfold's and the funder's own */
  'GET /console/crm/relationship-kinds': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly kinds: readonly {
        readonly id: string;
        readonly label: string;
        readonly from: 'person' | 'organisation' | 'any';
        readonly shipped: boolean;
        readonly archived: boolean;
      }[];
    };
  };
  /** List an organisation's or person's relationships, both ways, current first */
  'GET /console/crm/parties/{partyId}/relationships': {
    params: { readonly partyId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly relationships: readonly {
        readonly id: string;
        readonly kind: string;
        readonly kindLabel: string;
        readonly side: 'from' | 'to';
        readonly other: {
          readonly id: string;
          readonly kind: 'person' | 'organisation';
          readonly name: string | null;
        };
        readonly startsOn: string | null;
        readonly endsOn: string | null;
        readonly current: boolean;
        readonly updatedAt: string;
      }[];
    };
  };
  /** Record a relationship from this organisation or person to an organisation */
  'POST /console/crm/parties/{partyId}/relationships': {
    params: { readonly partyId: string };
    query: undefined;
    body: {
      readonly kind:
        | (
            | 'parent_organisation'
            | 'partner'
            | 'alumni'
            | 'staff_member'
            | 'trustee'
            | 'ambassador'
            | 'network_member'
          )
        | string;
      readonly organisationId: string;
      readonly startsOn?: string | null;
      readonly endsOn?: string | null;
    };
    answer: {
      readonly id: string;
      readonly kind: string;
      readonly kindLabel: string;
      readonly side: 'from' | 'to';
      readonly other: {
        readonly id: string;
        readonly kind: 'person' | 'organisation';
        readonly name: string | null;
      };
      readonly startsOn: string | null;
      readonly endsOn: string | null;
      readonly current: boolean;
      readonly updatedAt: string;
    };
  };
  /** Change when a relationship started or ended; ending it keeps it on both records */
  'PUT /console/crm/parties/{partyId}/relationships/{relationshipId}/dates': {
    params: { readonly partyId: string; readonly relationshipId: string };
    query: undefined;
    body: { readonly startsOn: string | null; readonly endsOn: string | null };
    answer: {
      readonly id: string;
      readonly kind: string;
      readonly kindLabel: string;
      readonly side: 'from' | 'to';
      readonly other: {
        readonly id: string;
        readonly kind: 'person' | 'organisation';
        readonly name: string | null;
      };
      readonly startsOn: string | null;
      readonly endsOn: string | null;
      readonly current: boolean;
      readonly updatedAt: string;
    };
  };
  /** List lists by name, archived lists last */
  'GET /console/crm/lists': {
    params: undefined;
    query: { readonly cursor?: string };
    body: undefined;
    answer: {
      readonly lists: readonly {
        readonly id: string;
        readonly name: string;
        readonly description: string | null;
        readonly members: number;
        readonly archivedAt: string | null;
        readonly updatedAt: string;
      }[];
      readonly nextCursor: string | null;
    };
  };
  /** Create a list */
  'POST /console/crm/lists': {
    params: undefined;
    query: undefined;
    body: { readonly name: string; readonly description?: string };
    answer: {
      readonly id: string;
      readonly name: string;
      readonly description: string | null;
      readonly members: number;
      readonly archivedAt: string | null;
      readonly updatedAt: string;
    };
  };
  /** Rename a list or change its description */
  'PATCH /console/crm/lists/{listId}': {
    params: { readonly listId: string };
    query: undefined;
    body: { readonly name?: string; readonly description?: string };
    answer: {
      readonly id: string;
      readonly name: string;
      readonly description: string | null;
      readonly members: number;
      readonly archivedAt: string | null;
      readonly updatedAt: string;
    };
  };
  /** Read a list: its name, description, member count and whether it is archived */
  'GET /console/crm/lists/{listId}': {
    params: { readonly listId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly name: string;
      readonly description: string | null;
      readonly members: number;
      readonly archivedAt: string | null;
      readonly updatedAt: string;
    };
  };
  /** Read a list's members, newest first */
  'GET /console/crm/lists/{listId}/members': {
    params: { readonly listId: string };
    query: { readonly cursor?: string };
    body: undefined;
    answer: {
      readonly members: readonly {
        readonly partyId: string;
        readonly kind: 'organisation' | 'person';
        readonly addedAt: string;
      }[];
      readonly nextCursor: string | null;
    };
  };
  /** Add organisations and people to a list */
  'POST /console/crm/lists/{listId}/members': {
    params: { readonly listId: string };
    query: undefined;
    body: { readonly partyIds: readonly string[] };
    answer: { readonly changed: number; readonly unchanged: number };
  };
  /** Remove organisations and people from a list */
  'POST /console/crm/lists/{listId}/members/removal': {
    params: { readonly listId: string };
    query: undefined;
    body: { readonly partyIds: readonly string[] };
    answer: { readonly changed: number; readonly unchanged: number };
  };
  /** List segments by name, archived segments last */
  'GET /console/crm/segments': {
    params: undefined;
    query: { readonly cursor?: string };
    body: undefined;
    answer: {
      readonly segments: readonly {
        readonly id: string;
        readonly name: string;
        readonly description: string | null;
        readonly version: number;
        readonly archivedAt: string | null;
        readonly updatedAt: string;
      }[];
      readonly nextCursor: string | null;
    };
  };
  /** List mailings, newest first */
  'GET /console/mailings': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly mailings: readonly {
        readonly id: string;
        readonly name: string;
        readonly subject: string;
        readonly audience:
          | (
              | { readonly kind: 'everyone' }
              | { readonly kind: 'list'; readonly id: string }
              | { readonly kind: 'segment'; readonly id: string }
            )
          | null;
        readonly purpose: string | null;
        readonly formId: string | null;
        readonly state: 'draft' | 'queued' | 'sending' | 'sent' | 'cancelled';
        readonly deliveries: {
          readonly pending: number;
          readonly sent: number;
          readonly skipped: number;
          readonly failed: number;
        };
        readonly queuedAt: string | null;
        readonly sendAfter: string | null;
        readonly completedAt: string | null;
        readonly retries: number;
        readonly createdAt: string;
        readonly updatedAt: string;
      }[];
      readonly truncated?: boolean;
    };
  };
  /** List stories, newest first, with how many of the people in each have consent that holds */
  'GET /console/stories': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly stories: readonly {
        readonly id: string;
        readonly title: string;
        readonly state: 'draft' | 'published' | 'withdrawn';
        readonly people: number;
        readonly consenting: number;
        readonly publishedAt: string | null;
        readonly withdrawnAt: string | null;
        readonly withdrawalReason: ('consent_withdrawn' | 'person_gone' | 'staff_decision') | null;
        readonly createdAt: string;
        readonly updatedAt: string;
      }[];
      readonly truncated?: boolean;
    };
  };
  /** List the stories published now, newest first, with their words */
  'GET /console/published-stories': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly stories: readonly {
        readonly id: string;
        readonly title: string;
        readonly body: string;
        readonly publishedAt: string;
      }[];
    };
  };
  /** List events, latest first, with how many people came to each */
  'GET /console/events': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly figures: {
        readonly upcoming: number;
        readonly heldLastYear: number;
        readonly attendedLastYear: number;
        readonly peopleLastYear: number;
        readonly turnoutPercent: number | null;
      };
      readonly events: readonly {
        readonly id: string;
        readonly title: string;
        readonly kind: string;
        readonly startsOn: string;
        readonly endsOn: string | null;
        readonly place: string;
        readonly capacity: number | null;
        readonly programme: { readonly id: string; readonly title: string } | null;
        readonly cancelledAt: string | null;
        readonly counts: {
          readonly invited: number;
          readonly registered: number;
          readonly attended: number;
          readonly spoke: number;
          readonly didNotAttend: number;
          readonly total: number;
        };
        readonly updatedAt: string;
      }[];
      readonly truncated?: boolean;
    };
  };
  /** Make an event */
  'POST /console/events': {
    params: undefined;
    query: undefined;
    body: {
      readonly title: string;
      readonly kind: 'convening' | 'workshop' | 'briefing' | 'webinar' | 'visit' | 'other';
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly description: string;
      readonly capacity: number | null;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
    };
    answer: {
      readonly id: string;
      readonly title: string;
      readonly kind: string;
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly capacity: number | null;
      readonly programme: { readonly id: string; readonly title: string } | null;
      readonly cancelledAt: string | null;
      readonly counts: {
        readonly invited: number;
        readonly registered: number;
        readonly attended: number;
        readonly spoke: number;
        readonly didNotAttend: number;
        readonly total: number;
      };
      readonly updatedAt: string;
      readonly description: string;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
      readonly registrationForm: { readonly id: string; readonly title: string } | null;
      readonly createdAt: string;
      readonly attendees: readonly {
        readonly id: string;
        readonly personId: string;
        readonly personName: string | null;
        readonly current: boolean;
        readonly organisationId: string | null;
        readonly organisationName: string | null;
        readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
        readonly source: 'staff' | 'registration_form';
        readonly updatedAt: string;
      }[];
    };
  };
  /** List the programmes and registration forms an event can link to */
  'GET /console/event-choices': {
    params: undefined;
    query: undefined;
    body: undefined;
    answer: {
      readonly programmes: readonly { readonly id: string; readonly title: string }[];
      readonly registrationForms: readonly { readonly id: string; readonly title: string }[];
    };
  };
  /** Read an event with everyone recorded against it */
  'GET /console/events/{eventId}': {
    params: { readonly eventId: string };
    query: undefined;
    body: undefined;
    answer: {
      readonly id: string;
      readonly title: string;
      readonly kind: string;
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly capacity: number | null;
      readonly programme: { readonly id: string; readonly title: string } | null;
      readonly cancelledAt: string | null;
      readonly counts: {
        readonly invited: number;
        readonly registered: number;
        readonly attended: number;
        readonly spoke: number;
        readonly didNotAttend: number;
        readonly total: number;
      };
      readonly updatedAt: string;
      readonly description: string;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
      readonly registrationForm: { readonly id: string; readonly title: string } | null;
      readonly createdAt: string;
      readonly attendees: readonly {
        readonly id: string;
        readonly personId: string;
        readonly personName: string | null;
        readonly current: boolean;
        readonly organisationId: string | null;
        readonly organisationName: string | null;
        readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
        readonly source: 'staff' | 'registration_form';
        readonly updatedAt: string;
      }[];
    };
  };
  /** Change an event that has not been cancelled */
  'PUT /console/events/{eventId}': {
    params: { readonly eventId: string };
    query: undefined;
    body: {
      readonly title: string;
      readonly kind: 'convening' | 'workshop' | 'briefing' | 'webinar' | 'visit' | 'other';
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly description: string;
      readonly capacity: number | null;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
    };
    answer: {
      readonly id: string;
      readonly title: string;
      readonly kind: string;
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly capacity: number | null;
      readonly programme: { readonly id: string; readonly title: string } | null;
      readonly cancelledAt: string | null;
      readonly counts: {
        readonly invited: number;
        readonly registered: number;
        readonly attended: number;
        readonly spoke: number;
        readonly didNotAttend: number;
        readonly total: number;
      };
      readonly updatedAt: string;
      readonly description: string;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
      readonly registrationForm: { readonly id: string; readonly title: string } | null;
      readonly createdAt: string;
      readonly attendees: readonly {
        readonly id: string;
        readonly personId: string;
        readonly personName: string | null;
        readonly current: boolean;
        readonly organisationId: string | null;
        readonly organisationName: string | null;
        readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
        readonly source: 'staff' | 'registration_form';
        readonly updatedAt: string;
      }[];
    };
  };
  /** Record a person against an event */
  'POST /console/events/{eventId}/attendees': {
    params: { readonly eventId: string };
    query: undefined;
    body: {
      readonly personId: string;
      readonly organisationId: string | null;
      readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
    };
    answer: {
      readonly id: string;
      readonly title: string;
      readonly kind: string;
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly capacity: number | null;
      readonly programme: { readonly id: string; readonly title: string } | null;
      readonly cancelledAt: string | null;
      readonly counts: {
        readonly invited: number;
        readonly registered: number;
        readonly attended: number;
        readonly spoke: number;
        readonly didNotAttend: number;
        readonly total: number;
      };
      readonly updatedAt: string;
      readonly description: string;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
      readonly registrationForm: { readonly id: string; readonly title: string } | null;
      readonly createdAt: string;
      readonly attendees: readonly {
        readonly id: string;
        readonly personId: string;
        readonly personName: string | null;
        readonly current: boolean;
        readonly organisationId: string | null;
        readonly organisationName: string | null;
        readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
        readonly source: 'staff' | 'registration_form';
        readonly updatedAt: string;
      }[];
    };
  };
  /** Change a person's part in an event */
  'PUT /console/events/{eventId}/attendees/{attendeeId}': {
    params: { readonly eventId: string; readonly attendeeId: string };
    query: undefined;
    body: {
      readonly organisationId: string | null;
      readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
    };
    answer: {
      readonly id: string;
      readonly title: string;
      readonly kind: string;
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly place: string;
      readonly capacity: number | null;
      readonly programme: { readonly id: string; readonly title: string } | null;
      readonly cancelledAt: string | null;
      readonly counts: {
        readonly invited: number;
        readonly registered: number;
        readonly attended: number;
        readonly spoke: number;
        readonly didNotAttend: number;
        readonly total: number;
      };
      readonly updatedAt: string;
      readonly description: string;
      readonly programmeId: string | null;
      readonly registrationFormId: string | null;
      readonly registrationForm: { readonly id: string; readonly title: string } | null;
      readonly createdAt: string;
      readonly attendees: readonly {
        readonly id: string;
        readonly personId: string;
        readonly personName: string | null;
        readonly current: boolean;
        readonly organisationId: string | null;
        readonly organisationName: string | null;
        readonly status: 'invited' | 'registered' | 'attended' | 'spoke' | 'did_not_attend';
        readonly source: 'staff' | 'registration_form';
        readonly updatedAt: string;
      }[];
    };
  };
}

/** Every event a webhook may send, by name, with the whole message. */
export interface WebhookEvents {
  /** Sent to a client that may use grants.applications.read */
  'grants.application_submitted.v1': {
    /** The same on every attempt: use it to drop a message you already have. */
    readonly id: string;
    readonly type: 'grants.application_submitted.v1';
    /** Counts up by event, and may skip numbers. */
    readonly sequence: number;
    readonly occurredAt: string;
    readonly data: {
      readonly applicationId: string;
      readonly roundId: string;
      readonly programmeId: string;
      readonly organisationId: string | null;
      readonly applicantPersonId: string;
      readonly route: 'portal' | 'assisted' | 'imported';
      readonly timing: 'on_time' | 'late';
      readonly submittedAt: string;
    };
  };
  /** Sent to a client that may use grants.applications.read */
  'grants.decision_released.v1': {
    /** The same on every attempt: use it to drop a message you already have. */
    readonly id: string;
    readonly type: 'grants.decision_released.v1';
    /** Counts up by event, and may skip numbers. */
    readonly sequence: number;
    readonly occurredAt: string;
    readonly data: {
      readonly decisionId: string;
      readonly applicationId: string;
      readonly roundId: string;
      readonly organisationId: string | null;
      readonly recipientPersonId: string;
      readonly releasedAt: string;
    };
  };
}

/** The routes that change a record, which take an `Idempotency-Key`. No other does. */
export const keyedRoutes: ReadonlySet<string> = new Set([
  'PUT /console/organisations/{organisationId}',
  'PUT /console/people/{personId}',
  'PUT /console/organisations/{organisationId}/fields',
  'PUT /console/people/{personId}/fields',
  'POST /console/organisations/{organisationId}/identifiers',
  'POST /console/organisations/{organisationId}/relationships',
  'PATCH /console/relationships/{relationshipId}',
  'POST /console/indicator-results',
  'PUT /console/indicator-results/{resultId}',
  'POST /console/learning-notes',
  'POST /console/crm/parties/{partyId}/interactions',
  'POST /console/crm/new-records',
  'POST /console/crm/parties/{partyId}/external-references',
  'POST /console/crm/parties/{partyId}/relationships',
  'PUT /console/crm/parties/{partyId}/relationships/{relationshipId}/dates',
  'POST /console/crm/lists',
  'PATCH /console/crm/lists/{listId}',
  'POST /console/crm/lists/{listId}/members',
  'POST /console/crm/lists/{listId}/members/removal',
  'POST /console/events',
  'PUT /console/events/{eventId}',
  'POST /console/events/{eventId}/attendees',
  'PUT /console/events/{eventId}/attendees/{attendeeId}',
]);
