# ADR 0067: Bringing data in from another system

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner
- **Amends:** [ADR 0025](0025-party-matching-merge-and-search.md) (an import
  only added records), [ADR 0008](0008-standalone-or-twenty.md) (what a
  reference in another system names)

## Context

A funder that takes up Fairfold already has its organisations, people, grants
and payments somewhere else, and often runs both systems side by side for
months. Until now there were two imports with nothing in common. CRM could add
organisations and people from a file, and a second file added them again or
skipped them. Grants could load past applications and payments once. In both,
someone matched the columns by hand every time.

Issue #387 asks for one place to bring data in: a matching that is kept, a trial
run, later files that update what the first one made, and a list of every import.

These do not move:

- a member of staff confirms every import, after seeing what it would do;
- a value from a file never reaches a log, an audit event or an error;
- an import makes nobody a contact, merges nobody and sends nothing.

## Decision

### No importer is made for a product

- A funder names its own systems, such as "Old grants database". Fairfold has no
  list of products and no code that knows one's export.
- Any system that can export a CSV file will do. What is particular to a system
  is its column headings and its words for things, and a matching holds both.

### A system, and a record's reference in it

- `app.import_source` holds the names, up to 50 for each funder. One that a
  record, an import or a matching uses can be renamed and cannot be removed.
- `crm.external_reference` can say which of them a reference belongs to. Two
  systems may both have a record 1042.
- A row whose reference is already on a record **is** that record, whatever else
  has changed. A row with no such reference goes through party's duplicate check
  as before, and staff choose: leave it out, add it, or update the record it
  looks like, which also gives that record the reference.

### A matching

- `app.import_matching` holds, under a name, which heading fills which field, what
  the file's own words mean ("Reg. charity" is a registered charity), what a
  blank stands for, and which way round its dates are. It never holds a row.
- It names headings, not column numbers, so a file with its columns in another
  order still fits. The matching that fits a file and names the most of its
  columns is offered first.
- Saving under a name already used replaces that matching.

### What a later file may change

- A blank cell leaves the record as it is. A file cannot clear a value.
- The file can change an organisation's name, legal form, address and website,
  a person's name and phone number, and the funder's own fields. It can add a
  registered number the organisation has none of.
- It never changes a person's email address, which may be how they sign in, or a
  registered number that is already there. The trial run says so on the row.
- The trial run keeps a digest of each record it compared. If the record has
  changed by the time someone confirms, the row is left alone and counted, so an
  import cannot write over work done in between.
- **Grants history never changes what it loaded.** A row whose reference is
  already here is compared and left. One that differs is refused, with the field
  that does. The one thing a later file adds is a decision made since, on an
  application that was loaded without one.

### Who loads what

- Each tool keeps its own import, its own permission and its own rules. The
  platform holds the systems, the matchings and the list, and asks each tool for
  its imports through a contribution, as it does for subject access.
- `platform.imports.use` opens the list. It shows every import of the tools that
  are switched on, with who ran it and its counts and never a row. Starting an
  import still needs that tool's own permission, and so does saving or removing
  a matching of its kind.
- Roles that could run either import before were given the new permission.

## Alternatives considered

- **An importer for each well-known product.** Each would need keeping up with
  someone else's changes, and no two funders set the same product up alike.
- **Matching by name and address alone.** That is what made a second file risky.
  Names change, and two groups can share one.
- **Letting the file win on every field.** An old system is often the staler of
  the two. Leaving out email addresses and registered numbers costs a few
  changes by hand, and avoids moving somebody's sign-in by accident.
- **One importer for every kind of record.** Organisations need duplicate checks
  and applications need rounds, outcomes and answers. One set of rules would be
  a list of exceptions.
- **A scheduled import from a folder or an address.** A person would no longer
  see the trial run. A system that should feed Fairfold by itself can use the
  API ([ADR 0066](0066-changes-through-api-clients.md)).

## Consequences

- A new kind of import adds a name to `packages/domain/src/platform/imports.ts`
  and a contribution in `apps/api/src/modules.ts`, and appears on the page.
- The worker reads more than it did: an organisation's address and website, the
  funder's own fields and the references, so that it can compare a row.
- Erasing a person also empties the cells and the digest of any import row that
  matched them. The old system still holds them, and a file from it would add
  them again. The guide tells staff to remove them there first.
- History compares dates, outcome and amount. A changed answer or project title
  in a later file is not noticed.
