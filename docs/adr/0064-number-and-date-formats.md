# ADR 0064: Number and date formats

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Every number, amount, date and time was written the British way, with
`'en-GB'` typed into more than 150 files. A funder in Germany reads `1,250`
as one and a quarter, and types `1.250,50` for an amount that a British form
refuses or, worse, misreads. Issue #217 asks for the format to be a choice.

This is about formats, not translation. The interface is written in English
and a translated interface is a separate piece of work.

## Decision

- A **format is a country**, stored as a language tag such as `en-GB`,
  `de-DE` or `de-CH`. The tag is checked against a list in
  `packages/domain/src/platform/formats.ts`. The database checks its shape
  alone, so adding a country needs no migration.
- The **organisation** has one (`app.tenant.formats`, British unless changed).
  A **member** can have their own (`app.membership.formats`, null to follow
  the organisation). A member's choice belongs to their membership, so
  somebody who works with two funders can have two.
- **One module writes them all.** `formatNumber`, `formatMoney`, `formatDay`,
  `momentWords`, `numberFormatOf` and `dateFormatOf` write; `plainNumber` and
  `plainAmount` read what a person typed. A lint rule refuses `'en-GB'`,
  `Intl.NumberFormat` and `toLocaleString` anywhere else.
- **Month names stay English**, because they sit inside English sentences.
  The country decides the marks in a number, the place of a currency sign,
  the order of a date in figures and the 12 or 24 hour clock.
- **In a browser** the country is set once, when the session or the funder's
  public details arrive, and the helpers use it.
- **On a server** the country is always passed. Requests from many funders
  share one process, so setting it there throws. `funderFormats(tx)` reads
  the funder's under row-level security.
- **Emails and documents use the organisation's choice**, never a member's. A
  board pack must read the same whoever made it.
- **It also says where the organisation is.** A new address starts in that
  country, and lists of countries put it first (`homeCountry()`).
- **Typed amounts are read by the country's marks, and refused when unclear.**
  `1250.50` in a country that writes `1.250,50` is an error to correct, never
  a guess.

## What keeps one fixed format

- CSV exports, the 360Giving file, the warehouse, the payment and ledger
  files, webhooks and the API. Other software reads them.
- The audit log's stored values, which are ISO dates and minor units. The
  screen formats them.
- Account emails, such as a password reset. They are sent before anyone has
  chosen anything, and hold no amounts.
- A few refusals the server words itself. The screens check the same rules
  first and word them in the chosen format.

## Consequences

- A new screen gets the right format by calling the shared helpers, and the
  lint rule catches one that does not.
- Changing the format redraws a page and does not touch any stored value.
- A new country is one line in the list and a row in its test.
- `GET /public/tenants/:slug` now returns the funder's format, which is
  public by nature: it is visible on every public page.

## Alternatives considered

- **Follow the browser's language.** No setting to make, but two people
  looking at one grant would see different figures without knowing why, and
  many browsers in Europe are set to American English.
- **Separate settings for the date order, clock and decimal mark.** More
  freedom, and many combinations that no country uses.
