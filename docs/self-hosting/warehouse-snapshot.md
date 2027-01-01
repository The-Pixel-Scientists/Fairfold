# Load the warehouse snapshot into PostgreSQL

This page is for a data person. It shows how to take a funder's data out of
Fairfold as one SQL file, load it into your own PostgreSQL, and join
awards to organisations and dates. You need `psql` and PostgreSQL 16 or later.

The snapshot is a copy of the data, with every version Fairfold has kept, as it
stands when you download it. It does not update. Download a new one when you
want fresh numbers, or set up a [feed](#keep-a-warehouse-up-to-date) that
sends the same tables to BigQuery or PostgreSQL on a schedule.

## Get the snapshot

You need the **Administrator** role at the funder.

1. Sign in to the console and choose **Data** in the main navigation.
2. Under **Warehouse snapshot**, choose **Download warehouse snapshot**.
3. The browser saves one file named after the funder's address, such as
   `northfield-warehouse-snapshot.sql`. The page says "Saved" and the file's
   name.

Each download is recorded in the audit log as "platform.warehouse.exported",
with the number of rows in each table. If your data makes a file over 50 MB,
the page does not make it. It asks you to contact the operator for a copy.

The file is plain text. You can open it in an editor and read it before you
load it.

## What the snapshot holds

The tables of one funder, the one whose administrator downloaded it, laid out
as a star schema. Each name says what kind of table it is:

- `dim_` tables are things: organisations, people, programmes, rounds, forms
  and outcomes frameworks;
- `fct_` tables are events and amounts: applications, awards, scores,
  instalments, payments and results;
- `brg_` tables join two things many to many, such as an application and its
  countries;
- `agg_` tables are totals worked out in advance.

These names, and the columns below, are fixed. A change to them comes with a
new model version (the file's header says which) and a line in the release
notes, so your own queries and dashboards keep working.

### Every row is a version

Fairfold keeps a version of a row each time it changes. Every table but
`dim_date` and the `agg_` tables holds every version, not just the current
one, so you can see how any grant, organisation or payment stood on any day.
Each such table has:

| Column           | What it holds                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `<thing>_sk`     | The version's own key, such as `organisation_sk`. The table's primary key                   |
| `<thing>_id`     | Fairfold's id for the thing, the same in every version, such as `organisation_id`           |
| `valid_from`     | When this version was kept                                                                  |
| `valid_to`       | When the next version replaced it, or empty for the current version                         |
| `is_current`     | `true` for the version in force now                                                         |
| `<dimension>_sk` | Beside each id of a `dim_` table, the version of that thing in force when this row happened |

A view named after each such table with `_current` on the end, such as
`dim_organisation_current`, holds only the current versions. Start with the
views unless you want history.

Fairfold starts keeping versions the first time a snapshot or a feed is made,
so everything before that is in each row's first version. A column added to
the model later is empty in versions kept before it existed.

### The tables

| Table                           | One row for                                                                                                                       | Useful columns                                                                                                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dim_organisation`              | Every organisation                                                                                                                | `organisation_id`, `name`, `legal_form`, `org_id` (such as `GB-CHC-1187654`), `org_id_verified`, `website`, `status`, and a column for each verified register number (below)                                                        |
| `brg_organisation_identifier`   | Every identifier of every organisation, on any register                                                                           | `organisation_id`, `scheme` (an org-id.guide code, such as `GB-COH` or `US-EIN`), `identifier`, `verified`, `verified_at`                                                                                                           |
| `brg_organisation_field`        | Each choice an organisation holds in one of your own list or yes-or-no fields, and each value of your other fields                | `organisation_id`, `field` (the field's key), `field_label`, `field_type`, `value` (the choice's key, `yes` or `no`, or the value), `value_label`, `value_number`, `value_minor`, `currency`, `value_date`                          |
| `dim_person`                    | Every person, applicants and staff alike, with no names or contact details                                                        | `person_id`, `status`, `created_at`                                                                                                                                                                                                 |
| `dim_programme`                 | Every grants programme, whatever its status                                                                                       | `programme_id`, `title`, `summary`, `status`, `source_module`                                                                                                                                                                       |
| `fct_commitment`                | Every released award                                                                                                              | `commitment_id`, `programme_id`, `organisation_id`, `amount_minor`, `current_amount_minor`, `currency`, `committed_on`, `source_module`                                                                                             |
| `dim_date`                      | Every day from the first commitment's day to the last                                                                             | `date`, `year`, `quarter`, `month`, `fiscal_year`, `fiscal_quarter`                                                                                                                                                                 |
| `agg_commitment_month`          | Released awards added up by programme, month and currency, from current awards                                                    | `month`, `programme_id`, `currency`, `awards`, `amount_minor`                                                                                                                                                                       |
| `dim_round`                     | Every round                                                                                                                       | `round_id`, `programme_id`, `title`, `opens_at`, `closes_at`, `budget_minor`, `award_min_minor`, `award_max_minor`, `currency`                                                                                                      |
| `fct_application`               | Every submitted or withdrawn application, without its answers                                                                     | `application_id`, `round_id`, `organisation_id`, `applicant_person_id`, `applicant_kind`, `status`, `submitted_at`, `submitted_late`, `withdrawn_at`, `outcome`, `commitment_id`                                                    |
| `fct_score`                     | Each criterion's score in a submitted review                                                                                      | `application_id`, `round_id`, `criterion`, `weight`, `score`, `submitted_at`                                                                                                                                                        |
| `brg_application_country`       | Each country recorded on a submitted application                                                                                  | `application_id`, `role` (`work` or `benefit`), `country_code` (ISO 3166-1, such as `KE`), `position`                                                                                                                               |
| `brg_application_field`         | Each choice a submitted application holds in one of your own list or yes-or-no fields, and each value of your other fields        | `application_id`, `field` (the field's key), `field_label`, `field_type`, `value` (the choice's key, `yes` or `no`, or the value), `value_label`, `value_number`, `value_minor`, `currency`, `value_date`                           |
| `fct_budget_line`               | Each line of a submitted application's project budget                                                                             | `application_id`, `category`, `year`, `quarter`, `planned_minor`, `contracted_minor`, `actual_minor`                                                                                                                                |
| `fct_instalment`                | Each instalment in a released award's payment schedule                                                                            | `instalment_id`, `application_id`, `commitment_id`, `due_on`, `amount_minor`, `basis`, `condition`, `paid_on`, `sent_at`                                                                                                            |
| `fct_agreement`                 | Each released award's agreement once offered, without its terms                                                                   | `application_id`, `state` (`offered` or `accepted`), `offered_at`, `accepted_at`                                                                                                                                                    |
| `fct_award_condition`           | Each condition on a released award                                                                                                | `application_id`, `title`, `payment_id` (empty for every instalment), `state` (`open`, `met` or `waived`), `decided_at`                                                                                                             |
| `fct_variation`                 | Each variation asked for on a released award, without its reason                                                                  | `application_id`, `award_before_minor`, `award_after_minor`, `status` (`requested`, `applied` or `cancelled`), `settled_at`                                                                                                         |
| `fct_closeout`                  | Each closed award, without its note                                                                                               | `application_id`, `award_minor`, `paid_minor`, `released_minor`, `underspend_minor`, `closed_at`                                                                                                                                    |
| `fct_fellowship`                | Each released award's fellowship, without its title or reviews                                                                    | `application_id`, `host_organisation_id`, `starts_on`, `first_ends_on`, `ends_on`, `time_percent`, `cohort`                                                                                                                         |
| `fct_community_vote`            | Each community vote whose results are published                                                                                   | `round_id`, `kind`, `opens_at`, `closes_at`, `voters`, `ballots`                                                                                                                                                                    |
| `dim_form`                      | Every form in Forms                                                                                                               | `form_id`, `title`, `respondents`, `opens_at`, `closes_at`, `archived_at`                                                                                                                                                           |
| `fct_form_response`             | Every submitted response not marked as spam                                                                                       | `form_response_id`, `form_id`, `route`, `respondent_person_id`, `submitted_at`                                                                                                                                                      |
| `fct_form_answer`               | Each answer in a response to a question classified public or internal                                                             | `response_id`, `form_id`, `field_id`, `question`, `classification`, `value`                                                                                                                                                         |
| `dim_framework`                 | Every outcomes framework, archived ones included                                                                                  | `framework_id`, `name`, `version`, `archived_at`                                                                                                                                                                                    |
| `dim_outcome`                   | Every outcome of a framework                                                                                                      | `outcome_id`, `framework_id`, `name`, `position`                                                                                                                                                                                    |
| `dim_indicator`                 | Every indicator of a framework                                                                                                    | `indicator_id`, `framework_id`, `outcome_id`, `name`, `unit`, `unit_label`, `currency`, `direction`, `aggregation`                                                                                                                  |
| `fct_target`                    | Every target set for an indicator over a period                                                                                   | `indicator_id`, `programme_id`, `period_start`, `period_end`, `baseline`, `target`                                                                                                                                                  |
| `fct_result`                    | Every result recorded for an indicator over a period, without its note or evidence                                                | `indicator_id`, `programme_id`, `application_id`, `period_start`, `period_end`, `value`, `source`                                                                                                                                   |
| `fct_payment`                   | Each payment asked of Payments, without bank details                                                                              | `payment_id`, `source_module`, `source_id` (an `instalment_id` for an instalment), `payee_party_id`, `amount_minor`, `due_on`, `status`, `paid_on`                                                                                  |
| `fct_payment_run`               | Each payment run                                                                                                                  | `payment_run_id`, `status`, `created_at`, `submitted_at`, `released_at`, `paid_on`, `cancelled_at`                                                                                                                                  |
| `brg_payment_run_item`          | Each payment in a payment run                                                                                                     | `run_id`, `payment_id`, `amount_minor`, `currency`                                                                                                                                                                                  |
| `dim_board`                     | Every board, committee or other group that decides                                                                                | `board_id`, `name`, `kind`, `parent_id` (the group it reports to), `quorum`, `archived_at`                                                                                                                                          |
| `brg_seat`                      | Every seat on a group, ended ones included                                                                                        | `board_id`, `person_id`, `role`, `started_on`, `ended_on`, `term_ends_on`                                                                                                                                                           |
| `fct_meeting`                   | Every meeting, without its place or minutes                                                                                       | `meeting_id`, `board_id`, `title`, `held_on`, `status` (`planned`, `held` or `cancelled`), `minutes_approved_at`                                                                                                                    |
| `fct_attendance`                | Each person recorded at a meeting                                                                                                 | `meeting_id`, `board_id`, `held_on`, `person_id`, `status` (`present`, `apologies` or `absent`)                                                                                                                                     |
| `fct_decision`                  | Every decision a group recorded, without its wording                                                                              | `decision_id`, `board_id`, `meeting_id`, `title`, `outcome`, `decided_on`, `votes_for`, `votes_against`, `votes_abstained`                                                                                                          |
| `fct_vote`                      | Each named vote on a decision                                                                                                     | `decision_id`, `board_id`, `decided_on`, `person_id`, `choice` (`for`, `against`, `abstained` or `recused`)                                                                                                                         |
| `brg_decision_organisation`     | Each organisation a decision was about                                                                                            | `decision_id`, `organisation_id`                                                                                                                                                                                                    |
| `dim_delegation_rule`           | Every rule for who may approve what, without its note                                                                             | `delegation_rule_id`, `duty`, `action`, `ceiling_minor`, `approvers`, `holder_kind`, `holder_role`, `holder_team_id`, `holder_board_id`, `ends_on`                                                                                  |
| `dim_risk`                      | Every risk on the register, closed ones included                                                                                  | `risk_id`, `title`, `category`, `board_id`, `response`, `likelihood`, `impact` (both 1 to 5), `target_likelihood`, `target_impact`, `identified_on`, `next_review_on`, `closed_on`                                                  |
| `fct_risk_rating`               | Each time a risk was judged                                                                                                       | `risk_id`, `rated_on`, `likelihood`, `impact`                                                                                                                                                                                       |
| `dim_policy`                    | Every policy, retired ones included, without its wording                                                                          | `policy_id`, `title`, `category`, `board_id`, `next_review_on`, `staff_read`, `trustees_read`, `retired_on`                                                                                                                         |
| `fct_incident`                  | Each incident, without its title or what happened                                                                                 | `incident_id`, `kind`, `severity` (1 to 4), `happened_on`, `reported_on`, `risk_id`, `closed_on`                                                                                                                                    |
| `dim_list`                      | Every CRM list, archived ones included, without its name or description                                                           | `list_id`, `archived_at`, `created_at`                                                                                                                                                                                              |
| `brg_list_member`               | Every organisation and person on a CRM list now; a person is counted, not identified                                              | `list_member_id`, `list_id`, `party_kind`, `organisation_id`, `added_at`                                                                                                                                                            |
| `fct_interaction`               | Every item on a record's timeline, without its summary; a person is counted, not identified                                       | `interaction_id`, `party_kind`, `organisation_id`, `kind`, `recorded_in`, `occurred_at`                                                                                                                                             |
| `brg_relationship`              | Every relationship between two records, ended ones included; a person is counted, not identified                                  | `relationship_id`, `kind`, `kind_label`, `from_kind`, `from_organisation_id`, `to_kind`, `to_organisation_id`, `starts_on`, `ends_on`                                                                                               |
| `fct_merge`                     | Every merge of two records, and every merge undone, without which records they were                                               | `merge_id`, `party_kind`, `action`, `merged_at`                                                                                                                                                                                     |
| `fct_register_check`            | Every lookup of an organisation in a public register, each kept as it was that day, without the register's name or address for it | `register_check_id`, `organisation_id`, `registry`, `outcome`, `registry_status`, `accounts_period_end`, `income_minor`, `income_currency`, `expenditure_minor`, `expenditure_currency`, `accounts_overdue`, `fetched_at`, `latest` |
| `fct_screening`                 | Every sanctions screening; one of a person is counted, not identified                                                             | `screening_id`, `party_kind`, `organisation_id`, `trigger`, `status`, `names_screened`, `matches_raised`, `created_at`, `completed_at`                                                                                              |
| `fct_screening_match`           | Every possible sanctions match with the newest decision on it, without either name or whose it was                                | `screening_match_id`, `screening_id`, `raised_at`, `outcome`, `reason`, `decided_at`                                                                                                                                                |
| `dim_checklist`                 | Every due diligence checklist, archived ones included, without its questions                                                      | `checklist_id`, `name`, `programme_id`, `archived_at`, `created_at`                                                                                                                                                                 |
| `fct_checklist_response`        | Every checklist started for an application, without its answers or files                                                          | `checklist_response_id`, `checklist_id`, `application_id`, `started_at`, `completed_at`                                                                                                                                             |
| `fct_visit`                     | Every monitoring visit, planned ones included, without its findings, follow-up, evidence or who attended                          | `visit_id`, `organisation_id`, `application_id`, `visited_on`, `visit_type`, `planned`                                                                                                                                              |
| `fct_rating`                    | Every risk rating staff gave an organisation, replaced ones included                                                              | `rating_id`, `organisation_id`, `rating`, `rated_at`, `latest`                                                                                                                                                                      |
| `fct_stated_income`             | Every income figure staff entered for an organisation, by the year it is for                                                      | `stated_income_id`, `organisation_id`, `year_end`, `income_minor`, `currency`, `source`, `entered_at`                                                                                                                               |
| `fct_rights_request`            | Every rights request and how it ended, without whose it was or what they wrote                                                    | `rights_request_id`, `kind`, `channel`, `identity_check`, `status`, `received_on`, `due_on`, `closed_on`, `outcome`, `on_time`                                                                                                      |
| `fct_breach`                    | Every breach with its newest risk assessment, without what happened                                                               | `breach_id`, `became_aware_at`, `approx_people`, `approx_records`, `risk_level`, `ico_needed`, `people_needed`, `ico_told_at`, `ico_on_time`, `people_told_at`                                                                      |
| `fct_dpia`                      | Every data protection impact assessment, without its answers, risks or advice                                                     | `dpia_id`, `title`, `status`, `created_at`, `signed_off_at`, `review_on`                                                                                                                                                            |
| `dim_processing_activity`       | Every processing activity the organisation recorded itself, archived ones included                                                | `processing_activity_id`, `name`, `legal_basis`, `special_category_condition`, `archived_at`, `created_at`                                                                                                                          |
| `dim_processor`                 | Every processor the organisation recorded, archived ones included                                                                 | `processor_id`, `name`, `service`, `country_code`, `contract_signed_on`, `transfer_safeguard`, `archived_at`                                                                                                                        |
| `dim_mailing`                   | Every mailing, drafts included, without its subject or words                                                                      | `mailing_id`, `name`, `purpose`, `audience_kind`, `status`, `created_at`, `queued_at`, `completed_at`                                                                                                                               |
| `fct_delivery`                  | Each email of a mailing and what became of it, without who it was for                                                             | `delivery_id`, `mailing_id`, `status`, `reason`, `attempted_at`                                                                                                                                                                     |
| `fct_story`                     | Every story, drafts included, without its title, words or whom it is about                                                        | `story_id`, `status`, `created_at`, `published_at`, `withdrawn_at`                                                                                                                                                                  |
| `dim_event`                     | Every event, cancelled ones included, without its place or description                                                            | `event_id`, `title`, `kind`, `programme_id`, `starts_on`, `ends_on`, `capacity`, `cancelled_at`                                                                                                                                     |
| `fct_event_attendee`            | Each person asked to or at an event, by status, with the event's day and the organisation they came for, without who they are     | `event_attendee_id`, `event_id`, `starts_on`, `organisation_id`, `status`, `source`                                                                                                                                                 |
| `dim_fund_period`               | Each budget period in Fund Accounting                                                                                             | `fund_period_id`, `name`, `starts_on`, `ends_on`, `closed_at`                                                                                                                                                                       |
| `dim_fund`                      | Each fund                                                                                                                         | `fund_id`, `name`, `code`, `fund_type` (your own word), `treatment` (`unrestricted`, `designated`, `restricted` or `endowment`), `currency`, `spend_from`, `spend_by`, `closed_at`                                                  |
| `fct_fund_budget`               | Each budget set for a fund in a period, before approved moves                                                                     | `fund_id`, `period_id`, `amount_minor`, `currency`                                                                                                                                                                                  |
| `fct_fund_allocation`           | Each fund's part of an award, or of a payment with funds of its own                                                               | `fund_id`, `used_by`, `source_kind` (`award`, `award_payment`, `project` or `project_cost`), `source_id`, `amount_minor`, `currency`                                                                                                                           |
| `fct_fund_budget_move`          | Each move between budgets asked for                                                                                               | `from_fund_id`, `from_period_id`, `to_fund_id`, `to_period_id`, `amount_minor`, `status`, `settled_at`                                                                                                                              |
| `fct_fund_accounts_figure`      | What the accounts said was in a fund at the end of a day, as a member copied it. What is left now is not here, because it is worked out when someone looks | `fund_accounts_figure_id`, `fund_id`, `as_at`, `amount_minor`, `overdrawn`, `promised_minor`, `currency`, `created_at` |
| `dim_profile_document`          | Every document on an organisation's own profile at its newest version, archived ones included, without its title or file          | `profile_document_id`, `kind`, `needed`, `versions`, `approved_on`, `expires_on`, `created_at`, `archived_at`                                                                                                                       |
| `fct_profile_year`              | Every financial year on an organisation's own profile, with its figures                                                           | `profile_year_id`, `ended_on`, `currency`, `income_minor`, `spending_minor`, `reserves_minor`, `employees`, `volunteers`, `accounts_checked`                                                                                        |
| `fct_share`                     | Every share a funder asked for and how it ended, without what was shared                                                          | `share_id`, `funder`, `purpose`, `status`, `opened_at`, `closes_on`, `decided_at`, `documents`                                                                                                                                      |
| `fct_profile_request`           | Every profile asked of an organisation, without what came back                                                                    | `profile_request_id`, `organisation_id`, `application_id`, `purpose`, `status`, `created_at`, `closes_on`, `opened_at`, `answered_at`                                                                                               |
| `fct_funding_gap`               | Every gap noted on Funding Map, with the figures of the day, without its title, reason or notes                                   | `funding_gap_id`, `place`, `theme`, `stage`, `closed`, `review_on`, `currency`, `grants_then`, `amount_then_minor`, `own_grants_then`, `own_amount_then_minor`, `created_at`, `closed_at`                                           |
| `dim_opportunity`               | Every fund followed in Bid Manager with its newest fit check, archived ones included                                              | `opportunity_id`, `funder`, `name`, `currency`, `smallest_minor`, `largest_minor`, `opens_on`, `closes_on`, `fit_score`, `ruled_out`, `fit_decision`, `checked_at`, `created_at`, `archived_at`                                     |
| `fct_bid`                       | Every bid and what became of it, without its title or what it says                                                                | `bid_id`, `opportunity_id`, `funder`, `stage`, `state`, `currency`, `asked_minor`, `awarded_minor`, `deadline_on`, `sent_on`, `expected_on`, `decided_on`, `reason`, `created_at`                                                   |
| `fct_bid_report`                | Every report due to a funder on a bid, without its name                                                                           | `bid_report_id`, `bid_id`, `due_on`, `sent_on`                                                                                                                                                                                      |
| `dim_project`                   | Each project of the organisation's own                                                                                            | `project_id`, `reference`, `name`, `project_kind`, `stage`, `phase` (`before`, `during` or `after`), `activity`, `starts_on`, `ends_on`, `currency`, `closed_at`                                                                    |
| `fct_project_milestone`         | Each milestone of a project                                                                                                       | `project_id`, `name`, `due_on`, `done_on`                                                                                                                                                                                           |
| `brg_project_partner`           | Each partner on a project, once for each role                                                                                     | `project_id`, `party_id`, `partner_role`, `from_on`, `to_on`                                                                                                                                                                        |
| `fct_project_budget_line`       | Each line of a project's budget                                                                                                   | `project_id`, `category`, `support_cost`, `amount_minor`                                                                                                                                                                            |
| `fct_project_cost`              | Each cost recorded on a project                                                                                                   | `project_id`, `category`, `support_cost`, `spent_on`, `amount_minor`                                                                                                                                                                |
| `dim_purchase`                  | Each thing a project needs to buy, cancelled ones included                                                                        | `purchase_id`, `project_id`, `title`, `category`, `state` (`open`, `waiting`, `approved`, `contracted` or `cancelled`), `estimate_minor`, `needed_by`, `approved_at`, `cancelled_at`                                                |
| `fct_purchase_quote`            | Each quote recorded for a purchase                                                                                                | `purchase_id`, `supplier_party_id`, `amount_minor`, `received_on`, `valid_until`, `approved`                                                                                                                                        |
| `dim_supplier_contract`         | Each contract with a supplier                                                                                                     | `supplier_contract_id`, `project_id`, `purchase_id`, `supplier_party_id`, `reference`, `title`, `category`, `value_minor`, `currency`, `starts_on`, `ends_on`, `ended_on`                                                           |
| `fct_supplier_contract_payment` | Each payment planned or made under a contract                                                                                     | `contract_id`, `due_on`, `amount_minor`, `status`, `paid_on`                                                                                                                                                                        |
| `fct_grantee_support`           | Each time help was given to a grantee beside its money                                                                            | `grantee_party_id`, `grant_id`, `project_id`, `support_kind`, `given_on`, `minutes`                                                                                                                                                 |
| `dim_fundraising_campaign`      | Each campaign, and each appeal inside one                                                                                         | `fundraising_campaign_id`, `parent_id`, `name`, `campaign_kind`, `starts_on`, `ends_on`, `target_minor`, `currency`, `fund_id`, `closed_at`                                                                                         |
| `fct_fundraising_ask`           | Each sum asked of a trust, a company or a major donor                                                                             | `party_id`, `ask_kind`, `stage`, `outcome` (`open`, `won` or `lost`), `amount_minor`, `currency`, `likelihood`, `decision_on`, `campaign_id`, `fund_id`, `closed_on`                                                                |
| `fct_promised_gift`             | Each regular gift and each pledge                                                                                                 | `promise_kind`, `donor_party_id`, `amount_minor`, `currency`, `frequency`, `method`, `starts_on`, `ends_on`, `stopped_on`, `campaign_id`, `fund_id`                                                                                 |
| `fct_legacy`                    | Each gift left in a will                                                                                                          | `share`, `stage`, `outcome` (`open`, `paid` or `lost`), `told_on`, `estimate_minor`, `currency`, `expected_on`, `campaign_id`, `fund_id`, `closed_on`                                                                               |
| `fct_gift`                      | Each gift that came in, leaving out any taken out since                                                                           | `donor_party_id`, `received_on`, `amount_minor`, `currency`, `method`, `campaign_id`, `fund_id`, `promise_id`, `legacy_id`, `ask_id`                                                                                                |
| `fct_gift_aid_claim`            | Each Gift Aid claim, in pounds                                                                                                    | `number`, `status`, `to_on`, `gifts`, `donations_minor`, `tax_minor`, `sent_on`, `settled_on`, `received_minor`                                                                                                                     |

The impact tables (`dim_framework`, `dim_outcome`, `dim_indicator`,
`fct_target`, `fct_result`) are empty unless the funder uses Impact,
the payment tables (`fct_payment`, `fct_payment_run`,
`brg_payment_run_item`) unless it uses Payments, and the governance tables
(`dim_board` to `fct_incident`) unless it uses Governance. They hold no
minutes, agenda notes, decision wording, account of an incident or anything
from the register of interests. In the same way `dim_list` to `fct_merge` need CRM,
`fct_register_check` to `fct_stated_income` Due Diligence,
`fct_rights_request` to `dim_processor` Data Protection, `dim_mailing` to
`fct_event_attendee` Communications, `dim_profile_document` to
`fct_profile_request` Organisation Profile, `fct_funding_gap` Funding Map, and
`dim_opportunity` to `fct_bid_report` Bid Manager. The first five of those
count people without saying who: a row about a person carries no name and no
id. `dim_fund_period` to `fct_fund_accounts_figure` need Fund Accounting, and say
nothing about who gave a fund or what they asked for. `dim_project` to
`fct_grantee_support` need Activities, and `dim_fundraising_campaign` to
`fct_gift_aid_claim` need Fundraising.

### Joining your own data

`dim_organisation` has a column for each register Fairfold checks numbers
against, holding the organisation's number there once staff have verified it:
`identifier_gb_chc` (Charity Commission for England and Wales),
`identifier_gb_sc` (Scottish charities), `identifier_gb_nic` (Northern Irish
charities), `identifier_gb_coh` (Companies House), `identifier_gb_mpr` (the
FCA Mutuals Public Register) and `identifier_xi_ror` (ROR, for research
organisations). Join your finance system or other data on these rather than
on names. Every other register, overseas ones included, is in
`brg_organisation_identifier`, with whether the number was verified.

Things to know when you query it:

- **Money is whole pence.** `amount_minor` and the `_minor` columns hold minor
  units (1,250,000 is £12,500.00), and `currency` holds the code, `GBP` today.
  Divide by 100 for pounds.
- **An outcome figure is as the funder recorded it.** `value`, `target` and
  `baseline` are numbers with up to 2 decimal places, in the indicator's
  `unit`. For the unit `money` they are whole pence, as everywhere else. How
  to combine an indicator's results is in its `aggregation`: `sum`, `average`
  or `latest`. An empty `programme_id` means the funder's work as a whole.
  `source` is `manual` for the funder's own measurement,
  `monitoring_report` for a figure from a grantee's report, which also names
  the application in `application_id`, `project` for one from the
  organisation's own project, `form` for one worked out from the answers to a
  form, and `casework` for one counted from the cases in a service, which
  `case_service_id` names.
- **`fct_commitment` holds released awards only.** An award that has been decided
  but not released is not in the file, in any table. In `fct_application`,
  `outcome` and `commitment_id` are empty until the decision is released.
- **An award whose offer was withdrawn keeps its row**, for what was paid on it.
  Its `current_amount_minor` is 0, so leave out the rows where it is 0 to count
  or total awards. `agg_commitment_month` leaves them out already.
- **A budget shows the plan to everyone and the award only once released.**
  In `fct_budget_line`, `planned_minor` is what the application asked for,
  by category and year or quarter. `contracted_minor` and `actual_minor` are
  empty until the award is released. `fct_instalment` has an award's
  instalments only once it is released: `basis` is `liability` or
  `contingent`, and `paid_on` is the day staff recorded the payment. An
  instalment sent to Payments has `sent_at` and an empty `paid_on`:
  the day the bank paid is `paid_on` in `fct_payment`, whose `source_id`
  is the instalment's `instalment_id`.
- **An award can change after it is made.** Its amount now is the
  `award_after_minor` of its last `applied` variation, or the commitment's
  `amount_minor` if it has none. A closed award released `released_minor` of
  that. The starter dashboard **Paid and committed by programme** does this
  sum for you.
- **`dim_date` follows the funder's financial year.** The funder sets the month
  its year starts in **Settings**, **General**; it starts as April. So an award
  made in October is in `fiscal_year` 2026, `fiscal_quarter` 3.
- **The forms tables are empty if Forms is switched off** for the funder.
- **A form answer is there only if its question allows it.** Whoever builds a
  form classifies each question. `fct_form_answer` holds answers to questions
  classified public or internal, one row each; answers to personal and
  special category questions, and to questions counted only in reports, are
  never in the file. `value` is text: a number or yes/no as written, and
  choices, amounts, addresses and tables as JSON.
- **Countries are codes.** `brg_application_country` holds two-letter ISO
  3166-1 codes, `work` for where the funded work happens and `benefit` for
  whose people benefit, each in the order staff listed them.
- **Your own fields, of every type.** `brg_organisation_field` and
  `brg_application_field` hold one row for each choice a record holds in one
  of your own list (one choice, a drop-down or tick boxes) or yes-or-no
  fields, and one row for each of its other fields (text, number, money,
  date, email, web address and phone), with the field's name and type and
  the value's words as they are now. `field_type` says which kind a row is.
  A number is also in `value_number`, an amount of money in `value_minor`
  (pence, or the minor unit of `currency`, your base currency) and a date in
  `value_date`, so you can add them up or sort by them. Text arrives as it
  is kept: hidden characters such as control characters and text direction
  marks are taken out when someone saves it, and again on the way into the
  file for anything saved before that. A formula sign at the start is left
  as typed, so a spreadsheet you export to yourself should treat the column
  as text; Fairfold's own CSV downloads already do. Fields on people are not
  in the file, and a choice you have since removed from a field is left out.
  Email and phone fields on organisations do reach it, so if yours hold a
  named person's details, think about who reads your warehouse.
- **`source_module`** says which part of the platform fed a row. Grants is
  `grants`. It lets later modules add rows to `dim_programme` and
  `fct_commitment`.
- **The top of the file says what it is.** The header holds the
  funder's id, the time of the download and `Model version`, which goes up
  whenever a table or column changes.

## What the snapshot leaves out

Unless your funder turns personal data on ([below](#personal-data)), the
snapshot holds none. The code provides this: each table's
columns come from a fixed list, and a column is written only if the platform's
field classification marks every field it comes from as public or internal.
Special category fields never go into the file, whatever anybody chooses. So
the file leaves out:

- names, email addresses, phone numbers and postal addresses of people, and
  of organisations' contacts;
- everything an applicant wrote in an application: answers and uploaded
  files (the project budget's figures are in);
- answers to form questions classified personal or special category;
- reviewers' comments (their scores are in);
- the note and evidence files on an outcome result, descriptions of
  frameworks and outcomes, and learning notes;
- drafts, which are the applicant's unfinished work;
- decisions that have not been released, and anything about them;
- the audit log, and the funder's settings.

Two things for the operator to judge. An organisation's name is in the file, so
a sole trader or small group named after a person puts that name in. And
`applicant_person_id` and `dim_person.person_id` are ids that stand for people. They give
no name, but they link one person's applications together.

### Personal data

Personal data is off for every funder. Somebody who may set up warehouse feeds
can turn it on, on the Data page under **Personal data in your warehouse**.
They have to read a warning, tick a box and confirm it is them, and the page
and the audit log keep who chose and when.

Turned on, the snapshot and every feed hold two more tables:

| Table                      | Holds                                                | Joins to          |
| -------------------------- | ---------------------------------------------------- | ----------------- |
| `dim_person_details`       | names, email address and phone number of each person | `person_id`       |
| `dim_organisation_address` | the address of each organisation                     | `organisation_id` |

They work differently from the rest:

- Fairfold keeps no version of them. Each send replaces both tables with what
  Fairfold holds at that moment, so somebody erased, or merged into another
  record, is gone after the next run.
- Reports and [data contracts](../../modules/insight/docs/data-contracts.md)
  inside Fairfold cannot use them.
- Choices about being contacted are not sent. Do not build a mailing list from
  these tables.

Turned off, every feed that is not archived runs once to empty both tables,
paused feeds too. If the warehouse cannot be reached, Fairfold tries again each
hour until it has worked. Fairfold cannot reach copies you made inside your
warehouse, its backups or time travel, a snapshot already downloaded, a
destination a feed used before you changed it, or what an archived feed sent.
Clearing those is the funder's job.

Equality monitoring answers and other special category data never go, and
there is no setting for it.

## Load it into PostgreSQL

Load it into a fresh database that you control, on your own machine or private
network. The file creates its tables in whichever schema comes first in your
search path (`public`, unless you changed it), so a database of its own is the
safest place.

With `psql` installed and a server you can reach:

```sh
createdb warehouse
psql -v ON_ERROR_STOP=1 -d warehouse -f northfield-warehouse-snapshot.sql
```

If you have Docker and no PostgreSQL, start a throwaway server and load the
file into it. Choose your own password, and keep the port on your machine only:

```sh
docker run --detach --name warehouse-db --env POSTGRES_PASSWORD=choose-a-password \
  --publish 127.0.0.1:55433:5432 postgres:16
docker exec warehouse-db psql -U postgres -c "CREATE DATABASE warehouse"
docker exec -i warehouse-db psql -U postgres -d warehouse -v ON_ERROR_STOP=1 -f - \
  < northfield-warehouse-snapshot.sql
```

You should see `BEGIN`, a `CREATE TABLE` for each table, a `COPY` with a row
count for each, a `CREATE VIEW` for each table's current rows, and `COMMIT`:

```
SET
BEGIN
CREATE TABLE   (once a table)
COPY 8
COPY 3
COPY 13
...
CREATE VIEW    (once a table that keeps history)
COMMIT
```

The counts are for the demo journey's data. Yours will differ, and match the
rows the audit event recorded.

### How the load works, and why it is safe

- The whole file runs in one transaction. `-v ON_ERROR_STOP=1` stops at the
  first error, and nothing is kept unless the file reaches `COMMIT`.
- The file sets `client_encoding` to UTF-8 itself, so your machine's language
  settings cannot change what a value loads as.
- Rows come in `COPY ... FROM stdin` blocks, not as `INSERT` statements. Every
  value is escaped for that format: a backslash, tab, new line or carriage
  return is written as an escape, so no value can end its block and run as SQL.
  The platform's tests load hostile values (a lone `\.`, `\N`, tabs, new lines,
  a quote followed by SQL) into a fresh PostgreSQL 16 with `psql` and get them
  back exactly.
- Table and column names come only from the platform's fixed model, never from
  data.

### If the load fails

| What you see                                            | What it means                                                                                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ERROR:  relation "dim_organisation" already exists`    | You loaded into a database that already has the tables, perhaps from an earlier snapshot. Load into a new database. Nothing was changed, because the file runs in one transaction |
| `psql: error: ... No such file or directory`            | `psql` could not find the file. Check the folder you are in, or give the whole path                                                                                               |
| A `COPY 0` for `fct_commitment` and an empty `dim_date` | No decision has been released yet, so there are no commitments. Release a round's decisions in the console, then download again                                                   |
| The page says the snapshot is larger than 50 MB         | Ask the operator for a copy                                                                                                                                                       |

## Join awards to organisations and dates

Each award is a row in `fct_commitment`. It points to its programme and its
organisation, and its `committed_on` day is a row in `dim_date`. This query
lists every award as it stands now, with all three:

```sql
SELECT o.name AS organisation,
       o.org_id,
       p.title AS programme,
       (c.amount_minor / 100.0)::numeric(14,2) AS amount,
       c.currency,
       c.committed_on,
       d.fiscal_year,
       d.fiscal_quarter
FROM fct_commitment_current c
JOIN dim_organisation_current o ON o.organisation_id = c.organisation_id
JOIN dim_programme_current p ON p.programme_id = c.programme_id
JOIN dim_date d ON d.date = c.committed_on
WHERE c.current_amount_minor > 0
ORDER BY c.committed_on, o.name;
```

Run it with `psql -d warehouse`, or with Docker:

```sh
docker exec -it warehouse-db psql -U postgres -d warehouse
```

On the demo journey's data, it gives the two awards:

```
     organisation      |     org_id     |       programme       |  amount  | currency | committed_on | fiscal_year | fiscal_quarter
-----------------------+----------------+-----------------------+----------+----------+--------------+-------------+----------------
 Mill Lane Music Group | GB-CHC-1203348 | Community Spaces Fund | 12500.00 | GBP      | 2026-10-23   |        2026 |              3
 Westgate Village Hall | GB-CHC-1203344 | Community Spaces Fund |  7500.00 | GBP      | 2026-10-23   |        2026 |              3
(2 rows)
```

To see each award with the organisation as it was when the award was made,
join on the version instead of the id:

```sql
SELECT o.name AS organisation_then, c.committed_on, c.amount_minor
FROM fct_commitment_current c
JOIN dim_organisation o ON o.organisation_sk = c.organisation_sk;
```

Two more questions to start with. The total awarded in each quarter of the
financial year, by programme:

```sql
SELECT d.fiscal_year,
       d.fiscal_quarter,
       p.title AS programme,
       count(*) AS awards,
       (sum(c.amount_minor) / 100.0)::numeric(14,2) AS total
FROM fct_commitment_current c
JOIN dim_programme_current p ON p.programme_id = c.programme_id
JOIN dim_date d ON d.date = c.committed_on
WHERE c.current_amount_minor > 0
GROUP BY d.fiscal_year, d.fiscal_quarter, p.title
ORDER BY d.fiscal_year, d.fiscal_quarter, p.title;
```

And, for each round, how much of its budget has been committed:

```sql
SELECT r.title AS round,
       (r.budget_minor / 100.0)::numeric(14,2) AS budget,
       count(a.application_id) AS applications,
       count(c.commitment_id) AS awards,
       (coalesce(sum(c.amount_minor), 0) / 100.0)::numeric(14,2) AS committed
FROM dim_round_current r
LEFT JOIN fct_application_current a ON a.round_id = r.round_id
LEFT JOIN fct_commitment_current c ON c.commitment_id = a.commitment_id AND c.current_amount_minor > 0
GROUP BY r.round_id, r.title, r.budget_minor
ORDER BY r.title;
```

And how a round's applications stood on the last day of March 2026:

```sql
SELECT a.status, a.outcome, count(*)
FROM fct_application a
WHERE a.valid_from <= '2026-03-31 23:59:59+00'
  AND (a.valid_to IS NULL OR a.valid_to > '2026-03-31 23:59:59+00')
GROUP BY a.status, a.outcome;
```

## Clean up

If you used the throwaway server, remove it, and the snapshot with it:

```sh
docker rm --force warehouse-db
```

Delete the `.sql` file too when you have finished with it. It is a copy of your
funder's data, and nothing in it expires.

## What the snapshot is not

It is not a backup: it holds the warehouse tables only, and nothing in it can
restore the platform. It is not a scheduled feed: each download is the whole
history at that moment. For one that keeps itself current, see below.

## Keep a warehouse up to date

A feed sends the same tables to your own BigQuery dataset or PostgreSQL schema,
so nobody has to download anything. A tenant admin sets feeds up on the Data
page, under Warehouse feeds, up to five per funder, and chooses how often each
one runs:

- **Soon after a change:** within about ten minutes of a record changing, and
  once a day whether or not anything has. Nothing runs while nothing changes.
- **Every hour** or **Once a day.**
- **Paused.**

The design is in [ADR 0061](../adr/0061-warehouse-feeds.md) and
[ADR 0085](../adr/0085-feeds-soon-after-a-change.md).

The first run sends every table whole. Later runs send only the rows that
changed since the last good run, and a run with nothing to send does not
connect at all. Changing a feed's destination, or a Fairfold release that
changes the model, makes the next run send everything again.

A run reads only the tools whose records have changed since the last one, which
it learns from the audit log, and its history says which it checked. Once a day,
and whenever you press **Send now**, it reads every tool.

BigQuery charges for loads and queries under your own project. A feed that sends
soon after a change makes more of both than a daily one, so check your project's
quotas and billing before you choose it for a busy funder.

Each destination gets the tables above, the `_current` views, and a
`fairfold_feed` table with one row per load: when it ran, the change window it
covered and how many rows it sent. Point your own jobs at `fairfold_feed` to
tell when the copy was last refreshed.

### Before you start: the operator

Feeds stay off until whoever hosts Fairfold sets `TPS_WAREHOUSE_SECRET` (as a
file, `TPS_WAREHOUSE_SECRET_FILE`) in both the API and the worker. It seals
each feed's key or password. Keep a copy in escrow with the other secrets: a
feed sealed under a lost key has to be set up again. The self-host kit's
`./fairfold install` makes it; in the Helm chart it is `secrets.warehouseSecret`.

Two settings are off by default:

- `TPS_WAREHOUSE_HOSTING_IDENTITY=1` lets a BigQuery feed sign in as the
  machine Fairfold runs on, with no key. Only turn it on where that identity
  belongs to the funder, never on a host shared between funders.
- `TPS_WAREHOUSE_PRIVATE_NETWORK=1` lets a PostgreSQL feed reach a private
  address, and lets it connect without TLS. Without it, a feed reaches public
  addresses only, over TLS, with the server's name checked.

### BigQuery

1. Create a dataset. Fairfold reads its location and loads into it.
2. Create a service account and give it **BigQuery Data Editor** on the dataset
   and **BigQuery Job User** on the project.
3. Make a JSON key for it, and paste the key into the feed. Fairfold seals it
   at once; nobody can read it back, not even a tenant admin.

### PostgreSQL

1. Create a user that may create a schema in the database, or create the
   schema yourself and let the user create tables in it.
2. Make sure the server accepts TLS with a certificate for the host name you
   give the feed.
3. Give the feed the host, port, database, schema, user and password.

Each run happens in one transaction, so a failed run leaves the last good copy
as it was.

### When a run fails

The Data page shows the last run of each feed, and its history. A failed run
says why in plain words, for example that the key was refused, the account is
not allowed to write, or the server could not be reached. Fix the cause and
press **Send now**, or wait for the next scheduled run.

## Figures that come back

A feed can work the other way too. Put a table beside the ones the feed sends,
with a score, a band or a forecast in it, and Fairfold shows each figure on the
organisation, application or grant it is about. Staff set it up on the Data
page, under **Figures from your warehouse**: see
[Figures from your own warehouse](../admin/figures-from-your-warehouse.md). The
design is in [ADR 0130](../adr/0130-figures-back-from-a-funders-warehouse.md).

### Lay out the table

A table or a view, in the same dataset or schema as the feed's tables, with one
row for each record:

| organisation_id | risk_band | expected_income | as_of |
| --- | --- | --- | --- |
| 0190a2f0-0000-7000-8000-00000000000a | High | 125000.50 | 2026-12-28 |
| 0190a2f0-0000-7000-8000-00000000000b | Low | | 2026-12-28 |

- **The id is Fairfold's own.** For organisations it is `organisation_id`, from
  `dim_organisation`. For applications and grants it is `application_id`, from
  `fct_application`. To start from a charity number, join on the
  [register columns](#joining-your-own-data) of `dim_organisation_current`.
- **One row for each record.** If an id is on two rows, neither is used.
- **An empty cell shows nothing** for that figure.
- **Dates** are dates or timestamps, or text that starts `YYYY-MM-DD`.
- **Money is in whole units of your base currency,** with a point for pence, such
  as `1200.50`. This differs from the `_minor` columns the feed sends, which are
  in pence.
- **Yes or no** can be a boolean, `1` or `0`, or `yes` or `no`.
- **A list** holds the words of each choice. Capital letters do not matter.
- **Text** can be up to 500 characters. Longer text is left out.
- **Names** of tables and columns are up to 63 letters, digits and underscores,
  and do not start with a digit. Do not begin a table's name with `dim_`, `fct_`,
  `brg_`, `agg_` or `fairfold_`, which later releases may use.

A table can have up to 50,000 rows, and columns Fairfold is not told about are
ignored. Do not put a person's details in the ones it is.

For example, in PostgreSQL, with your own model's scores in `analysis.scores`:

```sql
CREATE VIEW fairfold.organisation_risk AS
SELECT o.organisation_id, s.band AS risk_band, s.scored_on AS as_of
FROM analysis.scores s
JOIN fairfold.dim_organisation_current o ON o.identifier_gb_chc = s.charity_number;

GRANT SELECT ON fairfold.organisation_risk TO fairfold_feed;
```

### What the feed's account needs

- **BigQuery:** the two roles it has already. A view that reads another dataset
  has to be an authorised view of it, or the account needs **BigQuery Data
  Viewer** there.
- **PostgreSQL:** `SELECT` on the table or view, as above. Reading a view needs no
  rights on what is behind it.

Each read is one query. On BigQuery it is billed to your project like any other,
so a large or slow view is better saved as a table on a schedule.

### What happens after a read

Fairfold then shows what the table says and no more: a record whose row has gone
loses its figures. If the table is empty, or none of its ids is a record here,
nothing changes and the read says why. Fairfold tries again an hour after a read
that failed.

The figures come back to you in the next run of the feed, in
`brg_organisation_field` and `brg_application_field`, with a `field` that starts
`wh_`. As every row there is a version, they say what Fairfold was showing on any
day.
