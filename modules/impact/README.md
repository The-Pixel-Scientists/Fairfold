# Impact

Impact lets a funder say what its money is for and see whether it is
working: outcomes, the indicators that measure them, the targets set for a
year or a programme, and the results recorded against them. Trustees see
progress on one page.

It is part of v1.0, and on the demo.

## What this version includes

- Outcomes frameworks: outcomes and their indicators, each with a unit, the
  direction that is better and how its results combine. Every change is kept
  as a version.
- A funder's own words. An indicator that counts something takes the
  funder's name for it, such as "home visits" or "devices".
- Targets for the funder as a whole or for one programme, over any period,
  with a baseline.
- Results recorded by staff, either the funder's own measurement or a figure
  from a grantee's report, which links to the application it was reported
  for and, where staff say so, to the progress report it was in.
- Indicators as questions in a progress report's form. A grantee's answer
  arrives as a figure over the period the report covers, waits for staff to
  accept it, and becomes a result that names the report.
- Indicators as questions in Forms, for a survey or a public form. The form's
  responses page adds the answers up or averages them, over the dates a
  member chooses, and records the figure as a result that names the form.
- Results from a project the charity runs itself, recorded in Activities.
- Results counted from the cases in a service of Case Management: referrals,
  cases started or closed, and cases that reached an outcome. A number from
  1 to 4 is never recorded.
- Progress for each indicator against its target, for every programme or
  one.
- Learning notes on a framework or one of its outcomes.
- Figures grantees report in the applicant portal against the indicators
  their programme has targets for, with up to ten evidence files each. Staff
  accept a figure, which records it as a result linked to the grant, or ask
  the grantee about it; an accepted figure never changes.
- Five tables in the [warehouse](../insight/docs/data-contracts.md), so
  results can be reported on with everything else.

## What comes later

- Results recorded by themselves on a schedule. Someone records each one now.

## Switching it on

No tenant has this tool until a tenant admin or the operator switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)), under
**Settings**, **Modules**. Switching it off keeps its data, which returns
when it is switched back on. The [guides](docs/README.md) say who can do
what.

Like every Fairfold tool, it works on its own or alongside the others, on
the shared platform: accounts and permissions, an audit log, the shared
record of organisations and people, and the data warehouse. A funder that
also uses Grants can set targets and record results for each
programme. See the [project README](../../README.md) for the whole suite.

Code name: `impact`.

## What belongs to this module

| What                             | Where                                               |
| -------------------------------- | --------------------------------------------------- |
| Database schema                  | `impact`                                            |
| Migrations                       | `packages/db/migrations/NNNN_impact_<description>/` |
| Field classification             | `packages/db/classification/impact.ts`              |
| Generated database types         | `packages/db/src/generated/impact.ts`               |
| Published contracts              | `modules/impact/src/contracts/`                     |
| Routes and services              | `modules/impact/src/server/`                        |
| Staff screens                    | `modules/impact/src/console/`                       |
| Applicant and respondent screens | `modules/impact/src/portal/`                        |
| Warehouse tables                 | `packages/domain/src/warehouse/impact.ts`           |
| Guides                           | `modules/impact/docs/`                              |

Its entry points, `@pixel-scientists/impact/contracts`, `/server`, `/console`
and `/portal`, follow the same import rules as every module's (see the
[party module](../party/README.md#entry-points)), and `pnpm check` enforces
them. It holds a programme's or an application's id without a foreign key,
and checks each through the grants module's server contract
([ADR 0016](../../docs/adr/0016-modular-suite-and-shared-warehouse.md)).
