# Data contracts

A data contract is a promise about what a tool adds to your warehouse. It
lists the tables and columns the tool may contribute, says how sensitive each
column is, and carries a version number. You can build reports on a contract
and know when it changes.

The warehouse is the copy of your data you download as the
[snapshot](loading-the-snapshot.md). Every contract adds tables to it, and
organisations and people are the shared keys that join them.

## How to read the contract pages

Members with the **Run and view reports and dashboards** permission can open
the data contract pages in Reporting. They list each tool and its contract
version, and for each table its columns, type, source and class ("Public" or
"Internal"). A tool whose contribution is not built yet shows no version.

The pages read the contracts, not your data.

## The rules every contract follows

- **Only public and internal columns.** A contract cannot hold a column
  classed as personal or special category data. The code refuses a contract
  that tries.
- **No names or contact details of people**, unless your organisation
  [turns personal data on](../../../docs/admin/exports.md#personal-data-in-your-warehouse).
  Until then `person` holds an id and a status, with no name, email address or
  phone number.
- **Money is whole minor units with a currency code.** A column such as
  `amount_minor` holds pence for pounds. 1,250,000 with currency `GBP` is
  £12,500. Divide by 100 for pounds.
- **Released decisions only.** A decision is in the warehouse only once it has
  been released. Before then nothing about it is.
- **Programmes are `programme`.** The shared table is `programme`. In charity
  accounts a fund means restricted or unrestricted money: those are in
  `funds_fund`.

## Contracts in this release

Twenty-two tools fill their contract today: the people and organisations tool
(`party`), the grants tool (`grants`), Forms (`forms`), the outcomes tool
(`impact`), Payments (`finance`), Governance (`governance`), CRM (`crm`), Due
Diligence (`assure`), Data Protection (`privacy`), Communications (`engage`),
Fund Accounting (`funds`), Volunteers (`volunteers`), the Field App (`field`),
Organisation Profile (`passport`), Recruitment (`people`), Case Management
(`cases`), Funding Map (`atlas`), Integrations (`connect`), Bid Manager
(`finder`), Activities (`dca`), Fundraising (`fundraising`) and Membership
(`membership`). Other tools join as their contributions are built.

### `party`, version 1

| Table          | One row for                                    | Columns                                                                                    |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `organisation` | Every organisation                             | `id`, `status`, `name`, `legal_form`, `website`, `org_id`, `org_id_verified`, `created_at` |
| `person`       | Every person, with no names or contact details | `id`, `status`, `created_at`                                                               |

`org_id` is the organisation's first identifier as org-id.guide writes it,
such as `GB-CHC-0000001`, or empty if it has none. `org_id_verified` says
whether a member of staff verified it, and is empty if there is no
identifier. All of these columns are internal.

### `grants`, version 2

| Table                    | One row for                                                                  | Columns                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `programme`              | Every programme, whatever its status                                         | `id`, `source_module`, `title`, `summary`, `status`, `created_at`                                                                                                |
| `commitment`             | Every released award                                                         | `id`, `source_module`, `programme_id`, `organisation_id`, `amount_minor`, `current_amount_minor`, `currency`, `committed_on`                                     |
| `grants_round`           | Every round                                                                  | `id`, `programme_id`, `title`, `opens_at`, `closes_at`, `budget_minor`, `award_min_minor`, `award_max_minor`, `currency`, `created_at`                           |
| `grants_application`     | Every submitted or withdrawn application, without its answers                | `id`, `round_id`, `organisation_id`, `applicant_person_id`, `status`, `submitted_at`, `submitted_late`, `withdrawn_at`, `outcome`, `commitment_id`, `created_at` |
| `grants_score`           | Each criterion's score in a submitted review, without the reviewer's comment | `id`, `application_id`, `round_id`, `stage_id`, `assignment_id`, `criterion_id`, `criterion`, `weight`, `score`, `submitted_at`                                  |
| `grants_budget_line`     | Each line of a submitted application's project budget                        | `id`, `application_id`, `category`, `year`, `quarter`, `planned_minor`, `contracted_minor`, `actual_minor`, `position`                                           |
| `grants_payment`         | Each instalment in a released award's payment schedule                       | `id`, `application_id`, `commitment_id`, `due_on`, `amount_minor`, `basis`, `condition`, `paid_on`, `sent_at`, `position`                                        |
| `grants_agreement`       | Each released award's agreement once offered, without its terms              | `id`, `application_id`, `state`, `offered_at`, `accepted_at`                                                                                                     |
| `grants_award_condition` | Each condition on a released award                                           | `id`, `application_id`, `title`, `payment_id`, `state`, `decided_at`, `position`                                                                                 |
| `grants_variation`       | Each variation asked for on a released award, without its reason             | `id`, `application_id`, `award_before_minor`, `award_after_minor`, `status`, `created_at`, `settled_at`                                                          |
| `grants_closeout`        | Each closed award, without its note                                          | `id`, `application_id`, `award_minor`, `paid_minor`, `released_minor`, `underspend_minor`, `closed_at`                                                           |
| `grants_fellowship`      | Each released award's fellowship, without its title or reviews               | `id`, `application_id`, `host_organisation_id`, `starts_on`, `first_ends_on`, `ends_on`, `time_percent`, `cohort`                                                |
| `grants_vote`            | Each community vote whose results are published                              | `id`, `round_id`, `kind`, `opens_at`, `closes_at`, `voters`, `ballots`                                                                                           |

What the less obvious columns mean:

- `source_module` names the tool that fed the row, such as `grants`. It is
  internal. It lets other tools add rows to `programme` and `commitment`
  later.
- `committed_on` is the day the award was released, in your funder's time
  zone.
- `amount_minor` on `commitment` is the award as it was released, and
  `current_amount_minor` is the award as it stands after any approved change
  to it, which is the figure Home and the grants register show for each
  grant; `grants_variation` holds each change. It is 0 once the offer was
  withdrawn, so leave out the rows where it is 0 to count awards. A total of it can still differ
  from "Awarded" on Home in two ways: Home also counts an award that is
  recorded but not yet released, which has no `commitment` row until it is,
  and Home adds awards in other currencies at your rates, where this column
  stays in each award's own currency.
- `organisation_id` on `commitment` is empty where the award is to a person,
  such as a fellowship, since version 2. Joining on it alone leaves those
  awards out.
- `outcome` and `commitment_id` on `grants_application` are empty until the
  decision is released.
- `submitted_late` is true when the application came in after the deadline.
- `criterion` is the label of the scoring criterion, and `weight` its weight.
- `grants_budget_line` and `grants_payment` joined version 1 on 7 December 2026, and the four award tables in v0.5.0. A new table does not change the version.
- A budget line is a category of spending in a `year`, or in one `quarter` of
  it; `quarter` is empty when the line covers the whole year.
  `planned_minor` is what the application asked for. `contracted_minor` and
  `actual_minor` are empty until the award is released, and then until staff
  record them.
- `grants_payment` has no rows for an award until it is released. `basis` is
  `liability` or `contingent`, and `condition` says what a contingent
  instalment depends on. `paid_on` is the day staff recorded it as paid. An
  instalment sent to Payments has a time in `sent_at` and an empty
  `paid_on`: the day the bank paid is on its row in `finance_payment`.
- An award's amount now is the commitment's `current_amount_minor`. An agreement shows once
  offered: `state` is `offered` or `accepted`. A condition with an empty
  `payment_id` holds back every instalment.
- A fellowship's `first_ends_on` is the last day it was set up with, and
  `ends_on` the last day after any extension, return or early end. `cohort` is
  the year it starts unless your team named it.
- A community vote's `voters` and `ballots` are from its last count. No table
  holds a voter, an address or how anybody voted.
- On `programme`, `title` and `summary` are public. On `grants_round`, `title`,
  `opens_at`, `closes_at`, `award_min_minor`, `award_max_minor` and `currency`
  are public. Every other column is internal.

### `forms`, version 1

| Table            | One row for                                                      | Columns                                                                             |
| ---------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `forms_form`     | Every form, archived ones included                               | `id`, `title`, `respondents`, `opens_at`, `closes_at`, `archived_at`, `created_at`  |
| `forms_response` | Every submitted response not marked as spam, without its answers | `id`, `form_id`, `form_version_id`, `route`, `respondent_person_id`, `submitted_at` |

- `respondents` says who may answer a form: `signed_in`, `anonymous` or
  `both`. `route` says how one response came in: `signed_in` or `anonymous`.
- `respondent_person_id` is the person who answered while signed in, and is
  empty for an anonymous response.
- Drafts and responses marked as spam are left out. So are the answers
  themselves for now: each answer is classified question by question, and
  sending only the public and internal ones is still to build.
- Every column is internal. A funder with Forms switched off gets both tables
  empty.

### `dca`, version 1

| Table                  | One row for                                                                                                                | Columns                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dca_project`          | Each project of its own the organisation has, closed ones included                                                         | `id`, `reference`, `name`, `project_kind`, `stage`, `phase`, `activity`, `starts_on`, `ends_on`, `currency`, `closed_at`, `created_at`                               |
| `dca_milestone`        | Each milestone of a project                                                                                                | `id`, `project_id`, `name`, `due_on`, `done_on`                                                                                                                      |
| `dca_partner`          | Each organisation or person outside the staff on a project, once for each role                                             | `id`, `project_id`, `party_id`, `partner_role`, `from_on`, `to_on`                                                                                                   |
| `dca_budget_line`      | Each line of a project's budget                                                                                            | `id`, `project_id`, `category`, `support_cost`, `amount_minor`                                                                                                       |
| `dca_cost`             | Each cost recorded on a project, leaving out any taken out since. What is paid under a contract is in dca_contract_payment | `id`, `project_id`, `category`, `support_cost`, `spent_on`, `amount_minor`                                                                                           |
| `dca_purchase`         | Each thing a project needs to buy, cancelled ones included                                                                 | `id`, `project_id`, `title`, `category`, `state`, `estimate_minor`, `needed_by`, `approved_at`, `cancelled_at`, `created_at`                                         |
| `dca_quote`            | Each quote recorded for a purchase                                                                                         | `id`, `purchase_id`, `supplier_party_id`, `amount_minor`, `received_on`, `valid_until`, `approved`                                                                   |
| `dca_contract`         | Each contract with a supplier, ended ones included                                                                         | `id`, `project_id`, `purchase_id`, `supplier_party_id`, `reference`, `title`, `category`, `value_minor`, `currency`, `signed_on`, `starts_on`, `ends_on`, `ended_on` |
| `dca_contract_payment` | Each payment planned or made under a contract                                                                              | `id`, `contract_id`, `due_on`, `amount_minor`, `status`, `paid_on`                                                                                                   |
| `dca_support`          | Each time help was given to a grantee beside its money                                                                     | `id`, `grantee_party_id`, `grant_id`, `project_id`, `support_kind`, `given_on`, `minutes`                                                                            |

- `project_kind`, `stage`, `activity`, `partner_role`, `category` and
  `support_kind` are the organisation's own words. `phase` says where a stage
  falls in a project's life: `before`, `during` or `after`.
- Amounts are in the project's currency, which is on `dca_project` and
  `dca_contract`. `support_cost` is true where the category counts as a
  support cost in the report on charitable activities.
- What a project has cost is its `dca_cost` rows and the `dca_contract_payment`
  rows that are `paid`, added together.
- `grant_id` is the application's id in the grants tool. A payment asked for
  through Payments is in `finance_payment` too, joined by its `source_id`.
- `state` is `open`, `waiting` for approval, `approved`, `contracted` or
  `cancelled`. `approved` on a quote says it is the one that was approved. A
  purchase below the amount that needs approval goes from `open` straight to
  `contracted`, and none of its quotes is marked.
- What a purchase is needed for, notes, reasons and the names of staff are
  left out. Every column is internal.

### `fundraising`, version 1

| Table                    | One row for                                                                       | Columns                                                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fundraising_campaign`   | Each campaign and each appeal inside one, closed ones included                    | `id`, `parent_id`, `name`, `campaign_kind`, `starts_on`, `ends_on`, `target_minor`, `currency`, `fund_id`, `closed_at`                                                        |
| `fundraising_ask`        | Each sum asked of a trust, a company or a major donor, won and lost ones included | `id`, `party_id`, `ask_kind`, `stage`, `outcome`, `stage_since`, `amount_minor`, `currency`, `likelihood`, `decision_on`, `campaign_id`, `fund_id`, `closed_on`, `created_at` |
| `fundraising_promise`    | Each regular gift and each pledge, stopped ones included                          | `id`, `promise_kind`, `donor_party_id`, `amount_minor`, `currency`, `frequency`, `method`, `starts_on`, `ends_on`, `stopped_on`, `campaign_id`, `fund_id`                     |
| `fundraising_legacy`     | Each gift left in a will                                                          | `id`, `share`, `stage`, `outcome`, `told_on`, `estimate_minor`, `currency`, `expected_on`, `campaign_id`, `fund_id`, `closed_on`                                              |
| `fundraising_gift`       | Each gift that came in, leaving out any taken out since                           | `id`, `donor_party_id`, `received_on`, `amount_minor`, `currency`, `method`, `campaign_id`, `fund_id`, `promise_id`, `legacy_id`, `ask_id`                                    |
| `fundraising_given_back` | Each gift that came in and was given back since, whole or in part                 | `id`, `donor_party_id`, `received_on`, `given_back_on`, `amount_minor`, `currency`, `campaign_id`, `fund_id`                                                                  |
| `fundraising_claim`      | Each Gift Aid claim, in pounds                                                    | `id`, `number`, `status`, `to_on`, `gifts`, `donations_minor`, `tax_minor`, `sent_on`, `settled_on`, `received_minor`                                                         |

- `campaign_kind`, `ask_kind`, `stage` and `method` are the organisation's own
  words. `outcome` says where a stage leaves things: `open`, `won` or `lost`
  for an ask, and `open`, `paid` or `lost` for a legacy.
- Amounts are in the row's own currency. A campaign has raised what its gifts
  come to, with those of the appeals whose `parent_id` it is.
- `amount_minor` on `fundraising_promise` is each payment of a regular gift,
  and the whole of a pledge.
- `tax_minor` is what a Gift Aid claim asks for, after what it gives back.
- `fundraising_gift` leaves out what has been given back, so a closed year
  goes down when one of its gifts is refunded later. To get what Fundraising
  shows as raised in a year, add `fundraising_given_back` by `received_on` and
  take it off by `given_back_on`. Where part of a gift was kept,
  `fundraising_gift` has that part and `fundraising_given_back` the rest. One
  recorded by mistake is in neither.
- `donor_party_id` and `party_id` are ids on the shared record. Notes,
  letters, what a donor said a gift is for, the names of estates, and the names
  and addresses on declarations are left out. Every column is internal.

### `finance`, version 1

| Table                      | One row for                                             | Columns                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance_payment`          | Each payment asked of Payments, cancelled ones included | `id`, `payee_party_id`, `source_module`, `source_kind`, `source_id`, `amount_minor`, `currency`, `due_on`, `status`, `requested_at`, `paid_on`, `cancelled_at` |
| `finance_payment_run`      | Each payment run, cancelled ones included               | `id`, `status`, `created_at`, `submitted_at`, `released_at`, `paid_on`, `cancelled_at`                                                                         |
| `finance_payment_run_item` | Each payment in a payment run                           | `id`, `run_id`, `payment_id`, `amount_minor`, `currency`                                                                                                       |

Bank details, the payment file a run released, and who asked for, approved
or released a payment never reach the warehouse. `source_id` of a payment
the grants tool asked for is the `id` of its row in `grants_payment`. Every
column is internal.

### `funds`, version 1

| Table               | One row for                                                         | Columns                                                                                                                                |
| ------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `funds_period`      | Each budget period, closed ones included                            | `id`, `name`, `starts_on`, `ends_on`, `closed_at`                                                                                      |
| `funds_fund`        | Each fund, closed ones included                                     | `id`, `name`, `code`, `fund_type`, `treatment`, `currency`, `spend_from`, `spend_by`, `closed_at`, `created_at`                        |
| `funds_budget`      | Each budget set for a fund in a period, before approved moves       | `id`, `fund_id`, `period_id`, `amount_minor`, `currency`                                                                               |
| `funds_allocation`  | Each fund's part of an award, or of a payment with funds of its own | `id`, `fund_id`, `used_by`, `source_kind`, `source_id`, `amount_minor`, `currency`, `created_at`                                       |
| `funds_budget_move` | Each move between budgets asked for                                 | `id`, `from_fund_id`, `from_period_id`, `to_fund_id`, `to_period_id`, `amount_minor`, `currency`, `status`, `created_at`, `settled_at` |
| `funds_accounts_figure` | What the accounts said was in a fund at the end of a day, as a member copied it. `overdrawn` means overspent by the amount | `id`, `fund_id`, `as_at`, `amount_minor`, `overdrawn`, `promised_minor`, `currency`, `created_at` |

- `fund_type` is the organisation's own word. `treatment` is how its accounts
  report the fund: `unrestricted`, `designated`, `restricted` or `endowment`.
- A budget now is its `amount_minor`, plus the `applied` moves to that fund
  and period, less the `applied` moves from them.
- `source_id` is an award's or an instalment's id in the grants tool, or a
  project's or one of its costs' in Activities, as `source_kind` says (`award`,
  `award_payment`, `project` or `project_cost`). What is paid is shared between
  the funds in proportion unless a payment has rows of its own.
- Who gave a fund, what they asked for, and the reasons given for a warning
  or a move are left out. Every column is internal.

### `governance`, version 1

| Table                              | One row for                                                                | Columns                                                                                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `governance_board`                 | Every board, committee or other group that decides, archived ones included | `id`, `name`, `kind`, `parent_id`, `quorum`, `archived_at`, `created_at`                                                                                        |
| `governance_seat`                  | Every seat on a group, ended ones included                                 | `id`, `board_id`, `person_id`, `role`, `started_on`, `ended_on`, `term_ends_on`                                                                                 |
| `governance_meeting`               | Every meeting, cancelled ones included                                     | `id`, `board_id`, `title`, `held_on`, `status`, `minutes_approved_at`                                                                                           |
| `governance_attendance`            | Each person recorded at a meeting, present or not                          | `id`, `meeting_id`, `board_id`, `held_on`, `person_id`, `status`                                                                                                |
| `governance_decision`              | Every decision a group recorded                                            | `id`, `board_id`, `meeting_id`, `title`, `outcome`, `decided_on`, `votes_for`, `votes_against`, `votes_abstained`                                               |
| `governance_vote`                  | Each named vote on a decision                                              | `id`, `decision_id`, `board_id`, `decided_on`, `person_id`, `choice`                                                                                            |
| `governance_decision_organisation` | Each organisation a decision was about                                     | `id`, `decision_id`, `organisation_id`                                                                                                                          |
| `governance_delegation_rule`       | Every rule for who may approve what, lapsed ones included                  | `id`, `duty`, `action`, `ceiling_minor`, `currency`, `approvers`, `holder_kind`, `holder_role`, `holder_team_id`, `holder_board_id`, `ends_on`                  |
| `governance_risk`                  | Every risk, closed ones included, as its latest review left it             | `id`, `title`, `category`, `board_id`, `response`, `likelihood`, `impact`, `target_likelihood`, `target_impact`, `identified_on`, `next_review_on`, `closed_on` |
| `governance_risk_rating`           | Each time a risk was judged                                                | `id`, `risk_id`, `rated_on`, `likelihood`, `impact`                                                                                                             |
| `governance_policy`                | Every policy, retired ones included, without its wording                   | `id`, `title`, `category`, `board_id`, `next_review_on`, `staff_read`, `trustees_read`, `retired_on`                                                            |
| `governance_incident`              | Each incident, without its title or what happened                          | `id`, `kind`, `severity`, `happened_on`, `reported_on`, `risk_id`, `closed_on`                                                                                  |

The last four joined version 1 in v1.0. `likelihood` and `impact` run from 1
to 5, and `severity` from 1, the least serious, to 4: your own words for each
level are in the register settings.

Minutes, a meeting's place, agenda notes, a decision's wording, a board's
description, a rule's note, what is written about a risk and everything
written about an incident never reach the warehouse: they are free text
that names people. Nothing from the register of interests does either, nor
which vote was checked against a declared interest. A person is their
`person_id`, which joins to `person`, so a report counts attendance and votes
without naming anyone. Attendance and votes carry their group and day, so a
report can count them by board or by financial year on their own. Every
column is internal. A funder with Governance switched off gets every table
empty.

### `crm`, version 1

| Table              | One row for                                                                                      | Columns                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `crm_list`         | Every CRM list, archived ones included, without its name or description                          | `id`, `archived_at`, `created_at`                                                                                        |
| `crm_list_member`  | Every organisation and person on a CRM list now; a person is counted, not identified             | `id`, `list_id`, `party_kind`, `organisation_id`, `added_at`                                                             |
| `crm_interaction`  | Every item on a record's timeline, without its summary; a person is counted, not identified      | `id`, `party_kind`, `organisation_id`, `kind`, `recorded_in`, `occurred_at`                                              |
| `crm_relationship` | Every relationship between two records, ended ones included; a person is counted, not identified | `id`, `kind`, `kind_label`, `from_kind`, `from_organisation_id`, `to_kind`, `to_organisation_id`, `starts_on`, `ends_on` |
| `crm_merge`        | Every merge of two records, and every merge undone, without which records they were              | `id`, `party_kind`, `action`, `merged_at`                                                                                |

An organisation goes by its `organisation_id`, which joins to `organisation`.
A row about a person says `person` in `party_kind` and carries no id. A
timeline item's summary, a logged email, a list's or segment's name and
description, imports, external ids and who did what never reach the
warehouse. `kind_label` is your own name for a relationship kind you added. Every
column is internal. The tables are empty if you do not use CRM.

### `assure`, version 1

| Table                       | One row for                                                                                                                       | Columns                                                                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assure_register_check`     | Every lookup of an organisation in a public register, each kept as it was that day, without the register's name or address for it | `id`, `organisation_id`, `registry`, `outcome`, `registry_status`, `accounts_period_end`, `income_minor`, `income_currency`, `expenditure_minor`, `expenditure_currency`, `accounts_overdue`, `fetched_at`, `latest` |
| `assure_screening`          | Every sanctions screening; one of a person is counted, not identified                                                             | `id`, `party_kind`, `organisation_id`, `trigger`, `status`, `names_screened`, `matches_raised`, `created_at`, `completed_at`                                                                                         |
| `assure_screening_match`    | Every possible sanctions match with the newest decision on it, without either name or whose it was                                | `id`, `screening_id`, `raised_at`, `outcome`, `reason`, `decided_at`                                                                                                                                                 |
| `assure_checklist`          | Every due diligence checklist, archived ones included, without its questions                                                      | `id`, `name`, `programme_id`, `archived_at`, `created_at`                                                                                                                                                            |
| `assure_checklist_response` | Every checklist started for an application, without its answers or files                                                          | `id`, `checklist_id`, `application_id`, `started_at`, `completed_at`                                                                                                                                                 |
| `assure_visit`              | Every monitoring visit, planned ones included, without its findings, follow-up, evidence or who attended                          | `id`, `organisation_id`, `application_id`, `visited_on`, `visit_type`, `planned`                                                                                                                                     |
| `assure_rating`             | Every risk rating staff gave an organisation, replaced ones included                                                              | `id`, `organisation_id`, `rating`, `rated_at`, `latest`                                                                                                                                                              |
| `assure_income`             | Every income figure staff entered for an organisation, by the year it is for                                                      | `id`, `organisation_id`, `year_end`, `income_minor`, `currency`, `source`, `entered_at`                                                                                                                              |

No name goes: not an officer's, an attendee's or a screened person's, nor the
sanctions entry a name was compared with. A screening of a person says
`person` and carries no id. A checklist's questions and answers, a visit's
findings, files and who did a check stay behind. `latest` marks the newest
lookup of an organisation in each register, and its rating now, so a report
can count each organisation once. A risk rating is your judgement of a
named organisation: treat a warehouse that holds it accordingly. Every
column is internal. The tables are empty if you do not use Due Diligence.

### `privacy`, version 1

| Table                    | One row for                                                                        | Columns                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `privacy_rights_request` | Every rights request and how it ended, without whose it was or what they wrote     | `id`, `kind`, `channel`, `identity_check`, `status`, `received_on`, `due_on`, `closed_on`, `outcome`, `on_time`                                         |
| `privacy_breach`         | Every breach with its newest risk assessment, without what happened                | `id`, `became_aware_at`, `approx_people`, `approx_records`, `risk_level`, `ico_needed`, `people_needed`, `ico_told_at`, `ico_on_time`, `people_told_at` |
| `privacy_dpia`           | Every data protection impact assessment, without its answers, risks or advice      | `id`, `title`, `status`, `created_at`, `signed_off_at`, `review_on`                                                                                     |
| `privacy_activity`       | Every processing activity the organisation recorded itself, archived ones included | `id`, `name`, `legal_basis`, `special_category_condition`, `archived_at`, `created_at`                                                                  |
| `privacy_processor`      | Every processor the organisation recorded, archived ones included                  | `id`, `name`, `service`, `country_code`, `contract_signed_on`, `transfer_safeguard`, `archived_at`                                                      |

Whose rights request it was never goes, not even as an id, and nor does what
they wrote. A breach's description, consequences and measures, the reasoning
behind an assessment, a DPIA's answers, risks and advice, and who dealt with
any of it stay behind. `on_time` says whether a request closed by its due
date, and `ico_on_time` whether the ICO was told within 72 hours of your
becoming aware. Every
column is internal. The tables are empty if you do not use Data Protection.

### `engage`, version 1

| Table                   | One row for                                                                                                                   | Columns                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `engage_mailing`        | Every mailing, drafts included, without its subject or words                                                                  | `id`, `name`, `purpose`, `audience_kind`, `status`, `created_at`, `queued_at`, `completed_at` |
| `engage_delivery`       | Each email of a mailing and what became of it, without who it was for                                                         | `id`, `mailing_id`, `status`, `reason`, `attempted_at`                                        |
| `engage_story`          | Every story, drafts included, without its title, words or whom it is about                                                    | `id`, `status`, `created_at`, `published_at`, `withdrawn_at`                                  |
| `engage_event`          | Every event, cancelled ones included, without its place or description                                                        | `id`, `title`, `kind`, `programme_id`, `starts_on`, `ends_on`, `capacity`, `cancelled_at`     |
| `engage_event_attendee` | Each person asked to or at an event, by status, with the event's day and the organisation they came for, without who they are | `id`, `event_id`, `starts_on`, `organisation_id`, `status`, `source`                          |

No person goes, even as an id: neither who a mailing was for nor who was asked
to an event. A mailing's subject, words and chosen list, a story's title and
words, anyone's consent to a story, and an event's place and description stay
behind. `reason` says why an email was skipped or failed, such as
`no_consent`. Every
column is internal. The tables are empty if you do not use Communications.

### `field`, version 1

| Table              | One row for                               | Columns                                                                                                |
| ------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `field_submission` | Each time a phone sent work to the record | `id`, `record_kind`, `status`, `clash_count`, `photo_count`, `captured_at`, `created_at`, `settled_at` |

`record_kind` is the tool and its word for the record, such as
`assure.visit`. `captured_at` is when the member finished, by the phone's
clock, and `created_at` when it reached the server. Who sent it, on which
phone, about which record and what it said never reach the warehouse. Every
column is internal.

### `passport`, version 1

| Table               | One row for                                                                                            | Columns                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `passport_document` | Every document on the profile at its newest version, archived ones included, without its title or file | `id`, `kind`, `needed`, `versions`, `approved_on`, `expires_on`, `created_at`, `archived_at`                                    |
| `passport_year`     | Every financial year on the profile, with the organisation's own figures for it                        | `id`, `ended_on`, `currency`, `income_minor`, `spending_minor`, `reserves_minor`, `employees`, `volunteers`, `accounts_checked` |
| `passport_share`    | Every share a funder asked for and how it ended, without what was shared                               | `id`, `funder`, `purpose`, `status`, `opened_at`, `closes_on`, `decided_at`, `documents`                                        |
| `passport_request`  | Every profile asked of an organisation, and how far it has got, without what came back                 | `id`, `organisation_id`, `application_id`, `purpose`, `status`, `created_at`, `closes_on`, `opened_at`, `answered_at`           |

The first three are an organisation's own side of Organisation Profile, and
the last is a funder's, so most workspaces fill one or the other. No person
goes, and nor does anything a profile says: its details, contacts, extra
answers and bank evidence, a document's title and file, what was shared or
came back, and why a share was refused stay behind. `documents` counts the
documents that went with a share, not those answered "not held". Every
column is internal. The tables are empty if you do not use Organisation
Profile.

### `cases`, version 1

| Table          | One row for                       | Columns                                                                                                             |
| -------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `case_service` | Each service that takes cases     | `id`, `name`, `archived_at`                                                                                         |
| `case_month`   | One service in one calendar month | `id`, `service_id`, `month`, `referred`, `opened`, `closed`, `declined`, `waiting`, `open`, `wait_days`, `withheld` |

These are counts, for the last three years. No case and no person has a row
here, and nothing else leaves Case Management. A count from 1 to 4 could
point to someone, so it is empty and `withheld` is true. `wait_days` is the
middle wait from referral to opening, and is empty unless five or more cases
opened that month. Every column is internal.

### `atlas`, version 1

| Table       | One row for                                                                                 | Columns                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `atlas_gap` | Every gap noted on the map, with the figures of the day, without its title, reason or notes | `id`, `place`, `theme`, `stage`, `closed`, `review_on`, `currency`, `grants_then`, `amount_then_minor`, `own_grants_then`, `own_amount_then_minor`, `created_at`, `closed_at` |

`place` is the Office for National Statistics code of a nation or region of
the UK, `UK` for all of it, `XX` for somewhere outside it, or empty for a gap
about a cause anywhere. `grants_then` counts other funders' grants in open
data on the day the gap was noted, and `own_grants_then` your own. `closed`
follows the stage: some stages finish a gap. The open grants themselves stay
out, as each source publishes its own file under its own licence. Every
column is internal. The table is empty if you do not use Funding Map.

### `connect`, version 1

| Table            | Rows                          | Columns                                                         |
| ---------------- | ----------------------------- | --------------------------------------------------------------- |
| `agent_proposal` | Each change an agent proposed | `id`, `tool`, `state`, `created_at`, `expires_at`, `settled_at` |

`state` is `waiting`, `made`, `declined`, `withdrawn` or `expired`. Which
record it was about, what it said and who decided stay in Fairfold.

### `finder`, version 1

| Table                | One row for                                                                            | Columns                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finder_opportunity` | Every fund the organisation follows, with its newest fit check, archived ones included | `id`, `funder`, `name`, `currency`, `smallest_minor`, `largest_minor`, `opens_on`, `closes_on`, `fit_score`, `ruled_out`, `fit_decision`, `checked_at`, `created_at`, `archived_at` |
| `finder_bid`         | Every bid, whatever became of it, without its title or what it says                    | `id`, `opportunity_id`, `funder`, `stage`, `state`, `currency`, `asked_minor`, `awarded_minor`, `deadline_on`, `sent_on`, `expected_on`, `decided_on`, `reason`, `created_at`       |
| `finder_report`      | Every report due to a funder on a bid, without its name                                | `id`, `bid_id`, `due_on`, `sent_on`                                                                                                                                                 |

`state` is what the organisation's own `stage` means: `preparing`, `sent`,
`won`, `lost` or `dropped`. `fit_score` is out of 100, `ruled_out` says that a
question that must be a yes was a no, and `fit_decision` is `bid`, `wait` or
`leave`, which a person chose. A bid's title, questions, answers, budget,
notes and files, what the funder said, and who looks after it stay behind, and
so does anybody at a funder. Every column is internal. The tables are empty if
you do not use Bid Manager.

### `impact`, version 1

| Table              | One row for                                                                                    | Columns                                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `impact_framework` | Every outcomes framework, archived ones included                                               | `id`, `name`, `version`, `archived_at`, `created_at`                                                                                                |
| `impact_outcome`   | Every outcome of every framework                                                               | `id`, `framework_id`, `name`, `position`                                                                                                            |
| `impact_indicator` | Every indicator of every framework                                                             | `id`, `framework_id`, `outcome_id`, `name`, `unit`, `unit_label`, `currency`, `direction`, `aggregation`, `position`                                |
| `impact_target`    | Every target: the figure an indicator should reach over a period                               | `id`, `framework_id`, `indicator_id`, `programme_id`, `period_start`, `period_end`, `baseline`, `target`                                            |
| `impact_result`    | Every result: the figure recorded for an indicator over a period, without its note or evidence | `id`, `framework_id`, `indicator_id`, `programme_id`, `application_id`, `report_id`, `project_id`, `form_id`, `case_service_id`, `period_start`, `period_end`, `value`, `source`, `recorded_at` |

What the less obvious columns mean:

- `unit` is what the indicator measures: `count`, `people`, `percentage`,
  `money`, `hours` or `number`. `unit_label` is your own word for what a count
  or a number counts, such as "home visits", and is empty if you gave none.
- `direction` says whether a higher or a lower figure is better, and
  `aggregation` says how an indicator's results combine: `sum`, `average` or
  `latest`.
- `value`, `target` and `baseline` are numbers with up to 2 decimal places.
  For the unit `money` they are whole minor units, as in every other
  contract, and the indicator's `currency` says of which currency. It is empty
  for any other unit.
- `programme_id` joins to `programme`. It is empty for a target or a result
  about your work as a whole.
- `source` is `manual` for your own measurement and `monitoring_report` for a
  figure from a grantee's report. `application_id` then joins to
  `grants_application`, and is empty otherwise. `report_id` is the same for
  every result that came in one progress report, and is empty where none is
  recorded. `source` is `project` for a figure from a project of your own, which
  `project_id` names, `form` for one worked out from the answers to a form,
  which `form_id` names, and `casework` for one counted from the cases in a
  service, which `case_service_id` names.

All of these columns are internal. A result goes as you recorded it, small
figures included: it is your own total about your work, and it would no longer
add up if part of it were withheld. A figure worked out from a form's answers
is one somebody who reads those answers chose to record, and never counts an
answer staff may not read. One counted from cases is never from 1 to 4. The
tables are empty if you do not use Impact.

The platform also adds a `date` table, one row for each day from the first
award to the last, with year, quarter, month, and your financial year and
quarter. It belongs to no tool's contract.

### `volunteers`, version 2

| Table                   | One row for                                                                        | Columns                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `volunteer_role`        | Every volunteering role, drafts and closed ones included, without its description  | `id`, `title`, `status`, `places`, `closes_on`, `created_at`                                             |
| `volunteer`             | Everyone who volunteers, has applied to or has left, once each                     | `id`, `person_id`, `since_on`, `left_on`                                                                 |
| `volunteer_involvement` | Each person's part in each role, from applying to the end, with the stage it is at | `id`, `volunteer_id`, `role_id`, `stage`, `stage_kind`, `source`, `started_on`, `ended_on`, `created_at` |
| `volunteer_shift`       | Every shift, cancelled ones included, without its place or note                    | `id`, `role_id`, `starts_at`, `ends_at`, `places`, `status`                                              |
| `volunteer_booking`     | Each volunteer's place on a shift, given up ones included                          | `id`, `shift_id`, `volunteer_id`, `status`                                                               |
| `volunteer_hours`       | Each entry of time given, confirmed or not, without its note                       | `id`, `volunteer_id`, `role_id`, `worked_on`, `minutes`, `status`                                        |
| `volunteer_expense`     | Each expense claim with what it came to, without its lines or notes                | `id`, `volunteer_id`, `status`, `currency`, `total_minor`, `paid_on`, `created_at`                       |

What anyone wrote about a volunteer never reaches the warehouse, and
neither does anything about checks, references or training: whether a named
person's check has lapsed belongs on the Volunteers pages and nowhere wider.
A person is their `person_id`, which joins to `person`. Since version 2 it is
empty once the record has been cleared at the end of the time it is kept, and
the hours and claims stay. `minutes` is whole minutes, so divide by 60 for hours, and count only the rows whose `status` is
`confirmed` unless you want what is still waiting. Every column is internal.
A funder with Volunteers switched off gets every table empty.

### `people`, version 1

| Table                  | One row for                                                              | Columns                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `vacancy`              | Every job, drafts and cancelled ones included, without its advert or pay | `id`, `title`, `reference`, `status`, `posts`, `contract`, `closes_at`, `opened_at`, `closed_at`, `created_at` |
| `job_application`      | Every application for a job, with the stage it is at and no one named    | `id`, `vacancy_id`, `source`, `heard`, `stage`, `stage_kind`, `applied_at`, `ended_at`                         |
| `job_application_move` | Each time an application moved to a stage, without the note              | `id`, `application_id`, `stage`, `stage_kind`, `reason`, `created_at`                                          |
| `job_interview`        | Every interview time, those nobody took included, without its place      | `id`, `vacancy_id`, `application_id`, `starts_at`, `outcome`                                                   |
| `job_offer`            | Every offer, with how it was answered and not what it was for            | `id`, `application_id`, `status`, `starts_on`, `replied_at`, `created_at`                                      |

An application has no `person_id`, so nothing here joins to `person`: that
someone applied for a job stays on the Recruitment pages. Scores, what anyone
wrote, pay and equality answers stay behind too. Every column is internal. A
funder with Recruitment switched off gets every table empty.

### `membership`, version 1

| Table                | One row for                                                                                                    | Columns                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `member_grade`       | Every grade of membership, those no longer in use included                                                     | `id`, `name`, `who`, `months`, `price_minor`, `development_target`, `archived_at`                                   |
| `member`             | Everyone who has applied or belonged, people and organisations                                                 | `id`, `person_id`, `organisation_id`, `status`, `grade_id`, `joined_on`, `ended_on`, `leaving_reason`, `created_at` |
| `member_application` | Every application to join or to change grade, without its message, its answers or what was said back           | `id`, `member_id`, `kind`, `grade_id`, `source`, `status`, `created_at`, `decided_at`                               |
| `member_term`        | Every term of membership, with the grade it was in                                                             | `id`, `member_id`, `grade_id`, `starts_on`, `ends_on`                                                               |
| `member_charge`      | Every amount a member was asked for, cancelled ones included                                                   | `id`, `member_id`, `kind`, `amount_minor`, `currency`, `due_on`, `status`, `settled_on`, `grade_id`                 |
| `member_payment`     | Every payment recorded towards an amount, with refunds and corrections below nought, and without its reference | `id`, `charge_id`, `kind`, `amount_minor`, `paid_on`                                                                |
| `member_booking`     | Every place a member took at an event, those given up included                                                 | `id`, `event_id`, `member_id`, `status`, `created_at`                                                               |
| `member_activity`    | Every professional development activity a member logged, without its title or what they learned                | `id`, `member_id`, `done_on`, `kind`, `amount`                                                                      |
| `member_review`      | Every member picked for a review of professional development, with how it was decided and not what was said    | `id`, `review_id`, `member_id`, `year_starts_on`, `status`, `decided_at`                                            |

A member is their `person_id` or their `organisation_id`, which join to
`person` and `organisation`. Someone belongs on a day when a `member_term`
covers it and their `ended_on` has not passed. Amounts are in minor units, and
adding up `member_payment` gives what was paid, less refunds and corrections.
What anyone wrote stays behind: messages, plans, what was learned, payment
references and directory entries. Every column is internal. A funder with
Membership switched off gets every table empty.

## What never reaches the warehouse

- **Special category data**, including equality monitoring answers and every
  figure counted from them. The contract rules refuse these whatever the
  settings. Monitoring figures exist only in the
  [monitoring reports](monitoring-reports.md), inside the console.
- **Unreleased decisions,** and anything about them.
- **Application tables as such.** The warehouse holds one row per application
  with its status and outcome. It does not hold what the applicant wrote,
  their budget, their files, reviewers' comments or drafts.
- **The audit log and your settings.**

Names, email addresses, phone numbers and addresses reach it only if you
[turn personal data on](../../../docs/admin/exports.md#personal-data-in-your-warehouse).
That is off unless you choose it.

Two things to judge for yourself. An organisation's name is in the warehouse,
so a sole trader named after themselves puts that name in. And
`applicant_person_id` and `person.id` give no name, but they link one person's
applications together.

## How a contract changes

Each contract has a version number. The version goes up when a change could
break something you built:

- a column or table is removed or renamed;
- a column's type, source or class changes.

Adding a column or table does not break a query that names its columns. The
software's tests check each published version for both kinds of change.

After an upgrade:

1. Open the data contract pages and note each version.
2. If a version went up, compare your queries and dashboards with the pages,
   and fix any that name a removed or renamed column.
3. Download a new snapshot. Its header records the warehouse model version it
   was built from.

The [starter dashboards](starter-dashboards.md) each name the model and
contract versions they target, and refuse to import into a warehouse made
from another model version.
