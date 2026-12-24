// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a history file's cells (#215): dates written the way the earlier
// system wrote them, amounts with or without a currency sign and thousands
// separators, as every import reads them (ADR 0067), and references. Shared
// by the browser, which shows a sample of what it read, and the API, which
// decides.

export {
  dateOrders,
  readAmount,
  readDate,
  type DateOrder,
} from '@pixel-scientists/domain/platform';

/** A reference from the earlier system, as an application's external reference takes it. */
export const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

/** An email address, loosely: the CRM decides whether a person has it. */
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
