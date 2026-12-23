# Record-level scopes

## What it is for

A permission says what a member may do. A scope says to which records. Use
record-level scopes when some of your records are only for named people or
teams, such as a safeguarding case.

The design is in [ADR 0037](../adr/0037-record-level-permissions.md)
(proposed).

## Today

Case Management is the first tool to use this, and the one to copy
([ADR 0081](../adr/0081-case-management.md)). Built:

- The scope rules `reachable` and `caseload`, and `restrictableRecords`, in
  `packages/domain/src/platform/access.ts`.
- The resolvers and the shared list filter, in `apps/api/src/policy/reach.ts`.
- Teams, their routes and the console's Teams screen.
- `app.enable_reach_rls()`, in migration `0431_app_emergency_access`. It puts
  the same rule in row-level security, as a second check on your routes. The
  API names the member to the database at the start of each request, and the
  policies read that.
- Emergency access: opening a grant, the alerts, the queue for whoever checks
  it, and handing on a record that nobody can open, in
  `apps/api/src/platform/break-glass/`.
- In the shared UI, the dialog that opens a grant. In the console, the
  **Emergency access** pages.

Not built yet:

- Nothing deletes a grant once its keeping time is up.
- A second restrictable record. `restrictableRecords` holds `cases.case` alone,
  and a new entry needs a change from the lead.

## How a module uses it

### 1. Make the record restrictable

Add `restricted boolean NOT NULL DEFAULT false` to the record's table. Add
the record type to `restrictableRecords`, as `<module>.<record>`. That list
is in the domain package, which the lead owns.

### 2. Add an access table

Each restrictable record has an access table in your own schema. It does not
live in the platform, and it never names records of other modules. The shape
is in ADR 0037:

- The record's id, with a composite foreign key to the record.
- Exactly one of `membership_id` or `team_id`, by a check, with composite
  foreign keys to `app.membership` or `app.team`.
- `kind`: `assigned` (in the member's or team's caseload), `named` (reach
  without being in the caseload) or `break_glass`.
- `break_glass_id`, set only when the kind is `break_glass`, with a
  composite foreign key to `app.break_glass`.
- Every foreign key includes `tenant_id` and is `ON DELETE RESTRICT`.

Teams give reach and nothing else. A team has no permissions. Never check a
team's name in code. Refer to a team by its id in access rows.

### 3. Describe the record to the platform

Give the platform a `ReachDescriptor`, built with `reachDescriptor()`. From
`apps/api/src/policy/reach.ts`:

```ts
export interface ReachDescriptor {
  readonly record: string; // as the route contract names it, such as `cases.case`
  readonly table: string; // has an `id` and a `restricted` column
  readonly access: { readonly table: string; readonly recordColumn: string };
  readonly param: string; // the route parameter that holds the record's id
  readonly creates?: readonly string[];
}
```

`reachResolvers(descriptors)` builds the `reachable` and `caseload`
resolvers from the descriptors. The API will not start if a route uses a reach
rule and no resolver is registered. `listRoutes()` throws for a route that
names a record with no descriptor.

### 4. Name the record and the rule on your routes

A route on a restrictable record names it in its contract (`record:
'cases.case'`) and uses `reachable` or `caseload`, never `tenant`.

| Rule        | Who it admits                                                                                                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reachable` | A record that is not restricted, or is restricted and has an `assigned` or `named` row for the member or one of their current teams. On the record's own read routes, an unexpired break-glass grant also counts |
| `caseload`  | A record with an `assigned` row for the member or a team                                                                                                                                                         |

A record the caller does not reach answers 404, exactly as a missing record
does. The caller learns nothing about it.

### 5. Filter every list

A detail route is checked by its resolver. A list has no id to check, so the
handler must add the shared filter. Without it, the list leaks.

```ts
query.where((eb) => reachFilter(eb, context, descriptor, 'reachable'));
```

Apply it to every list, search, count and export that can return the record.
Take counts and totals from the same filtered query. Break-glass never
counts in `reachFilter()`, so an emergency grant cannot become a bulk read.

### 6. Audit reads

Reading a restricted record is a sensitive read. Write
`context.audit.read()` for it, with your own action code, as you do for any
sensitive read.

### 7. Break-glass

A grant opens one restricted record for one hour. The design in ADR 0037 and
the contracts in `packages/domain/src/platform/team/break-glass.ts` say:

- The member needs `platform.break_glass.use` and must have signed in again in
  the last 5 minutes.
- They give a reason code from `breakGlassReasons` and their own words, 20 to
  1,000 characters.
- The database sets both times. Nothing extends a grant. Renewing is a new
  grant with a new reason.
- A grant gives reach to read the record's own pages. It gives no permission,
  and it shows nothing the member's routes would not.
- Members with `platform.break_glass.review` are alerted and review the grant
  afterwards. The audit actions are `platform.break_glass.opened` and
  `platform.break_glass.reviewed`.

## What it protects

| Rule   | How                                                                               |
| ------ | --------------------------------------------------------------------------------- |
| Rule 2 | Teams, grants and your access table are tenant tables with RLS and composite keys |
| Rule 3 | The access table has real foreign keys, never a polymorphic record reference      |
| Rule 4 | Team changes, break-glass use and reads of restricted records write audit events  |
| Rule 6 | The member comes from the policy's verified membership, never from request input  |

What breaks if you go around it:

- A list route without `reachFilter()` shows restricted records to anyone
  with the permission. A list can then disagree with its own detail route.
- Answering 403 instead of 404 tells the caller the record exists.
- Using the `tenant` scope on a restrictable record lets every member with
  the permission read it.
- Treating teams as roles creates a second permission system.

## Before you merge

- [ ] The record has a `restricted` column and an access table with
      composite foreign keys, RLS and a cross-tenant denial test.
- [ ] The record type is in `restrictableRecords`, and a descriptor is
      registered.
- [ ] Every route on the record names it and uses `reachable` or `caseload`.
- [ ] Every list, search, count and export builds `reachFilter()`.
- [ ] A test shows another member of the same tenant, with the same
      permission and no access row, gets a 404 on the detail route and sees
      nothing in the list.
- [ ] Reads of the record write an audit event.
- [ ] The access table is classified.
