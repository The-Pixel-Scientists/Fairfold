# Modules

Each Fairfold tool is a module here, named by its code name. An organisation
can use any one tool on its own, or several together: a tenant switches each
tool on or off, and every tool runs on the same platform in `apps/` and
`packages/`.

One module is not a tool: `party`, the shared record of organisations,
people, relationships and consent. Every tool uses it, and it is always on.

A module owns its own database schema and reaches the platform and other
modules only through published contracts
([ADR 0016](../docs/adr/0016-modular-suite-and-shared-warehouse.md)).

Grants is the first tool, with the shared record. The wave 1 tools
(`crm`, `assure`, `forms`, `privacy` and `insight`) have first versions on
synthetic data, and so have the wave 2 tools (`finance`, `impact`, `governance`,
`engage` and `connect`), `funds`, `volunteers`, `field`, `passport`, `people`,
`cases`, `atlas`, `finder`, `dca`, `fundraising` and `membership`. The other folders
are placeholders for planned tools, registered in the code and hidden until each is
finished. The [project README](../README.md#the-fairfold-suite)
lists them all, and the [roadmap](../docs/ROADMAP.md) says when each is
planned.

## Adding a tool, and finishing one

Every tool's id is listed once, in
[`packages/domain/src/platform/modules.ts`](../packages/domain/src/platform/modules.ts),
with its name, its schemas and a `ready` mark. While `ready` is false the tool
is being built. Its schema, routes, permissions and tests can land on main, and
nobody is offered it:

- the console's menu and settings, the portal, the search and the session leave
  it out, and so do lists that name tools, such as the audit log's filter, a
  report's tables, the retention periods and the record of processing;
- no settings page, operator command or seed can switch it on, and its routes
  answer 404 as they do for any tool that is off;
- a role that names it as its `tool` is left out of the Team and Roles pages;
- its permissions cannot go in a role a funder defines, or be given to an API
  client or an agent.

The change that finishes a tool sets `ready` to true. The type checker then
asks for the rest: its entry in `apps/console/src/modules.ts`, its page in the
console's menu, and the sentence about it in Settings, Modules. An integration
test switches a tool on for its own tenant with `switchModule()` in
`apps/api/test/modules-on.ts`, ready or not.
