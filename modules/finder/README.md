# Bid Manager

**First version, new in v1.0.** For organisations that apply for grants. It keeps
the funders they might ask, works out with them whether a fund is worth
bidding for, sees each bid from an idea to a result, and shows how they have
done over the years.

Like every Fairfold tool, Bid Manager works on its own or alongside the
others. It runs on the shared platform: accounts and permissions, an audit
log, the shared record of organisations and people, and the data warehouse.
See the [project README](../../README.md) for the whole suite and what is
built today.

Code name: `finder`.

## What is built

- **What needs doing** on the first page, and on Home: bids to sign off, late
  and due ones, reports owed to funders, funds about to close, and kept
  answers due another read.
- **Funders**, with what they are like, who to speak to, what they have open
  and every bid made to them. **Find funders** suggests others whose published
  grants went to work like theirs, from the
  [Funding Map](../atlas/README.md).
- **Funds**, with dates and amounts, and a **fit check** of the organisation's
  own questions. The score is added up. Whether to bid is somebody's to say.
- **Bids**, as a list and as a board of the organisation's own stages. Each has
  the funder's questions with limits counted as they are answered, a budget by
  year and by who pays, files, notes, tasks and a history. Once a bid is sent,
  what it says no longer changes.
- **Signing off** through the platform's approvals: every bid, those over an
  amount, or none. A bid changed afterwards needs signing off again.
- **Kept answers**, with every version, a day to read each again, and the bids
  that started from it. The [Organisation Profile](../passport/README.md)
  offers text to start from too.
- **Results**: what was awarded, why, what the funder said, what to do
  differently, and the reports a funder is due.
- **Figures**: win rate and money won for each financial year, split by funder,
  reason or person, with the days it usually takes to hear.
- **Settings**: stages, fit questions, lists, how soon something shows as due,
  the sign-off rule, and what Find funders looks for.

The reasoning is in
[ADR 0087](../../docs/adr/0087-bids-a-charity-writes.md).

## What is not built yet

- Sending a bid. The organisation sends it the way the funder asks, and records
  the day.
- Emailing anybody about a deadline.
- Adding up amounts in different currencies. Bids in others are counted, and
  the page says they are left out of the money.
- Linking a funder here to an organisation in CRM.

## Switching it on

No tenant has Bid Manager unless a tenant admin switches it on under Settings,
Modules ([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it
off keeps its data.

## Who can do what

| Permission               | What it allows                                              | Roles that have it by default            |
| ------------------------ | ----------------------------------------------------------- | ---------------------------------------- |
| `finder.bids.read`       | See every page                                              | Tenant admin, bid manager, bid signatory |
| `finder.bids.manage`     | Add funders and funds, write and move bids, keep answers    | Tenant admin, bid manager                |
| `finder.bids.sign_off`   | Sign a bid off or turn it back, except one they put forward | Bid signatory                            |
| `finder.settings.manage` | Set the sign-off rule, stages, fit questions and lists      | Tenant admin                             |

A tenant admin keeps the sign-off rule, so does not sign off without the other
role.

## People and their rights

A contact at a funder is a link to the shared record of people, where their
name and address are kept. Their subject access copy lists the funder and what
they do there, erasing them takes the contact away, and merging two records of
one person moves it.

The words of a bid, an answer, a note and a funder's feedback are the
organisation's to keep free of names, and each box says so. The other names are
colleagues': who looks after a bid, wrote a note or signed one off.

## What belongs to this module

| What                     | Where                                               |
| ------------------------ | --------------------------------------------------- |
| Database schema          | `finder`                                            |
| Migrations               | `packages/db/migrations/NNNN_finder_<description>/` |
| Field classification     | `packages/db/classification/finder.ts`              |
| Generated database types | `packages/db/src/generated/finder.ts`               |
| Published contracts      | `modules/finder/src/contracts/`                     |
| Routes and services      | `modules/finder/src/server/`                        |
| Staff screens            | `modules/finder/src/console/`                       |
| Demo data                | `packages/db/seed/scenarios/demo/bids.ts`           |
| Admin guide              | `docs/admin/bid-manager.md`                         |

Its entry points, `@pixel-scientists/finder/contracts`, `/server` and
`/console`, follow the same import rules as every module's (see the
[party module](../party/README.md#entry-points)), and `pnpm check` enforces
them.
