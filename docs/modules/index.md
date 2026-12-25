# Building a module

This guide is for a developer adding a module to the platform, such as
finance, impact or connect. It shows how to use each shared capability the
supported way, and which architecture rule each one protects.

Read this page first. It covers what every module must do before it uses any
capability. Then read the page for each capability you need.

The ten architecture rules are in [ARCHITECTURE.md](../ARCHITECTURE.md). This
guide cites them by number.

## How a module fits in

A module owns its own database schema, its own routes and its own screens. It
talks to the platform and to other modules only through published contracts
([ADR 0016](../adr/0016-modular-suite-and-shared-warehouse.md), proposed).

| Folder                          | What goes in it                                                      |
| ------------------------------- | -------------------------------------------------------------------- |
| `modules/grants/src/contracts/` | Schemas, routes, audit action codes and events, safe for the browser |
| `modules/grants/src/server/`    | Route handlers, services, scope resolvers, search providers          |
| `modules/grants/src/console/`   | Staff screens                                                        |
| `modules/grants/src/portal/`    | Applicant screens                                                    |

Grants and party are the worked examples. Copy their layout.

Registering a new module is a change for the lead, not for a module author.
That covers the module's `package.json`, its entry in
`packages/domain/src/platform/modules.ts` and its wiring in
`apps/api/src/modules.ts`. Ask for it before you start.

## The module switch

A tenant switches each module on. No module is on by default
([ADR 0024](../adr/0024-no-tool-on-by-default.md), proposed). Party and the
platform are always on.

- `moduleOn()` in `packages/domain/src/platform/modules.ts` says whether a
  module is on, given the stored switch. A missing row means off.
- A route of a module that is off answers 404, for staff and applicants. The
  policy in `apps/api/src/policy/policy.ts` checks this before your handler
  runs.
- A job or event handler is not behind that check. A handler for a tenant
  where the module is off must check the switch itself and do nothing. See
  [Events and the outbox](events-and-outbox.md).
- Switching a module off deletes nothing. Its data stays.

## Before any capability

Every new module meets these rules first.

1. **Tenant isolation (rule 2).** Every tenant-owned table has `tenant_id`,
   forced row-level security and a cross-tenant denial test. Turn the
   policy on with `app.enable_tenant_rls('<schema>.<table>')` in the
   migration. Write the test with `expectCrossTenantDenial()` from
   `packages/db/test/cross-tenant.ts`. The application's database role is
   never one that skips row-level security.
2. **Real constraints (rule 3).** Use enforced foreign keys. Every foreign key
   to a tenant table is composite, `(tenant_id, id)`, and `ON DELETE
RESTRICT`. Use check constraints for enums. No text-typed foreign keys and
   no polymorphic owner columns.
3. **Classify every column (rule 5).** Register each column in
   `packages/db/classification/<schema>.ts` with a sensitivity and a
   retention rule. Register each table's path to the person it is about in
   the same file's subject path registry. Subject access, erasure, export
   and the warehouse feed read this map.
4. **Audit state changes and sensitive reads (rule 4).** A handler writes
   `context.audit.record()` for a change and `context.audit.read()` for a
   sensitive read, in the request's transaction. Declare your action codes in
   your contracts with `defineAuditActions()`. Values hold ids and codes,
   never free text. The audit table is append-only.
5. **Validate on the server (rule 6).** Every route contract is built with
   `defineRoute()` from `@pixel-scientists/domain/api`, with strict schemas.
   The acting user comes from the session, never from a body, a query or a
   path.
6. **Run zod without eval.** Your contracts entry point imports
   `@pixel-scientists/domain/jitless` before anything else. Add the test that
   proves it. Copy `modules/assure/src/contracts/index.test.ts`.
7. **Humans decide (rule 9).** No code path rejects, awards or pays without a
   named user's action. Timers and event handlers may remind and record. They
   never decide.
8. **Version configuration (rule 10).** A change to a module's configuration
   writes a `config_version` row with its author and diff.
9. **Screens.** Meet WCAG 2.2 AA and follow
   [CONTENT-STYLE.md](../CONTENT-STYLE.md). Take product names from
   `packages/domain/src/platform/brand.ts`. Never write a brand name in code.

## The capabilities

| Capability              | Page                                                     | Use it when                                            |
| ----------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| Approvals               | [approvals.md](approvals.md)                             | A second person must sign off before something happens |
| Files                   | [files.md](files.md)                                     | A person uploads a document                            |
| Consent-checked sending | [consent-checked-sending.md](consent-checked-sending.md) | You email a person                                     |
| Record-level scopes     | [record-level-scopes.md](record-level-scopes.md)         | Some records are only for named people or teams        |
| Search providers        | [search-providers.md](search-providers.md)               | Your records appear in the console search              |
| Events and the outbox   | [events-and-outbox.md](events-and-outbox.md)             | Another module needs to know something happened        |
| Idempotent creates      | [idempotent-creates.md](idempotent-creates.md)           | A route creates a record                               |
| Out-of-date saves       | [stale-saves.md](stale-saves.md)                         | A form changes a record two people may have open       |

Each page has the same four parts: what it is for, how to use it, what it
protects and what breaks if you go around it, and a checklist for the author
and the reviewer.

## What is wired today

The shared code for each capability exists and is tested. How much is
connected to a running module varies. Each page says so under "Today". In
short:

| Capability              | State                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Idempotent creates      | In use on every create route                                                                                                   |
| Files                   | In use by grants applications                                                                                                  |
| Search providers        | In use by party and grants                                                                                                     |
| Events and the outbox   | Grants publishes and assure subscribes. The outbox relay has one consumer, a probe that does nothing                           |
| Approvals               | The service and inbox routes are wired. No module ships a workflow yet                                                         |
| Consent-checked sending | The sender is written and tested. No running path calls it yet                                                                 |
| Record-level scopes     | The filter, resolvers and tables exist. No record type is restrictable yet, and the teams and break-glass routes are not wired |

Do not build on a capability as if it were wired when this table says it is
not. Ask the lead for the missing piece first.
