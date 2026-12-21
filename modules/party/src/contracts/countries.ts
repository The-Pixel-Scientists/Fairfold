// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries an address can be in. The list lives in the domain package,
// so a form's address question checks a country as CRM does (#340).

export {
  countryChoices,
  countryCodes,
  countryName,
  isCountryCode,
  type CountryCode,
} from '@pixel-scientists/domain/platform';
