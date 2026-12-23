# Changelog

## Unreleased

### Added

- Due Diligence can ask which payees share an account. The answer names two
  payees and a time, compared by fingerprint with nothing unsealed (#396).
- Subject access exports include a payee's bank details versions, their
  approvals and checks, the payments asked for them and the run items that
  paid them. Sealed values show only that they are held.
- Erasing a payee deletes every set of their bank details that no payment
  used. Details a payment went to are kept with the payment.
