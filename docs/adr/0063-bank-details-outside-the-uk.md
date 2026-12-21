# ADR 0063: Bank details outside the UK

- **Status:** accepted
- **Date:** 2026-12-19
- **Deciders:** Aaron Gardner
- **Amends:** [ADR 0043](0043-payee-bank-details-and-payment-controls.md)

## Context

ADR 0043 kept UK bank details only: a sort code, an 8-digit account number
and a building society roll number. Since #144 a funder can award and pay in
more than one currency, and funders that grant abroad pay universities,
NGOs and community groups whose accounts have no sort code. Without a way
to hold those accounts, a grant in euros or dollars can be awarded but not
paid through Fairfold, and the payee's details end up in a spreadsheet,
which is what the dual approval and sealing in ADR 0043 exist to prevent.

Banks identify an account abroad in one of two ways:

- **IBAN** (ISO 13616): about 80 countries, most of Europe, the Middle
  East and parts of Africa and the Caribbean. The IBAN carries its own
  country, length and check digits. The bank's BIC is sometimes needed as
  well, depending on the paying bank.
- **Account number and BIC** (SWIFT code), with a national bank code where
  the country uses one: a routing number in the US, an IFSC in India, a BSB
  in Australia, a transit number in Canada.

## Decision

- A version of a payee's bank details has a **kind**: `uk`, `iban` or
  `international`, and the **country** of the bank (ISO 3166-1 alpha-2).
  Existing versions are `uk` in `GB` (migration 0322).
- Every kind keeps the account's identifier in `account_number`, sealed as
  before: the sort code's digits stay in `sort_code` for `uk`, the whole
  IBAN goes in `account_number` for `iban`, and the account number for
  `international`. Deleting the details clears `account_number`, as before,
  and the trigger clears the rest, so the deletion path and its grants do
  not change.
- A national bank code is sealed like the other details (`bank_code`). The
  BIC names a bank, not a payee, so it is kept in the clear, shown on the
  version for approvers, and cleared with the details. The country is kept
  after deletion, for reporting.
- The database holds what each kind needs: a sort code and `GB` for `uk`;
  no sort code or roll number for the others; a BIC for `international`. A
  Confirmation of Payee result is taken for `uk` alone, since it is a UK
  service.
- The server checks an IBAN's shape, its length for the country (from the
  IBAN registry, with unknown countries checked by shape and check digits
  alone, so a country that joins later still works) and its mod-97 check
  digits; a BIC's shape; and that an account abroad's country is on the
  platform's list. Messages never repeat what was typed.
- The reused-details fingerprint keeps its UK formula, so existing
  fingerprints still match. An IBAN hashes with `IBAN` where the sort code
  goes, and an account abroad with its BIC's bank and country part and its
  bank code; no sort code, being digits, can equal either.
- The payment file keeps its first eight columns and their order, so a bank
  mapping made before this still works, and adds `account_kind`,
  `bank_country`, `iban`, `bic` and `bank_code` after them.
- `iban` joins the redacting logger's sensitive phrases.

## Consequences

- A funder can pay a grantee abroad with the same dual approval, step-up,
  cooling-off period, sealing, reveal audit and reused-details check as a UK
  payee.
- Confirmation of Payee is not available abroad. Approvers still verify
  each change by a channel already on record (ADR 0043).
- A payment run still pays one currency (#144). A bank that wants
  international payments in its own bulk format maps the CSV, as it does
  for UK payments today; Fairfold does not write SWIFT MT101 or ISO 20022
  pain.001 files yet.
- Some banks also ask for the payee's address and the bank's name and
  address for a SWIFT payment. Those are not held on the version; the
  payee's address is on its CRM record.
- Rolling migration 0322 back refuses while any non-UK details are kept.
