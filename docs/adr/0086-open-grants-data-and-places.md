# ADR 0086: Open grants data, and how a grant is put on the map

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Funding Map (`atlas`, issue #365) shows who funds what, and where, from open
grants data in the 360Giving standard, and sets a funder's own grants against
it so that staff can see places and causes nobody funds. Someone who runs an
install says where the data comes from.

What we know of the data, from 360Giving's published guides, read on 22
December 2026:

- Each publisher puts out its own files, mostly spreadsheets, listed in a
  registry with a licence for each. GrantNav gives the whole set as one JSON
  or CSV file, several hundred megabytes long, refreshed overnight, with each
  grant's own licence beside it.
- The licences in use are CC BY 4.0, CC BY-SA 4.0, CC0 and the Open Government
  Licence. All but CC0 ask for credit.
- A grant can name where its work happens, where the recipient is based, both
  or neither, as a postcode or an Office for National Statistics code.
- A grant to an individual must not name them, but a file can break that rule.

Constraints:

- [ADR 0010](0010-authentication-security-rules.md): every outbound request
  goes through a client that checks where it is going.
- [Architecture rule 2](../ARCHITECTURE.md): every table belongs to a tenant,
  unless an ADR names it as an exception.
- [ADR 0002](0002-licence-and-dependency-policy.md): no non-commercial data.
- No page may send a visitor's browser to a map server.

## Options considered

Where the data lives:

1. **Once for the install, outside tenants**, as
   [ADR 0031](0031-registry-lookups-and-sanctions-data.md) holds the sanctions
   list. The data is public and the same for everybody.
2. **A copy in each tenant.** No exception to rule 2, but a million rows are
   stored again for every workspace.

How to draw places:

3. **Real outlines**, from the statistics office's boundary files. Familiar,
   but Scotland covers a third of the picture and London, with the most
   grants, is a dot. It needs about a megabyte of outlines in the browser, a
   second source for Scotland and Northern Ireland, and a yearly update.
4. **A tile for each nation and region**, all the same size, laid out roughly
   as they sit. Each has room for its name and its figure, works as a button,
   and reads the same on a phone.
5. **A map service.** Needs every visitor's browser to call a third party.

## Decision

Options 1 and 4.

### Sources

- An operator lists the sources in `TPS_OPEN_GRANTS_SOURCES`: for each a key,
  a title, an `https` address, a format (`json`, `csv` or `xlsx`), a licence
  with its address, the credit it asks for and, if wanted, the first award date to
  keep. With none set the tool works and says there is no data yet. Nothing
  is fetched by default, so no install calls anybody it was not told to.
- A licence that forbids commercial use or changed copies stops start-up.
- The worker fetches each source once a day, one at a time, with a client
  pinned to that source's host. It asks only for a newer copy where the server
  can say. A file may be up to 4 GB and take an hour
  (1 GB and 30 minutes until v1.2, too little for the whole UK set). It is read as it
  arrives and never held whole or stored. An Excel workbook is a zip, whose
  directory comes last, so it is held in memory, up to 30 MB, and each sheet
  is read as it unpacks. Fairfold reads it with code of its own that knows only
  the parts a workbook of grants uses, and refuses one with a document type. Showing a new file and clearing the
  old one is one statement over every grant, so the job has a connection of its
  own whose statements may run for 30 minutes, not the worker's 30 seconds.
- A source is replaced whole, in one step, when its new file has been read to
  the end. Until then, and after any failure, people see the last good copy
  and the date it came. A file with fewer than half the grants of the last
  one is refused, since a cut-off file looks like a real one, unless the
  operator has moved the first day to keep since then. A load that another
  overtakes is given up, so two runs at once cannot show part of a file.
- Rows that lack an id, a funder, an amount or an award date are left out and
  counted by reason, and the count is shown.

### Tables outside tenants

`atlas.source`, `atlas.source_load`, `atlas.open_funder` and
`atlas.open_grant` have no `tenant_id`. The API and worker can only read
them. Loading goes through functions owned by a role that can do nothing
else, which only the worker may run. Row-level security shows only grants of
a finished load. What a workspace adds (its themes, bands, choices of place,
gaps, saved views) is in ordinary tenant tables.

### People

- A grant to an individual is kept as an amount, a date, a funder, a
  programme and a region. Its title, description and recipient are dropped
  before anything is stored, whatever the file said.
- No contact details, trustees, addresses or coordinates are kept. A
  recipient's postcode is used to find its region and then dropped.

### Placing a grant

- Where the work happens comes first, and where the recipient is based second.
  The record says which was used.
- A code or postcode becomes one of the nine English regions, Scotland, Wales
  or Northern Ireland. A grant naming several regions of one nation counts
  once, as across that nation, and one that names several nations counts as
  across the UK. Another country counts as outside the UK.
- The lookup ships with the tool, made from the statistics office's December
  2026 areas. A postcode district is placed only if at least 95 in 100 of
  its postcodes are in one region.
- What cannot be placed is never guessed. It is counted, shown as "Place not
  known", and listed so that staff can say where it belongs for their
  workspace.
- A workspace's own grants go by the recipient's postcode. Where its district
  is in two regions, staff say which, in the same list, and the district is all
  that is kept.

### Themes

Publishers do not share a list of causes. Each workspace keeps its own
themes, each a name and the words that mark it, and a grant can be in several.
Theme rows therefore do not add up to the total, and the screens say so.

### Comparing

- Amounts are added up only in the workspace's own currency. Grants in others
  are counted and said to be left out of the money.
- The same grant in two sources counts once, from the source listed first.
- A workspace can say which open funder is itself, so its own published grants
  are not counted as somebody else's.
- An empty cell means nobody who publishes open data. Many funders do not
  publish, and every page that shows a gap says so.

## Consequences

- A second named exception to rule 2, tested the same way as the first.
- A whole copy of GrantNav's data takes a few gigabytes of database. The first
  award date to keep is there to cut that.
- Most publishers' own files are spreadsheets, which this does not read. An
  operator points at GrantNav's file, or at a publisher's JSON or CSV.
- Areas change most years, so the lookup needs a yearly refresh. Some
  codes for councils since abolished are listed as not placed until somebody
  places them.
- The screens carry each source's credit and licence, and so does every
  download.
- Bid Manager can suggest funders from the same tables.
