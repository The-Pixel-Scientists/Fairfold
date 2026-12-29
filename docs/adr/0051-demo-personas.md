# ADR 0051: A hosted demo with one-click personas, on a marked database

- **Status:** proposed; amends [ADR 0005](0005-dev-topology.md)
- **Date:** 2026-12-05
- **Deciders:** Aaron Gardner

## Context

The hosted demo (Cloud Run, `infra/terraform/demo/`) should let a visitor
try Fairfold as each kind of user: an applicant in the portal, and a
programme manager, a reviewer, a funder's administrator and a due diligence
officer in the console. Making them sign up, wait for an email and set up an
authenticator app first would lose most of them at the door.

That needs three things the platform refuses on purpose:

- Data in a database that is not on a developer's machine. ADR 0005 lets the
  seed write only with `TPS_DEV=1`, to a loopback server, to this worktree's
  own database, and keeps seed code out of every release image
  (`packages/db/seed/images.test.ts`).
- A way to wipe that data and write it again, on a schedule, because
  visitors change it.
- A session without a password or MFA ([ADR 0010](0010-authentication-security-rules.md)).

Each is dangerous anywhere but a demo, so the question is what stops it
reaching a real deployment by mistake: a copied setting, a reused Terraform
variable file, a job pointed at the wrong database.

The API has no setting that says which environment it runs in. The demo
itself runs on the `staging` Terraform roots, so "refuse in staging" cannot
be the rule.

## Options considered

1. **An environment name** (`TPS_ENVIRONMENT=demo`) that the API and seed
   trust. Simple, but it is one more setting that a copied file carries
   along, and nothing ties it to the data it guards.
2. **Reuse the operator command that makes tenants** and fill them through
   the API. No seed code in the cloud, but a demo needs applications at
   every stage, reviews and decisions, which only the seed writes today.
3. **Mark the database itself, and gate everything on the mark and a flag.**
   The demo seed writes a fixed comment on the database (`COMMENT ON
DATABASE`), and only into a database that has never held a tenant. The
   API's persona sign-in and the demo reset both need the flag and the mark.
   A real database never gets the mark, because it holds tenants before
   anyone could seed it.

## Decision

Option 3, in four parts.

**The mark.** The demo seed (`packages/db/seed/demo.ts`) connects as
migrator, which owns the database (`db.ts prepare`), and refuses a database
whose `app.tenant` has ever stored a row, as the development seed does. It
writes the demo funder, then sets the database's comment to the fixed text
in `packages/db/src/demo.ts`. Any role can read a database's comment, so the
API checks it with its own connection.

**The demo funder.** One invented charity, Hollinsea Community Foundation
(`packages/db/seed/scenarios/demo/`), on an invented stretch of the North
East coast, funding social cohesion and inclusive growth through technology
and education. Every time in it is counted from the day the seed runs, so
after every reset one fund is at panel, one closes in five days and one is
being planned, with drafts, part-done reviews, released and unreleased
decisions, contact history and monitoring visits with follow-ups overdue.

**The demo image.** Release images still hold no seed code.
`infra/docker/demo.Dockerfile` builds a separate image, the API image plus
`packages/db/seed/`, which only the demo's seed and reset job runs. It is
never signed, promoted or published by the release workflow.

**Seed and reset.** `node packages/db/seed/demo.ts seed|reset`, with
`TPS_DEMO=1` and the migrate job's settings. It may reach a server that is
not on this machine, over the same TLS rules as the migrate job (ADR 0005 is
amended for this command only). `seed` needs an empty, migrated database.
`reset` refuses a database without the mark, then drops every schema
migrator owns (the extension schema belongs to the admin role and stays),
applies every migration and seeds again. Every account gets a random
password that is never printed or stored, so the only way into a demo
account is a persona.

**Persona sign-in.** `TPS_DEMO=1` on the API registers two routes:

- `GET /auth/demo/personas`: the personas, each with its app, funder and
  where its app starts. The console's and portal's root pages show them.
- `POST /auth/demo/sign-in`, naming a persona, from the persona's own app:
  a session for the persona's fixed account, with MFA complete in the
  console and not required in the portal, recorded as a sign-in.

A link can choose the persona and the page: `/?as=programme-manager&open=/payments`
on either root page signs in as that persona and opens that page of its
workspace. `as` is a persona's id, and `open` must be a path inside the app;
anything else is ignored and the visitor chooses as usual. The website's pages
about a feature use it to lead straight to that feature.

With `TPS_DEMO=1` the API checks the mark at start-up and refuses to start
without it. A persona is one of a fixed list in
`packages/domain/src/auth/demo.ts`, and its account must have an address at
a `.example` domain, which no one can receive mail at, so no account made
through sign-up or an invitation can ever be one. It must also hold no
authenticator or passkey, and sign in with nothing but a password.

Without `TPS_DEMO=1` none of this exists: the routes are not registered and
the root pages say what they say today.

## Consequences

- A visitor picks a persona and is in. Data they change stays until the
  next reset, which the demo runs nightly.
- The demo needs a second image, built by the demo's own script, and a job
  that runs it with the migrator's credentials.
- Turning on `TPS_DEMO=1` against a real database stops the API, with a
  message that names the setting. The services root should also refuse its
  `demo` variable when `environment` is `production`.
- A persona's session has no factor, so a step-up after its first minutes
  cannot be completed. Signing in as the persona again starts a new one.
- The sign-in and sign-up pages of a demo point to the personas, and the
  sign-up pages ask for no address. A workspace's public look
  (`GET /public/tenants/:slug`) carries `demo: true` there, and nowhere
  else, so a link straight to one of these pages knows it too. The sign-up
  route itself still answers, and the reset removes anything it is sent.
- The reset drops the API's and worker's tables under them; requests fail
  for the seconds it takes. Run it when nobody is looking.
