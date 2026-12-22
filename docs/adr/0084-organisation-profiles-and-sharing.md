# ADR 0084: Organisation profiles and how they are shared

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Organisation Profile (`passport`, issue #364) lets a charity give its
details, people, policies, accounts and bank evidence once, and reuse them
each time it applies. The charity decides what each funder sees, approves
each share and can stop later ones. A funder keeps the copy it was given, so
a later edit never changes a decided record.

A profile belongs to the charity and not to any funder. Every table in
Fairfold belongs to one tenant ([architecture rule 2](../ARCHITECTURE.md)),
and today a charity exists only inside a funder's tenant, as an organisation
in that funder's records.

Constraints:

- Rule 2: every tenant table has `tenant_id` and row-level security, and an
  exception needs its own guards.
- [ADR 0003](0003-query-builder-and-migrations.md) lists the only sources a
  tenant id may come from. A request serves one tenant.
- A share holds people's names, so subject access and erasure must reach it
  in each tenant that holds it.
- Full bank details have one home, Payments, with its own sealing key and
  controls ([ADR 0043](0043-payee-bank-details-and-payment-controls.md)).
- Bid Manager (issue #366) is for the same charities and reads the profile.
- It must work inside one install. Sharing between installs is not needed yet.

## Options considered

Whose rows a profile is:

1. **The funder's.** Keep the profile on the organisation in each funder's
   tenant. Nothing new, but the charity would keep one profile per funder,
   which is the problem the tool exists to solve.
2. **Nobody's: a schema outside tenants,** with policies on who may act for
   an organisation. One profile per charity, but it needs a second kind of
   isolation, a second set of permissions and an exception to rule 2 for the
   most personal data in the tool.
3. **The charity's own tenant.** The charity has a workspace of its own, as a
   funder does, and the profile is ordinary tenant data in it. Sharing is the
   one thing that crosses.

How a share crosses:

4. **A request that acts in two tenants.** Every guard assumes one tenant per
   transaction, so this weakens all of them.
5. **An API between tenants,** with a client and a token for each pair. Heavy
   to set up for a small charity, and the funder would hold a standing key.
6. **Approved definer functions** that copy one approved share into the
   funder's tenant, and do nothing else. The pattern
   [ADR 0019](0019-tenant-addresses-public-pages-and-theming.md) set.

How a charity and a funder find each other:

7. **By name or registration number.** Easy to type, but it lets anyone
   claim to be a charity, and tells a charity's rivals who is applying.
8. **A one-time code the funder's tenant makes,** which the charity enters.
   The code proves the funder asked, and says what for.

## Decision

Options 3, 6 and 8.

### A profile is tenant data in the charity's own workspace

- A charity that keeps a profile has a tenant, made by the operator as any
  tenant is. The profile, its people, documents, yearly figures and shares
  are ordinary tenant tables in the `passport` schema, with no exception to
  rule 2. There is one profile in each tenant.
- People in the profile are people in the charity's own shared record
  (`party.person`), so names have one home and erasure reaches them.
- The kinds of document, the names of people's roles and any extra details
  are the charity's own words, with defaults it can change.
- Bank evidence is the name on the account, the bank's name, the last four
  digits and a document such as a statement. The full sort code and account
  number are never held in a profile and never shared. A funder that pays
  the charity takes them through Payments, whose controls stay the only way
  in.

### A funder asks, and the charity answers

1. The funder's tenant makes a request (`passport.profile_request`). It says
   what the request is for, which sections and kinds of document it wants,
   and when it closes. A member of staff makes one for an organisation, or an
   applicant makes one from their own application in the portal, where the
   funder offers a set of questions there. One set at a time is offered. A
   code is made in a step of its own, so a lost one is replaced without a
   second request. Fairfold shows it once and stores only its SHA-256 hash.
2. A member of the charity's workspace enters the code. Fairfold shows the
   funder's name and what it asks for, and saves the request as a share
   waiting for a decision.
3. A member with `passport.shares.approve` chooses what goes, sees exactly
   what the funder will receive, and approves. Approving asks for a recent
   sign-in. Nothing is ever sent without that person (rule 9).
4. The approved content is fixed in the charity's own record of the share
   and copied into the funder's tenant (`passport.received_profile`). The
   funder's copy has no update path: the database refuses a change to its
   content.
5. Once a funder has had one share, its staff can ask for a newer copy
   without a code. That arrives as another share waiting for a decision. The
   charity can stop a funder at any time, and later requests from it are
   refused. What it already holds stays with it, and the screens say so
   before anyone approves.

### The functions that cross

Each has its own `NOLOGIN` owner (ADR 0023), with rights on the columns named
and policies that serve no other role. Each checks that both tenants are
active and have the tool on. None takes a tenant id from its caller. A row
that must name the other tenant holds its id with no foreign key, so neither
tenant's rows hold the other's in place, and no app role can read
`received_profile.source_tenant_id`.

| Function                                 | Runs in                               | Does                                                                                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `passport.open_request(token_hash)`      | The charity's tenant, as `app_api`    | Returns the open request the hash names: the funder's name, what it is for, what it asks and when it closes. Nothing for a closed, used or unknown code.                                                                                               |
| `passport.deliver_share(share_id)`       | The charity's tenant, as `app_api`    | For an approved share of the calling tenant, adds the received profile, its people and its documents to the tenant whose request it answers, and closes the request. For a refused one it only closes the request, and says nothing of why. Once only. |
| `passport.copy_shared_file(document_id)` | The charity's tenant, as `app_worker` | Adds the file row for one document of a delivered share to the funder's tenant, with the hash and size of the clean original, and returns the key to store it under.                                                                                   |
| `passport.ask_again(request_id)`         | The funder's tenant, as `app_api`     | For a new request that follows a received profile, adds a share waiting for a decision to the charity's tenant, where the charity still allows that funder to ask. Says when it does not.                                                              |

A code has 100 bits of randomness, works for 14 days unless the funder sets a
shorter time, and is used once. Guessing is limited per member, as sign-in
is.

### Files

A shared document is copied, not linked, so the charity can replace or erase
its own without changing the funder's. The worker reads the clean original in
the charity's tenant, checks its hash, asks `copy_shared_file()` for a row and
a key in the funder's tenant, and stores the bytes under that key, in one
transaction. No code opens a transaction in a second tenant, so ADR 0003's
list of tenant sources does not change.

### Each side answers for its own copy

The charity and the funder are separate controllers. Erasing a person in the
charity's workspace clears them from the profile, and from its own record of
what it shared. It does not reach the funder's copy, which the funder holds
for its own decisions, under its own retention. In the funder's tenant the
people in a received profile are names until a member links one to a person
on record, as registry officers are
([ADR 0031](0031-registry-lookups-and-sanctions-data.md)). From then on
subject access and erasure reach that row. A funder that erases the
organisation itself clears the contact details, bank details, extra answers
and every name from its copy, matched or not, and cancels a request that has
not been answered. The guide tells each side what it must answer for.

## Consequences

- No exception to rule 2 is needed. The crossing is four functions, each read
  line by line, with a test that a tenant cannot reach another's rows through
  any of them.
- A charity needs a workspace before it can use the tool, and only the
  operator can make one. A sign-up page for charities would need limits on
  abuse and its own ADR.
- A funder and a charity must be on the same install. Sharing between
  installs can later carry the same request and the same fixed content over
  an API, with nothing in these tables to change.
- The roles script gains four owners and a version.
- The warehouse gets counts, dates and statuses of shares and documents, and
  never what a profile says.

## Dependency check

No dependency is added.
