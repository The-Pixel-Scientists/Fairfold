# ADR 0068: Community votes, who may vote and a secret ballot

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Some funders hand part of a decision to the people it affects. Residents of
an area, or members of a network, choose between shortlisted projects, and
the funder then makes the awards (#119). Fairfold's rounds so far are decided
by staff, reviewers and panels, all of whom sign in.

Voters are different. There may be thousands of them, most will visit once,
and few will make an account to do it. Some have no email address and will
vote at an event on a tablet that is passed around. So this is the second
write in the product with no session, after public forms
([ADR 0036](0036-anonymous-public-submissions.md)), and it raises two
questions that a form does not: is this person entitled to vote, and only
once; and can anyone find out how they voted?

The two pull against each other. The surest way to stop a second vote is to
write down who cast each one.

Constraints:

- No anonymous request runs with a tenant set
  ([ADR 0019](0019-tenant-addresses-public-pages-and-theming.md)). Public
  reads and writes go through approved definer functions
  ([ADR 0003](0003-query-builder-and-migrations.md)).
- Every state change writes an audit event ([rules 2 to 7](../ARCHITECTURE.md)).
- Nothing awards by itself ([rule 9](../ARCHITECTURE.md)). A decision stays
  private until it is released.
- A table with personal values and no known subject is "unlinked" and has a
  fixed retention of 12 months or less
  ([ADR 0027](0027-erasure-across-modules-and-audit.md)).

## Options considered

How a voter is recognised:

1. **A portal account for each voter.** One verified email address, one
   account, one vote. It reuses everything, and it asks a person to choose a
   password so they can tick a box once. It also keeps an account for
   thousands of people who will never come back.
2. **An open page with a cookie or an address check.** Nobody has to prove
   anything. Clearing the browser gives another vote, and one library's
   shared connection looks like one person.
3. **A key for each voter.** The funder's list, a sign-up or a printed slip
   gives each voter one key, and one key casts one ballot.
4. **An identity service** such as GOV.UK One Login. Strong, not open to most
   funders, and far more than choosing a community garden needs.

How the ballot is kept:

5. **On the voter's own row.** Simple, lets a voter change their mind, and
   tells anyone with access to the table how each person voted.
6. **Apart from the voter, with nothing joining the two.** A ballot cannot be
   changed or withdrawn, because nothing can find it again.
7. **Encrypted, with a published proof** (as in Helios or Belenios). The
   strongest answer to a dishonest operator. It needs keys held by several
   trustees and voters able to check a proof, and nobody we build for asks
   for it.

## Decision

Options 3 and 6.

### Who may vote

Each vote has a register of voters. A person reaches it in one of three ways,
and a funder may use any mix of them:

| Way in | How the person is checked | What is kept |
| --- | --- | --- |
| **The funder's list** | The funder already knows them, and types or uploads names and addresses | Email address, and a name if given |
| **Signing up** | They must receive email at the address, tick the funder's own statement of who may vote, and, if the funder asks, give a postcode in the area | Email address. The postcode is checked and dropped |
| **A printed code** | Somebody at an event or a front desk hands it to them | A hash of the code |

- One address is one voter in a vote. Addresses are compared in lower case
  and without a `+tag`, so `sam+two@…` is `sam@…`.
- This does not prove that one person has one address, and nothing here
  claims it does. The set-up page says so, and says which way in is
  stricter. A funder that needs certainty uses its own list alone.
- Asking to sign up always gets the same answer, whether the address is new,
  already registered or has voted. What differs is in the email, which only
  the address's owner reads.
- An email link carries 32 random bytes. A printed code has 12 characters
  from an alphabet with no lookalikes, which is 60 bits. The database keeps a
  SHA-256 of each and never the key. A slow hash is for guessable secrets, and
  these are not.
- The key is in the link's fragment (`#…`), which a browser does not send in
  a request, so it reaches no access log. The page sends it in a request body.
- Asking for a link again replaces the key, so an old email stops working. A
  voter gets at most one link in two minutes and ten in one vote.

### One vote for each voter

- `grants.vote_mark` holds each voter's id once at most. Casting inserts the
  mark and the ballot in one transaction, so a second attempt, even at the same
  moment, meets that constraint and is refused.
- Only `grants.cast_vote()` can write a mark or a ballot. No app role has
  `INSERT`, `UPDATE` or `DELETE` on either.
- That function checks the ballot too: the choices are options in this vote,
  each is there once, there are no more than allowed, and a shared budget is
  not overspent. A ballot that breaks a rule is refused and the vote is not
  used up. Nothing invalid is ever stored, so there are no spoiled papers.
- The database's clock decides whether voting is open.

### A secret ballot

- A ballot holds its vote and its choices. It has no voter, no time, no
  address, no browser and no way in. The mark holds the voter and no time.
- While voting is open, a row-level policy hides every ballot and every mark
  from the API's role. Staff see how many people have voted, day by day, and
  not who or for what. If both could be read while votes came in, someone
  watching closely could match one to the other.
- The closing time can move later while voting is open. Once it has passed,
  voting is over for good. Otherwise staff could close, look and reopen.
- After closing, staff can see who voted, as they can on the marked register
  of a public election, and the ballots in an order that means nothing.
- A ballot cannot be changed, withdrawn or looked up by the voter. The page
  asks them to check it first, and says so.
- No receipt shows how someone voted, because a receipt is what a person
  leaning on them would ask to see.
- The audit log gets one event for each ballot, `grants.vote.ballot_cast`,
  naming the vote and nothing else. It gives a count that is independent of
  the ballots.

What this does not cover, said plainly in the guide as well:

- **The operator.** Someone with direct access to the database's files or its
  internals can work out which mark and which ballot were written together.
  Secrecy here is from the funder's staff and from other voters.
- **A tiny vote.** If three people vote and all choose the same project,
  everyone knows how each voted. The count warns below ten ballots.
- **Someone at your shoulder.** That is true of any vote away from a polling
  booth.

### Counting

- Staff count once voting has closed. The count is worked out from the stored
  ballots by one published function for each kind of ballot, and saved whole:
  the totals for each option, the number of ballots and marks, who counted it
  and when, and a SHA-256 over the ballots in order.
- Ballots, marks and audit events must agree in number, and the count says
  whether they do.
- Counting again adds a second count beside the first, and never replaces
  one. The same ballots give the same digest and totals.
- **Ballots:** one choice; several, up to a limit; ranked, up to a limit; or a
  shared budget, where a voter picks any projects whose costs fit it. A
  ranked ballot scores by points, a full set for a first choice and one fewer
  for each place after. Points are easy to explain in a hall and suit a vote
  with several winners. Transferable votes are left until a funder asks.
- A tie is shown as a tie. People break it.

### What a vote can and cannot do

- A vote decides nothing. Someone who may record decisions confirms the
  outcome: which projects go forward, with a reason wherever that departs
  from the count. They then record each decision in the usual way, with every
  check that applies to it.
- Results go on the public page only when someone who may release decisions
  publishes them, and only after every applicant on the ballot has had their
  own decision released. Nobody learns from a results page that they were
  turned down.
- Before that, the public page says only that voting has closed.
- What voters read about a project is written for them by staff. It is never
  copied from an application, and each project needs a tick that the
  applicant has agreed to it before voting can be set to open.

### Keeping and removing

- Voters are unlinked personal data. Their rows are deleted 180 days after
  the vote closes, or sooner where a funder sets a shorter period. Marks go
  with them.
- Before then, staff can take one person's name and address off the register
  when asked. The row and its mark stay, so the count still agrees.
- Ballots, counts and the outcome hold nothing personal, and are kept with the
  round.

### The public functions

| Function | What it does |
| --- | --- |
| `grants.public_vote(slug, vote_id, key_hash)` | The page: what the vote is, its projects and which of them have been withdrawn, whether this key may still vote, and results once published |
| `grants.join_vote(slug, vote_id, email, email_key, outward_code, key_hash, request_id)` | Adds a voter, or gives a registered one a new key |
| `grants.cast_vote(slug, vote_id, key_hash, choices, request_id)` | Writes one mark, one ballot, the day's count and the audit event |

Each resolves the tenant from the slug itself, answers every not-found case
with one code, returns no tenant id, and has its own `NOLOGIN` owner holding
only the columns it needs. Requests are limited by client network, set high
enough that a hall full of people on one connection can vote.

## Consequences

- A voter who picks the wrong project cannot put it right. That is the price
  of a ballot nobody can trace, and the review step is there to lower it.
- Lost links are easy to replace, and lost printed codes are not.
- The register is personal data about people who may have no other dealings
  with the funder. The funder's privacy notice has to cover it.
- Two people sharing one email address have one vote between them by email.
  Printed codes are the way round it.
- Later work, if asked for: transferable votes, staff approval of each
  sign-up, and sign-in through an identity service as a fourth way in.
