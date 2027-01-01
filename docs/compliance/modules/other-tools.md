# Every other tool

The tools without a page of their own in this pack, as they stand at v1.2.3.
Each is off until an administrator switches it on, and each has the platform's
controls: permissions checked on the server, row-level security with a
cross-tenant denial test, an audit log, and a retention rule on every column. See
the [platform page](platform.md).

## Personal data each holds

From the records of processing. "Personal" and "Special category" count the
tables whose most sensitive column is of that kind.

| Tool                 | Schema        | Tables | Personal | Special category | What it holds                                                                               | Who it is about                      |
| -------------------- | ------------- | ------ | -------- | ---------------- | ------------------------------------------------------------------------------------------- | ------------------------------------ |
| Payments             | `finance`     | 27     | 5        | 0                | Payees' bank details, payments, and the bank lines matched to them                          | The people and organisations you pay |
| Impact               | `impact`      | 9      | 0        | 0                | Outcomes, targets and results                                                               | None directly                        |
| Governance           | `governance`  | 28     | 14       | 0                | Members of boards, their interests, votes and questions; risks and incidents                | Trustees, committee members, staff   |
| Communications       | `engage`      | 14     | 1        | 0                | Mailings, events, stories and who has gone to a linked mailing service                      | Applicants, contacts                 |
| Integrations         | `connect`     | 15     | 2        | 0                | API clients, webhooks, agents and what they proposed                                        | Applicants, contacts, staff          |
| Activities           | `dca`         | 16     | 3        | 0                | Projects, purchases, suppliers and help given                                               | Suppliers, grantees                  |
| Fund Accounting      | `funds`       | 14     | 1        | 0                | Funds, budgets, balances, charges, and what a donor said about an award                     | Donors                               |
| Recruitment          | `people`      | 21     | 8        | 1                | Applications for jobs, references, interviews, and equality monitoring answers stored apart | Candidates, referees                 |
| Volunteers           | `volunteers`  | 19     | 8        | 0                | Applications, checks seen, shifts, hours and expenses                                       | Volunteers                           |
| Field App            | `field`       | 4      | 3        | 0                | Which phones hold which visits, and what they sent back                                     | Staff, applicants, contacts          |
| Bid Manager          | `finder`      | 19     | 0        | 0                | Funders, bids, deadlines and kept answers                                                   | Contacts, by reference only          |
| Fundraising          | `fundraising` | 18     | 8        | 0                | Gifts, payments received, pledges, legacies and Gift Aid declarations                       | Donors                               |
| Case Management      | `cases`       | 21     | 0        | 12               | Cases, notes, goals, appointments, concerns and documents                                   | Clients, their contacts, staff       |
| Membership           | `membership`  | 20     | 9        | 0                | Members, subscriptions, events and professional development                                 | Members                              |
| Funding Map          | `atlas`       | 12     | 0        | 0                | Grants that funders have published, and which organisations they went to                    | None directly                        |
| Organisation Profile | `passport`    | 18     | 8        | 0                | An organisation's details, people, documents and bank evidence, and what it shared          | Staff, contacts                      |

## What to look at first

- **Case Management** holds the most sensitive data in Fairfold. A case is kept to
  the people and teams on it by row-level security, every reading is audited, and
  emergency access is recorded and checked by somebody else. The proposed
  condition for its special category data is substantial public interest. Write
  your own policy document and DPIA before you use it
  ([guide](../../admin/case-management.md)).
- **Recruitment** keeps equality monitoring answers apart from the application,
  and deletes what it holds about a candidate a set number of months after their
  application ends ([guide](../../admin/recruitment.md)).
- **Volunteers and Membership** each delete records after a number of years you
  choose ([volunteers](../../admin/volunteers.md#how-long-records-are-kept),
  [members](../../admin/membership.md#how-long-records-are-kept)).
- **Payments** keeps bank details that paid somebody for seven years after the
  last payment, through an erasure, as the record of where the money went. A bank's
  file used to match payments is read in the browser and never sent to Fairfold,
  which keeps the day, the amount and the payments of each matched line
  ([guide](../../admin/bank-matching.md)). Gifts sent to an accounts package name
  no donor.
- **Fundraising** keeps a Gift Aid declaration, and what was claimed on it, for
  the six years HMRC asks for, through an erasure as well
  ([ADR 0070](../../adr/0070-records-the-law-keeps-and-legal-holds.md)). It reads
  payments from a charity's own payment service and never takes one. No card number
  or bank account is kept ([ADR 0103](../../adr/0103-payments-coming-in.md)).
- **Communications** can link to your own Mailchimp account, which is off until
  somebody links it. The email address, name and tags of people who agreed then go
  to the United States. Erasing somebody deletes them there too
  ([guide](../../admin/mailing-service.md)).
- **Funding Map** matches published grants on your own server, so no funder or
  publisher learns who has applied to you
  ([ADR 0132](../../adr/0132-who-else-funds-an-organisation.md)).

Each tool's own readme, in `modules/`, says what it leaves out, and
[what v1.2 leaves out](../../demo/mvp1-known-gaps.md) has them in one list.
