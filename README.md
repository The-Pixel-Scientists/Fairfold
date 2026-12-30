# Fairfold

**Fairfold** is grant management software that is free and open source. It runs
a whole funding round, from the first application to the final report, and it
is one suite of twenty-two tools for funders, foundations and charities. The
Pixel Scientists make it, and this is its source code.

Each Fairfold tool stands on its own. An organisation can use just one, such
as CRM or Volunteers, or switch on several. Every tool runs
on the same shared platform: accounts and permissions, an audit log, one
record of the organisations and people it works with, and a data warehouse.
So an organisation that uses more than one tool enters each fact once.

## What sets Fairfold apart

- **It's open source, and it's yours.** The code is public, the data is yours,
  and you choose where it runs. There is every feature and no paid edition, no
  charge per person and no licence to renew. Take your data out whenever you
  like, in open formats.
- **A full suite that works together.** Grants, checks, payments, CRM,
  reporting, boards and more. Switch on the tools you need, and link the ones
  you already have: Xero, Sage Intacct, QuickBooks Online, Mailchimp, and
  Microsoft or Google sign-in. There is an API too.
- **Your choice of AI, or none.** The world has enough AI models, so we didn't
  make another. Connect the one you prefer and let it in where you see value,
  or leave it out. You switch on what it may do and decide whether it can use
  personal data. It can never score, award, reject or pay.
- **Built for data, by data professionals.** Everything talks to everything
  cleanly, so analysis is easy and reporting is a dream. Build your own reports
  and dashboards, see who changed what, and when, in the audit log, and keep a
  BigQuery or PostgreSQL warehouse up to date.

## Status

**Grants** is the first tool. It runs a funding round from start to
finish: setting up a programme, an applicant portal, eligibility checks,
assessment, private decisions, releasing outcomes, and exporting data,
including to the 360Giving Data Standard. The [demo guide](docs/demo/mvp1-demo.md)
walks through a complete round.

**Try it:** [demo.fairfold.org.uk](https://demo.fairfold.org.uk/) is a live
demo at an invented funder, the Hollinsea Community Foundation. Sign in with
one click as one of twelve people: two applicants (one funded, one turned
down), a grant manager, an assessor, a funder administrator, a due
diligence officer, an analyst, a trustee, the manager of a charity it funds, or
three people who run its casework.
Everything in it is made up, and it is wiped every night. If you run a charity
that applies for grants, choose Priya, who runs one: she has Volunteers,
Membership, CRM, Bid Manager, Organisation Profile and Funding Map.

The latest release is
[v1.2.1](https://github.com/The-Pixel-Scientists/Fairfold/releases/tag/v1.2.1),
and it is what the demo runs. [What is new in it](docs/ROADMAP.md#new-in-v121)
is in the roadmap. The releases from v0.4.0 to v0.12.3 added
depth to the first eleven tools: dashboards and history over time for
programmes, rounds and grants, a payments ledger with remittance advice, fields
each organisation defines for itself, forms built from those fields, and a
visual flow designer.

**Fairfold** is twenty-two tools. Eleven of them have been built up over the
releases since v0.1.0: Grants, CRM, Due Diligence, Forms, Data Protection,
Reporting, Payments, Impact, Governance, Communications and Integrations.
Eleven are first versions, new in v1.0: Fund Accounting, Volunteers,
Recruitment, Case Management, Field App, Organisation Profile, Funding Map,
Bid Manager, Activities, Fundraising and Membership. It is a signed release
that an organisation can
[install on its own server and domain](docs/self-hosting/README.md), and every
tool is switched on in the demo. The gaps we know about are listed in
[what v1.2 leaves out](docs/demo/mvp1-known-gaps.md).

The [roadmap](docs/ROADMAP.md) says what comes next.

## Run it yourself, or have us host it

The free version is the whole thing: every tool and every feature, for as many
people as you like, with no licence fee and no charge per seat.

- **On your own server, for nothing.** The
  [install guide](docs/self-hosting/install.md) takes about an hour.
- **On your own server, set up by us.** £1,500 once. Support after that is
  optional, at £1,200 a year.
- **On our server.** Shared hosting is from £600 a year, and a hosted server
  that only you use is from £3,000 a year.

[What it costs](https://fairfold.org.uk/#cost) has the detail, or email
[info@fairfold.org.uk](mailto:info@fairfold.org.uk).

## Substance is style. People, not programs

Fairfold is made for the people who use it, in the way they want to use it.
There is no charge per person, so everyone who needs it can have it. Each
organisation
[sets its own words](docs/admin/settings-and-theme.md#use-your-own-words),
[makes its own roles](docs/admin/team-and-roles.md#change-what-a-role-can-do-or-make-your-own),
and shapes its own forms and stages.

## No AI built in. Bring your own agent, or don't

There is no AI model inside Fairfold, so no AI reads your applications unless
you connect one yourself. If you already use an agent, connect it through MCP
and choose which tools it can use. It never sees more than the person it works
for. It can draft, or suggest a change to a record, and a person decides. No
agent can score, award, reject or pay. The
[AI agents guide](docs/admin/ai-agents.md) says how to switch it on.

## A first look

Fairfold is ink on paper, set in
[Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next),
with a light and a dark scheme that follow your device unless you choose
one. A funder's brand colour carries into both. These are real screens on
synthetic data, and the pictures follow your GitHub theme.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/console-dark.webp">
  <img src="docs/images/console-light.webp" alt="The staff console's look and logo settings: side navigation, tabs, a brand colour that passes its contrast check, the three presets and a preview of the funder's look.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/portal-dark.webp">
  <img src="docs/images/portal-light.webp" alt="The applicant portal on three phones: the start page, creating an account, and an application form part-way through, for a lunch club in a village hall.">
</picture>

The rest of the screens are in the [demo](https://demo.fairfold.org.uk/).

## The Fairfold suite

| Tool                                     | What it does                                                                                    | Status                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| [Grants](modules/grants)                 | Grant-making from programme set-up to releasing decisions and exporting data                    | In v1.0                        |
| [CRM](modules/crm)                       | Relationships, interactions and consent, built on the shared record of organisations and people | In v1.0                        |
| [Due Diligence](modules/assure)          | Checks on applicants and grantees, from registry lookups to monitoring visits                   | In v1.0                        |
| [Forms](modules/forms)                   | Forms and surveys                                                                               | In v1.0                        |
| [Data Protection](modules/privacy)       | Subject access, breaches, impact assessments and records of processing                          | In v1.0                        |
| [Reporting](modules/insight)             | Reports for trustees and regulators from the shared warehouse                                   | In v1.0                        |
| [Payments](modules/finance)              | Grant payments through the funder's own bank, money owed back, and a link to the accounts       | In v1.0                        |
| [Impact](modules/impact)                 | Outcomes, indicators, targets and results                                                       | In v1.0                        |
| [Governance](modules/governance)         | Boards, board packs, decisions, risks, policies and incidents                                   | In v1.0 |
| [Communications](modules/engage)         | Newsletters, feedback and stories, with consent                                                 | In v1.0                        |
| [Integrations](modules/connect)          | A plugin API, connections to other systems and controlled access for AI agents through MCP      | In v1.0                        |
| [Activities](modules/dca)                | A charity's own projects, buying and contracts, reported beside its grants                      | First version, new in v1.0 |
| [Fund Accounting](modules/funds)         | Restricted funds, budgets, and what each award draws on                                         | First version, new in v1.0 |
| [Recruitment](modules/people)            | Fair recruitment, from the decision to recruit to an accepted offer                             | First version, new in v1.0 |
| [Volunteers](modules/volunteers)         | Finding, checking, scheduling and thanking volunteers                                           | First version, new in v1.0 |
| [Field App](modules/field)               | Visits and other work away from the office, on a phone with no signal                           | First version, new in v1.0 |
| [Bid Manager](modules/finder)            | Finding funders and managing bids                                                               | First version, new in v1.0 |
| [Fundraising](modules/fundraising)       | Supporters, gifts, campaigns, legacies and Gift Aid, on the shared record                       | First version, new in v1.0 |
| [Case Management](modules/cases)         | Casework for the people a charity supports                                                      | First version, new in v1.0 |
| [Membership](modules/membership)         | Members, subscriptions, events and professional development                                     | First version, new in v1.0 |
| [Funding Map](modules/atlas)             | Who funds what, and where, from the grants funders publish                                      | First version, new in v1.0 |
| [Organisation Profile](modules/passport) | An organisation's details, given once and reused with every funder                              | First version, new in v1.0 |

All of them are on the demo. A first version covers the everyday work.
In an install of your own, a tool is off until an administrator switches it
on.

## Repository layout

One repository holds the platform and every tool, as a pnpm workspace
([ADR 0016](docs/adr/0016-modular-suite-and-shared-warehouse.md)):

- **The platform**, which every tool uses and which is always on, is in
  `apps/` and `packages/`. The shared record of organisations, people,
  relationships and consent is an always-on module of its own,
  `modules/party`.
- **Each tool** is a module in `modules/<code name>/` that a tenant switches
  on or off, independently of the others. It owns its own database schema
  and reaches the platform and other tools only through published contracts.

| Path                                 | Package                     | What it is                                                                                           |
| ------------------------------------ | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| [`apps/api`](apps/api)               | `@pixel-scientists/api`     | The API server and background jobs (Fastify)                                                         |
| [`apps/console`](apps/console)       | `@pixel-scientists/console` | The staff and reviewer console (React)                                                               |
| [`apps/portal`](apps/portal)         | `@pixel-scientists/portal`  | The applicant portal (React)                                                                         |
| [`packages/domain`](packages/domain) | `@pixel-scientists/domain`  | Shared contracts: domain types, validation schemas and the route contracts every app is built on     |
| [`packages/db`](packages/db)         | `@pixel-scientists/db`      | Database schema, SQL migrations, row-level security, tenant context and the field classification map |
| [`packages/ui`](packages/ui)         | `@pixel-scientists/ui`      | Accessible components, design tokens and the router shared by the console and portal                 |
| [`packages/config`](packages/config) | `@pixel-scientists/config`  | The programme configuration schema and its validators                                                |
| [`packages/sdk`](packages/sdk)       | `@pixel-scientists/sdk`     | A typed client for the API and a check for its webhooks, for developers outside Fairfold             |
| [`modules`](modules)                 |                             | One folder per tool, plus the shared record (`party`)           |
| [`infra`](infra)                     |                             | Docker Compose services, container images and Semgrep rules                                          |
| [`scripts`](scripts)                 |                             | Development, test and licence-check tooling                                                          |
| [`docs`](docs)                       |                             | Plans, architecture rules, decisions and style guides                                                |

Built with TypeScript on Node.js 26, React, Fastify, Kysely and Zod, on
PostgreSQL 16 with row-level security, tested with Vitest and Playwright.
Everything runs on vanilla PostgreSQL in Docker, with no feature tied to one
cloud.

## Working on it

You need Node.js 26 (see `.node-version`), pnpm through Corepack, and Docker.
Node.js 26 no longer bundles Corepack, so install it first.

```bash
npm install --global --ignore-scripts corepack@0.36.0
corepack enable
pnpm install
docker compose -f infra/compose/compose.dev.yaml up -d --wait
pnpm db:migrate
```

| Command                                | What it does                                                 |
| -------------------------------------- | ------------------------------------------------------------ |
| `pnpm check`                           | Types, lint, formatting, and unit and component tests        |
| `pnpm test:db`                         | Database tests, including row-level security between tenants |
| `pnpm test:e2e`                        | Playwright end-to-end tests                                  |
| `pnpm test:a11y`                       | Accessibility checks with axe                                |
| `pnpm db:migrate` / `pnpm db:rollback` | Apply or roll back migrations on your local database         |
| `pnpm check:licences`                  | Check every dependency's licence against the policy          |

## Documentation

- [Roadmap](docs/ROADMAP.md): where Fairfold is and what comes next
- [V1 plan](docs/V1-PLAN.md): Fairfold's scope and acceptance criteria
- [Architecture rules](docs/ARCHITECTURE.md): the ten rules every change
  keeps, from tenant isolation to humans making every decision
- [Decisions](docs/adr): architecture decision records
- [Content style](docs/CONTENT-STYLE.md): how the interface is written
- [UI reference](docs/UI-REFERENCE.md): patterns and design tokens

## Contributing, security and licence

- [Discussions](https://github.com/The-Pixel-Scientists/Fairfold/discussions):
  questions and early ideas.
- [Issues](https://github.com/The-Pixel-Scientists/Fairfold/issues/new/choose):
  bug reports and feature requests.
- [Contributing](CONTRIBUTING.md), including the Developer Certificate of
  Origin sign-off.
- [Security](SECURITY.md): report vulnerabilities privately.
- The code is licensed under the [GNU Affero General Public License
  v3.0 or later](LICENSE), and the documentation under
  [CC BY 4.0](LICENSE-docs). See [NOTICE](NOTICE).
