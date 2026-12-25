# Open grants data for the Funding Map

This page is for whoever runs the server. It sets where the Funding Map's
open grants data comes from ([ADR 0086](../adr/0086-open-grants-data-and-places.md)).
Until you name a source the tool works, shows a workspace its own grants and
says there is no open data yet. Fairfold never fetches anything you have not
named here.

One copy of the data serves every workspace on the server.

## What you can point it at

A file in the [360Giving data standard](https://standard.threesixtygiving.org),
as **JSON** or **CSV**, at an `https` address:

- **The whole set.** [GrantNav](https://grantnav.threesixtygiving.org)
  offers everything UK funders have published as one file, several hundred
  megabytes long and refreshed overnight. Copy the address of its JSON or CSV
  download from the site.
- **One publisher's own file**, as JSON, CSV or an Excel workbook (`.xlsx`),
  which is what most publish. A workbook may have other sheets: the first with
  360Giving's column titles is read. Its `Award Date` column has to hold dates.

Read the source's terms before you name it. You are the one using the data,
and most licences ask for credit, which Fairfold prints under every page and
in every download in the words you give. A Creative Commons licence that
forbids commercial use or changed copies stops the worker from starting, with
a message that says which source.

## The setting

`TPS_OPEN_GRANTS_SOURCES` is a JSON list of up to 20 sources. Only the worker
needs it.

| Field        | What it is                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------- |
| `key`        | Your short name for it, such as `grantnav`. Keep it: a new key is a new source.              |
| `title`      | What people see it called.                                                                   |
| `url`        | The file's `https` address.                                                                  |
| `format`     | `json`, `csv` or `xlsx`.                                                                     |
| `licence`    | The licence's name.                                                                          |
| `licenceUrl` | Where the licence can be read.                                                               |
| `credit`     | The words the licence asks for.                                                              |
| `since`      | Optional. Leaves out grants awarded before this day, such as `2016-04-01`, which saves room. |

Where the same grant is in two sources, the one listed first is used.

- **Docker Compose:** put it in `fairfold.env` on one line, in single quotes
  (the commented section in `fairfold.env.example` shows one), and run
  `./fairfold up`.
- **Helm:** set `openGrants.sources` in your values, as ordinary YAML. The
  worker's network policy then allows it out to public addresses on 443.
- **Google Cloud:** set `open_grants_sources` for the services module.

## What happens then

- Every morning at 04:45, UK time, the worker asks each source whether its
  file has changed, one at a time, and downloads it if so. A file may be up to
  1 GB and take 30 minutes, or 30 MB for a workbook, which holds well over
  100,000 grants. It is never written to disk.
- The new data replaces the old in one step once the file has been read to
  the end. If anything goes wrong, people keep seeing the last good copy with
  its date, and an administrator sees why on **Funding Map**, **Where it comes
  from**, and on Home.
- A file with fewer than half the grants of the last one is refused, because
  a file that was cut off looks like a real one. It is taken the first time
  after you change `since`. If a source really has shrunk that much, give it
  a new `key`.
- Take a source out of the setting and its grants leave the map the next
  morning.

Allow a few gigabytes of database for the whole UK set, and use `since` if
that is too much.

## People

A grant to a person is kept as an amount, a date, a funder and a region.
Its title, its description and who it went to are dropped as the file is
read, whatever the file says. Contact details and trustees are never kept.
