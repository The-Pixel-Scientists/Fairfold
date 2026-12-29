# Open grants data for the Funding Map

This page is for whoever runs the server. It sets where the Funding Map's
open grants data comes from ([ADR 0086](../adr/0086-open-grants-data-and-places.md)).
Until you name a source the tool works, shows a workspace its own grants and
says there is no open data yet. Fairfold never fetches anything you have not
named here.

One copy of the data serves every workspace on the server.

The same data shows who else funds an organisation, on its page in CRM and
beside its applications ([Funding Map](../admin/funding-map.md)). The match on
charity and company numbers is made in your own database. No name or number of
an organisation you deal with leaves your server.

## What you can point it at

A file in the [360Giving data standard](https://standard.threesixtygiving.org),
as **JSON** or **CSV**, at an `https` address:

- **The whole set.** [GrantNav](https://grantnav.threesixtygiving.org)
  offers everything UK funders have published as one file, refreshed
  overnight. There is [an example to copy](#an-example-to-copy) below.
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

### An example to copy

This takes the whole UK set and keeps grants awarded since April 2016. Remove
`"since":"2016-04-01",` to keep every year. For Docker Compose, put it in `fairfold.env` on one line:

```sh
TPS_OPEN_GRANTS_SOURCES='[{"key":"grantnav","title":"GrantNav","url":"https://grantnav.threesixtygiving.org/search.json","format":"json","since":"2016-04-01","licence":"CC BY-SA 4.0","licenceUrl":"https://creativecommons.org/licenses/by-sa/4.0/","credit":"Contains data from GrantNav, a 360Giving application, released under the terms of the Creative Commons Attribution Sharealike license (CC-BY-SA)."}]'
```

The address, licence and credit are from GrantNav's own published code and
pages, read on 29 December 2026. We have tested with a made-up file of the same
size and shape, not with GrantNav itself, so check three things:

1. Open GrantNav's data page, and make sure the licence and the credit it asks
   for are still these.
2. The next morning, open **Funding Map**, **Where it comes from**. It says how
   many grants were loaded, or why none were.
3. Open an organisation in CRM that you know others fund. **Who else funds them**
   should list some.


- **Docker Compose:** put it in `fairfold.env` on one line, in single quotes,
  and run `./fairfold up`.
- **Helm:** set `openGrants.sources` in your values, as ordinary YAML. The
  worker's network policy then allows it out to public addresses on 443.
- **Google Cloud:** set `open_grants_sources` for the services module.

## What happens then

- Every morning at 04:45, UK time, the worker asks each source whether its
  file has changed, one at a time, and downloads it if so. A server that can't
  say is asked for the whole file every morning. A file may be up to 4 GB and
  take an hour to download and store, or 30 MB for a workbook, which holds well
  over 100,000 grants. It is never written to disk.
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

- After an upgrade to v1.2, every source is read again in full the next
  morning, whether or not it has changed. Until then an organisation's grants
  are found only where the funder used its number as the id.

## Room and time

We loaded 1.3 million made-up grants, a JSON file of 1.7 GB, into PostgreSQL 16
with its standard settings, on a machine with 4 processors and 15 GB of memory:

|                                        | Every grant | Since 1 April 2016 |
| -------------------------------------- | ----------- | ------------------ |
| Grants kept                            | 1,300,000   | 850,246            |
| Database space for one copy            | 2.5 GB      | 1.7 GB             |
| **Space to allow**                     | **4.9 GB**  | **3.2 GB**         |
| Time to load the first time            | 7 minutes   | 4 minutes          |
| Time to replace it with a new copy     | 9 minutes   | 5 minutes          |
| Most memory the worker used            | 303 MB      | 290 MB             |

- **Allow the larger figure.** The old copy stays until the new one is
  complete, and PostgreSQL keeps the space afterwards for the next load.
- Allow about 1 GB more for the database's own log while a load runs, and look
  at the size of your backups after the first one.
- The times leave out the download, which came from the same machine.
- `since` saves database space. It doesn't make the download any smaller.
- With the whole set loaded, the figures for one organisation came back in
  under a tenth of a second. Some of Funding Map's own pages, such as **Themes**,
  took up to nine seconds, and a later `since` shortens that
  ([issue 972](https://github.com/The-Pixel-Scientists/Fairfold/issues/972)).

Your own figures will differ with the server and with how much funders write
about each grant.

## People

A grant to a person is kept as an amount, a date, a funder and a region.
Its title, its description and who it went to are dropped as the file is
read, whatever the file says. Contact details and trustees are never kept.
So a grant to a person is never matched to anybody in your records.
