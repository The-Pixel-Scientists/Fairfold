// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The kinds of bank account a payee can be paid to (migration 0322), and the
// checks on what is typed for each. A funder that grants abroad pays to:
//
// - a UK account: sort code and 8-digit account number;
// - an IBAN: most of Europe, the Middle East and parts of Africa and the
//   Caribbean, checked by its length for the country and its check digits;
// - an account outside the IBAN system: an account number, the bank's BIC
//   (SWIFT code) and, where the country uses one, a national bank code such
//   as a US routing number or an Indian IFSC.
//
// Nothing here repeats a typed value in a message.

/** The kinds, with the words the console shows. */
export const bankAccountKinds = {
  uk: 'UK account',
  iban: 'Account with an IBAN',
  international: 'Other account outside the UK',
} as const;

export type BankAccountKind = keyof typeof bankAccountKinds;

/**
 * IBAN lengths by country, from the IBAN registry (ISO 13616). A country
 * missing here is checked by its check digits and the general length alone,
 * so a country that joins the registry later still works.
 */
const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27,
  BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28,
  EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23,
  GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27,
  JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, LY: 25,
  MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18,
  NO: 15, OM: 23, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33,
  SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
}; // prettier-ignore

/** An IBAN as kept: capitals and digits, no spaces. */
export const normaliseIban = (value: string): string => value.replace(/[\s-]/g, '').toUpperCase();

/** The remainder of a long number held as text, after dividing by 97. */
function mod97(digits: string): number {
  let remainder = 0;
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder;
}

/** Whether an IBAN, as typed, has the right shape, length and check digits. */
export function isIban(value: string): boolean {
  const iban = normaliseIban(value);
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const length = IBAN_LENGTHS[iban.slice(0, 2)];
  if (length !== undefined && iban.length !== length) return false;
  const moved = `${iban.slice(4)}${iban.slice(0, 4)}`;
  // Letters count as 10 to 35; the shape check above left nothing but A-Z and 0-9.
  const digits = moved.replace(/[A-Z]/g, (char) => String(char.charCodeAt(0) - 55));
  return mod97(digits) === 1;
}

/** The country an IBAN's bank is in: its first two letters. */
export const ibanCountry = (iban: string): string => normaliseIban(iban).slice(0, 2);

/** A BIC as kept: capitals, no spaces, 8 or 11 characters. */
export const normaliseBic = (value: string): string => value.replace(/\s/g, '').toUpperCase();

/** Bank, country, location and optional branch: AAAA GB 2L (XXX). */
export const isBic = (value: string): boolean =>
  /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(normaliseBic(value));

/** The country a BIC's bank is in: its fifth and sixth letters. */
export const bicCountry = (bic: string): string => normaliseBic(bic).slice(4, 6);

/** An account number outside the UK as kept: capitals and digits, nothing between. */
export const normaliseAccount = (value: string): string =>
  value.replace(/[\s./-]/g, '').toUpperCase();

/** 4 to 34 letters and digits, the longest a bank account identifier runs to. */
export const isInternationalAccount = (value: string): boolean =>
  /^[A-Z0-9]{4,34}$/.test(normaliseAccount(value));

/** A national bank code as kept, such as a routing number or IFSC. */
export const normaliseBankCode = (value: string): string =>
  value.replace(/[\s.-]/g, '').toUpperCase();

/** Up to 15 letters and digits, which covers routing numbers, IFSCs, BSBs and transit numbers. */
export const isBankCode = (value: string): boolean =>
  /^[A-Z0-9]{0,15}$/.test(normaliseBankCode(value));
