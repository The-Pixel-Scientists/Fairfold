# Funding Map

**First version, new in v1.0.** Who funds what, and where, from the grants
funders publish as open data, with a workspace's own grants beside them. Staff
can see which places and causes few others fund, note one, and come back to
see whether anybody has stepped in.

Like every Fairfold tool, Funding Map works on its own or alongside the
others. It runs on the shared platform: accounts and permissions, an audit
log, the shared record of organisations and people, and the data warehouse.
See the [project README](../../README.md) for the whole suite and what is
built today.

Code name: `atlas`.

## Where the data comes from

Whoever runs the server names each source: a file in the 360Giving data
standard, its licence and the credit it asks for
([open grants data](../../docs/self-hosting/open-grants.md)). Nothing is
fetched until they do. The worker looks for a new copy every morning through
the outbound client that every request leaves by, and replaces the old one in
a single step. The data is public and the same for everybody, so one copy
serves every workspace on the install, outside their own tables
([ADR 0086](../../docs/adr/0086-open-grants-data-and-places.md)).

## What is built

- **The map and its table.** A tile for each nation and region, and the same
  figures as a table by place, theme, funder, size of grant or year. Choices
  live in the page's address, and can be saved as a view and shared with
  colleagues. The table downloads as CSV, with every credit and licence in it.
- **Our own grants beside everybody else's.** Announced grants from Grants are
  put in the same places, themes, sizes and years. They are never added into
  the others' figures, and only ever leave added up.
- **Places and causes.** Every theme against every nation and region, with the
  pairs few funders reach shaded.
- **Gaps.** A pair somebody has noted: why it matters, who looks after it,
  when to look again, and notes along the way. It keeps the figures of the day
  it was noted, so the page can say what has changed.
- **Funders and grants.** A page for each funder, with its years, places,
  themes, sizes and newest grants, and one for each grant, with others like it.
- **Themes of the workspace's own**, each a name and the words that mark it,
  with twelve to start from. Stages of a gap, sizes, years shown and what
  counts as few are its own too.
- **What could not be used**, by reason, and places that could not be put on
  the map, which an administrator can place for their workspace.
- **What needs doing** on the first page, and on Home: gaps due another look,
  and a source that did not load.

Gaps go to the data warehouse
([data contracts](../insight/docs/data-contracts.md)). The open data does not:
it is a published file, and a report on it is better made from the source.

- **Who else funds an organisation.** On its page in CRM, beside its
  applications and on a page of its own: every grant others have published for
  it, matched on charity and company number, with our own left out. A name alone
  is only a suggestion until a colleague says yes
  ([ADR 0132](../../docs/adr/0132-who-else-funds-an-organisation.md)).

## What it cannot tell you

An empty square means nobody **who publishes** funds it. Many funders do not
publish, and those that do are often months behind. Every page that shows a gap
says so.

## What is not built yet

- Places smaller than a nation or region.
- Adding up amounts in different currencies. Grants in others are counted, and
  the page says how many are left out of the money.

## Switching it on

No tenant has Funding Map unless a tenant admin switches it on under Settings,
Modules ([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it
off keeps its data.

## Who can do what

| Permission              | What it allows                                                    | Roles that have it by default            |
| ----------------------- | ----------------------------------------------------------------- | ---------------------------------------- |
| `atlas.map.read`        | See every page, save views and download                           | Tenant admin, programme manager, analyst |
| `atlas.gaps.manage`     | Note a gap, change it and add notes                               | Tenant admin, programme manager, analyst |
| `atlas.matches.manage`  | Say whether a published recipient is an organisation on record    | Tenant admin, programme manager          |
| `atlas.settings.manage` | Set themes, stages, sizes and places, and say which funder we are | Tenant admin                             |

## People and their rights

A grant to a person is stored as an amount, a date, a funder and a region. Its
title, its description and who it went to are dropped as the file is read, and
so are contact details, trustees and exact postcodes. The tool keeps no link to
the shared record of people, so an erasure has nothing to change here.

It keeps one link to the shared record of organisations: whether a recipient
published under the same name is the same organisation. When two organisations
are merged, the answers move to the one that is kept.

What staff type into a gap is theirs to keep free of names, and the form says
so. The names on it are colleagues': who noted it, looks after it or wrote a
note.

## What belongs to this module

| What                     | Where                                              |
| ------------------------ | -------------------------------------------------- |
| Database schema          | `atlas`                                            |
| Migrations               | `packages/db/migrations/NNNN_atlas_<description>/` |
| Field classification     | `packages/db/classification/atlas.ts`              |
| Generated database types | `packages/db/src/generated/atlas.ts`               |
| Published contracts      | `modules/atlas/src/contracts/`                     |
| Routes and services      | `modules/atlas/src/server/`                        |
| Staff screens            | `modules/atlas/src/console/`                       |
| The daily job            | `apps/api/src/worker/jobs/open-grants.ts`          |
| Admin guide              | `docs/admin/funding-map.md`                        |

Its entry points, `@pixel-scientists/atlas/contracts`, `/server` and
`/console`, follow the same import rules as every module's (see the
[party module](../party/README.md#entry-points)), and `pnpm check` enforces
them.
