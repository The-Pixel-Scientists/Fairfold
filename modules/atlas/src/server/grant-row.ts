// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A published grant as the loader keeps it (ADR 0086). Publishers fill
// 360Giving's fields in unevenly, so each is read as it comes, trimmed and
// cut to length, and only a grant with no id, funder, date or amount is left
// out, with the reason. A grant to an individual loses its title, description
// and recipient here, before anything is stored, whatever the file said. A
// recipient's postcode finds its region and goes no further.

import { currencyOf, isCurrency, minorDigitsOf } from '@pixel-scientists/domain/platform';

import { nameKey, recipientNumbers, type LeftOutReason } from '../contracts/index.ts';
import { placeOf, type PlaceGiven } from './places.ts';

/** The columns atlas.add_open_grants() reads. */
export interface GrantRow {
  readonly grant_ref: string;
  readonly funder_ref: string;
  readonly funder_name: string;
  readonly recipient_kind: 'organisation' | 'individual';
  readonly recipient_name: string | null;
  readonly recipient_ref: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly programme: string | null;
  readonly subjects: string | null;
  readonly currency: string;
  readonly amount_minor: number;
  readonly awarded_on: string;
  readonly region_code: string | null;
  readonly place_name: string | null;
  readonly place_key: string | null;
  readonly placed_by: 'delivery' | 'recipient' | null;
  readonly licence: string | null;
  readonly licence_url: string | null;
  readonly publisher: string | null;
  /** What the recipient is matched to an organisation's record by (ADR 0132). */
  readonly recipient_charity: string | null;
  readonly recipient_company: string | null;
  readonly recipient_key: string | null;
}

type Fields = Readonly<Record<string, unknown>>;

const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};

const list = (value: unknown): readonly Fields[] =>
  Array.isArray(value) ? value.map(fields) : value === undefined ? [] : [fields(value)];

/** One tidy line of up to `max` characters, or null for nothing worth keeping. */
function line(value: unknown, max: number): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .replace(/\p{Cs}/gu, '')
    .trim();
  if (text === '') return null;
  // Whole characters, so that a cut never leaves half of one.
  return Array.from(text).slice(0, max).join('').trimEnd();
}

const given = (value: unknown, max = 200) => line(value, max) ?? undefined;

/** The enriched name GrantNav adds where it knows a region. It says "Undetermined" where not. */
const known = (value: unknown) => {
  const name = given(value);
  return name === 'Undetermined' ? undefined : name;
};

/** Only two letters say which country for certain. A nation's own code is read as a code. */
const countryIn = (value: unknown) => {
  const country = given(value);
  return country !== undefined && /^[A-Za-z]{2}$/.test(country) ? country : undefined;
};

const placesIn = (value: unknown): readonly PlaceGiven[] =>
  list(value)
    .map((place) => ({
      name: given(place['name']),
      code: given(place['geoCode']),
      country:
        countryIn(place['countryCode']) ??
        countryIn(place['geoCodeType'] === 'CTRY' ? place['geoCode'] : undefined),
    }))
    .filter((place) => Object.values(place).some((part) => part !== undefined));

function placed(grant: Fields, recipient: Fields) {
  const extra = fields(grant['additional_data']);
  const delivery = placesIn(grant['beneficiaryLocation']);
  if (delivery.length > 0) {
    const place = placeOf(delivery);
    const region = known(extra['GNBeneficiaryRegionName']);
    if (place.region !== null || region === undefined) return { ...place, by: 'delivery' as const };
    const named = placeOf([{ name: region }]);
    return {
      ...(named.region === null ? place : { ...named, name: place.name }),
      by: 'delivery' as const,
    };
  }
  const based = [
    ...placesIn(recipient['location']),
    {
      postcode: given(recipient['postalCode'], 20),
      country: countryIn(recipient['addressCountry']),
    },
    { name: known(extra['recipientRegionName']) },
  ];
  // The first of these that can be placed, or the first that gives a key.
  let kept: ReturnType<typeof placeOf> | undefined;
  for (const place of based) {
    const found = placeOf([place]);
    if (found.region !== null)
      return { ...found, name: found.name ?? kept?.name ?? null, by: 'recipient' as const };
    if (kept === undefined && (found.key !== null || found.name !== null)) kept = found;
  }
  return {
    region: null,
    name: kept?.name ?? null,
    key: kept?.key ?? null,
    by: 'recipient' as const,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}/;

function awardDay(value: unknown): string | null {
  const day = typeof value === 'string' ? DAY.exec(value.trim())?.[0] : undefined;
  if (day === undefined || day < '1900-01-01' || day > '2199-12-31') return null;
  const read = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(read.getTime()) && read.toISOString().startsWith(day) ? day : null;
}

/**
 * An amount as a file of text writes it. A comma only ever sets off
 * thousands: "12,50" is twelve and a half where a comma is the decimal point,
 * and is not read as 1,250.
 */
const AMOUNT = /^-?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/;

function amountMinor(value: unknown, currency: string): number | null {
  const amount =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && AMOUNT.test(value.trim())
        ? Number(value.replaceAll(',', ''))
        : Number.NaN;
  const minor = Math.round(amount * 10 ** minorDigitsOf(currencyOf(currency)));
  return Number.isSafeInteger(minor) && minor >= 0 ? minor : null;
}

const webAddress = (value: unknown): string | null => {
  const text = line(value, 500);
  return text !== null && /^https?:\/\/\S+$/.test(text) ? text : null;
};

export type ReadGrant =
  | { readonly row: GrantRow; readonly leftOut?: never }
  | { readonly leftOut: LeftOutReason; readonly row?: never };

export function grantRow(item: unknown, since?: string): ReadGrant {
  const grant = fields(item);
  const reference = line(grant['id'], 200);
  if (reference === null) return { leftOut: 'no_id' };
  const funder = list(grant['fundingOrganization'])[0] ?? {};
  const funderName = line(funder['name'], 300);
  if (funderName === null) return { leftOut: 'no_funder' };
  const day = awardDay(grant['awardDate']);
  if (day === null) return { leftOut: 'no_date' };
  if (since !== undefined && day < since) return { leftOut: 'too_old' };
  const currency = (line(grant['currency'], 3) ?? '').toUpperCase();
  const amount = isCurrency(currency) ? amountMinor(grant['amountAwarded'], currency) : null;
  if (amount === null) return { leftOut: 'no_amount' };

  const toIndividual = list(grant['recipientIndividual']).length > 0;
  const recipient = toIndividual ? {} : (list(grant['recipientOrganization'])[0] ?? {});
  const place = placed(grant, recipient);
  const subjects = [
    ...new Set(
      list(grant['classifications'])
        .map((subject) => line(subject['title'], 100))
        .filter((title) => title !== null),
    ),
  ].join('; ');
  const recipientName = line(recipient['name'], 300);
  const recipientRef = line(recipient['id'], 200);
  const numbers = recipientNumbers({
    ref: recipientRef,
    charityNumber: line(recipient['charityNumber'], 50),
    companyNumber: line(recipient['companyNumber'], 50),
  });
  const metadata = fields(fields(grant['additional_data'])['metadata']);
  return {
    row: {
      grant_ref: reference,
      funder_ref:
        line(funder['id'], 200) ?? line(`name:${funderName.toLowerCase()}`, 200) ?? funderName,
      funder_name: funderName,
      recipient_kind: toIndividual ? 'individual' : 'organisation',
      recipient_name: recipientName,
      recipient_ref: recipientRef,
      title: toIndividual ? null : line(grant['title'], 300),
      description: toIndividual ? null : line(grant['description'], 1000),
      programme: line(list(grant['grantProgramme'])[0]?.['title'], 300),
      subjects: line(subjects, 500),
      currency,
      amount_minor: amount,
      awarded_on: day,
      region_code: place.region,
      place_name: line(place.name, 200),
      place_key: line(place.key, 200),
      placed_by: place.region === null ? null : place.by,
      licence: line(metadata['source_license_name'], 200),
      licence_url: webAddress(metadata['source_license']),
      publisher: line(metadata['publisher_name'], 300),
      recipient_charity: numbers.charity,
      recipient_company: numbers.company,
      recipient_key: recipientName === null ? null : nameKey(recipientName),
    },
  };
}
