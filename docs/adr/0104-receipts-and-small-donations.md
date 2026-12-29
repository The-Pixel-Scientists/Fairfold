# ADR 0104: Receipts by email, and claims on small donations

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner
- **Builds on:** [ADR 0075](0075-supporters-gifts-and-gift-aid.md) and
  [ADR 0103](0103-payments-coming-in.md)

## Context

Payments now come in by themselves ([ADR 0103](0103-payments-coming-in.md)), but a
donor heard nothing until somebody wrote a thank-you. Some services send a receipt
of their own and some do not.

A charity that collects cash can also claim on small donations with no
declaration, under HMRC's Gift Aid Small Donations Scheme. The gifts, the paying-in
slips and the Gift Aid claims it is worked out from are all in Fundraising
already. Doing it in a spreadsheet beside them risks claiming on a donation twice.

HMRC's limits, as we understand them, are donations of £30 or less in cash or by
contactless card, banked in the United Kingdom, up to £8,000 in a tax year, no more
than ten times the gifts Gift Aid is claimed on in that year, and claimed within two
years of its end. We could not open HMRC's own page and took these from summaries.

## Options considered

For receipts:

1. **A receipt for every gift, always.** Donors whose payment service sends one
   would get two, and connecting an account would write to everybody in it.
2. **A second kind of message, with its own table and job.** It would repeat what
   the thank-you letter does already: wording, address, sending and failure.
3. **A letter that is for one gift**, sent only where the charity switched it on.

For small donations:

4. **A separate register of small claims.** HMRC takes both on one claim, and the
   limit depends on the Gift Aid claimed in the same year.
5. **Lines on the same claim.**

## Decision

Options 3 (migration 0506) and 5 (migration 0507).

### Receipts

- Each payment service has a switch, and so does each file taken in. All are off
  to begin with.
- One is written as the gift is recorded, by a person or by Fairfold, and goes with
  the job that sends thank-you letters. The gift's page says whether it went.
- A letter names the gift it is a receipt for, and the database allows one for each
  gift.
- None is written where the payment is more than 30 days old, so a first read of
  an account's history writes to nobody. None goes to an organisation, a gift with
  no donor, somebody we cannot email, a practice payment, a payment that was matched
  to a gift recorded by hand, or the smaller gift left after part was refunded.
- The wording is Fairfold's own until the charity chooses one of its letters, which
  has to have the gifts and the organisation's name in it.
- A receipt leaves the gift on the list to thank, unless the charity says that its
  receipt is the thank-you.

### Small donations

- The charity switches it on, and says which ways of giving are cash or
  contactless. It also says which hold many people's donations, such as a tin,
  because one of those can come to more than £30.
- A gift counts if it is in pounds, has been paid in, is covered by no declaration,
  gave the donor nothing back, and is not a legacy or from an organisation. A
  contactless gift that reaches the bank by itself needs no paying-in.
- For each tax year still open, a page shows what counts, both limits, what has been
  claimed on and what can still be. The person making a claim chooses the years to
  put on it.
- The claim keeps a line for each donation it covers, with the amount, because the
  limit can fall in the middle of a tin. A donation is claimed on up to its amount
  and no further, whatever claims it is spread over.
- A claim can hold small donations alone. It is sent, paid and stepped back like any
  other. Until it is sent, the choice can be changed.
- When a donation claimed on is taken out, the next claim gives its tax back.
- HMRC asks only for a total for each year, so the lines are not in the file for its
  spreadsheet. The claim's page says what to enter.

## Consequences

- **Community buildings are out of scope.** Donations collected in one have a limit
  of their own and need the services held there counted, which nothing in
  Fundraising records. The guide and the page say so.
- Somebody should read HMRC's page against these limits before a charity relies on
  them.
- HMRC refuses the scheme to a charity with a recent penalty on a Gift Aid claim.
  Fairfold does not know, so the page tells the reader to check.
- If a gift that Gift Aid was claimed on is paid back after its year's small
  donations were claimed, ten times what is left can be less than was claimed. The
  page then offers nothing more for that year, and does not work out what to give
  back.
- Undoing a paying-in after its donations were claimed on is allowed, and the claim
  keeps its lines.
- Where small donations are on, the list of gifts to pay in goes back to the oldest
  tax year still open, and no longer stops at six months.
- Gifts recorded by hand get no receipt. The person recording one is likely to be
  thanking the donor too.
