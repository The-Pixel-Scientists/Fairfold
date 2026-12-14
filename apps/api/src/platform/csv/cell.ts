// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One CSV cell as RFC 4180 text, safe to open in a spreadsheet. The rule
// lives in the domain package, so a list the console downloads escapes
// cells exactly as a server export does.

export { csvCell, type CsvCell } from '@pixel-scientists/domain/platform';
