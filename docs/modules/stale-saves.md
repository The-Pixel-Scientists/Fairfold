# Saves from an out-of-date copy

## What it is for

Two people open the same record. One saves, then the other. Without a check,
the second save replaces the first and nobody is told. With it, the second
person is told once, keeps what they typed, and can save again to replace what
is there.

The design is in [ADR 0089](../adr/0089-telling-someone-a-record-has-changed.md)
(proposed).

## Today

On the edit forms for organisations, people, programmes, rounds, funds,
projects, bids, funders, kept answers, cases and their clients, members,
volunteers, roles, shifts, vacancies, candidates, visits, mailings, templates,
stories, events, outcomes, boards and their registers, and impact assessments.
Also on gifts, promises, legacies, campaigns and asks; purchases and supplier
contracts; the answers in a bid; a programme's business case and standard agreement terms; the draft of a
policy; a case's goals, actions,
appointments, concerns and assessments; the public page; a risk on an award; the
dates of a grant; a bid's reports; a funding gap; the breaches, processing activities, processors, legal holds and
requests in Data Protection; a stage's rubric; a programme's application form and a form in
Forms, while each is a draft; and saved reports. Small lists do not have it.

Lines and lists inside a tool are checked by themselves too: a membership charge, a
member's directory entry and development plan; a volunteer's hours, expenses and
evidence; a project's budget, milestones, shared costs and supplier payments, and help
given to a grantee; an assessment's questions; a contact list, the grants on a logged
email and email logging; a board seat, a meeting's attendance and a trustee's answer
to a proposal; an outcome's target and the figures a grantee reports; the settings for
requests made in the portal; a grant's checklist; and a Gift Aid declaration and a
claim's small donations.

A submission and its grant are saved a part at a time, and each part is checked
by itself: its owner, countries, budget, payments, agreement, conditions, finance
reference, fellowship, partners, rating, further details, board decision, and
each report's due date. So are the budget, countries, colleagues, spending and
report drafts an applicant saves in the portal. A report draft saves itself as it
is written. Once one is refused, nothing more is saved until the person asks.

A few buttons and dialogs write over what a record already says, and are checked
too: moving a bid or an ask to another stage, deciding on a member's development
record, ending a charge on a fund, reviewing a risk in Governance, and saving who came
to a volunteers' shift, an event for members or an interview.

A tool's settings are read and saved as one, so they do more. The page keeps
what a colleague has changed since it was opened, down to one line of a list,
and adds this person's own changes. It tells them only where both changed the
same thing, and then a second save replaces that alone. This is on the settings
of Activities, Bid Manager, Case Management, Due Diligence, Fund Accounting,
Fundraising, Funding Map, Governance, Membership, Payments (money owed),
Recruitment and Volunteers.

In setting up a round, its stages, its flow, the tasks it makes, who may enter it,
its reminders, its report and monitoring forms and whether adjusted scores are used
are each checked by themselves. So are a programme's emails to applicants and the
funder's own fields on it, a label, a saved view, the hosts documents may be on, the
360Giving details, an audit result, the mapping of a history import, and a vote: its
details, its ballot, the words for one project, and its outcome. A reviewer's scores
save themselves. Once one save is refused, nothing more is saved until the reviewer
asks.

The pages an administrator sets Fairfold up on have it too: the menu,
currencies, own fields, look, tools and approvals in Settings; a member's roles
and a team's name; how long data is kept; single sign-on; the question bank;
systems and matchings for imports; warehouse feeds, sources and the choice to
send personal data; API clients, webhooks and agents in Integrations; and the
Field App's settings. So do tasks. A switch or a tick sends the time its list
was read with. When it is refused the page says so and reads the list again, so
the next press is made from what is there now.

Something still as Fairfold ships it has no row, so its time is given as
`AS_SHIPPED`, from `apps/api/src/routes/stale.ts`. That way the first change to
it is checked too.

Publishing a form's draft saves it first, changed or not, so that nobody
publishes what a colleague saved without having seen it.

Approving a policy's draft or a meeting's minutes, and signing off an impact
assessment, are refused in the same way. There the page shows what is there now
and the person approves again, so nobody puts their name to words they have not
read. The form sends `openedAt` and uses `hasChanged()` to tell this refusal
from others. Verifying an organisation's number works the same way: if the number
has changed, the page shows the new one to check.

Where a save went in and its answer was lost, the person's next save from the
same copy goes through. `call()` gives each save an id, and sends the ids that
had no answer with the next one, so a module does nothing. The API then checks
that the last change was that save and nobody else's.

## How a module uses it

### 1. Mark the route

Add `refusesStale: true` to the contract of a `PUT` or `PATCH` that changes one
record, or a `POST` that approves one. Both it and the route that reads the record must answer `updatedAt`,
from the row's own `updated_at`. Read the row again after you write it: an
answer that repeats the old time makes the person's next save look out of date.

### 2. Name the record

Where the API registers the route, say which table and path parameter:

```ts
route(fundsRoutes.updateFund, handlers.updateFund, changeOf('funds.fund', 'fundId')),
```

The tables that can be named are listed in `packages/db/src/last-change.ts`.
Add yours there first.

If the row is part of another record, use `partOf()` from
`apps/api/src/modules/last-changes.ts`, which locks the whole first, as the save
does:

```ts
route(caseRoutes.updateCaseGoal, handlers.updateCaseGoal, partOf(['cases.case', 'caseId'], ['cases.goal', 'goalId'])),
```

If the row's id is not in the path, give `lastChange` a function of your own. It
is passed the path's parameters, the body, and who is saving, for a record only
that person has, such as their own hours. Answer null for somebody else's, so
that it reads as missing.
`apps/api/src/modules/cases.ts` does this for a case's client, and
`apps/api/src/modules/last-changes.ts` for a policy's draft, a form's draft and a
programme's business case.

If one row is changed through several forms, give each form the time of its own
part, so that work on one part refuses nothing on another. An organisation's and
a person's further details, and the details they change themselves in the portal,
take theirs from the value history (`modules/party/src/server/last-changes.ts`).

### 3. Send it from the form

```tsx
const opened = useOpened(fund);
const form = useSubmit(FIELDS, async () => {
  const saved = await opened((options) => call(updateFund, { params: { fundId }, body }, options));
});
```

Call `useOpened()` in the component that holds the form's state, so that both
start from the same copy. Pass it `null` or `undefined` for a new record.

`call()` must be given options on such a route, so a form that forgets them does
not compile. If the form hands its save to a page as a prop, the page passes the
options on.

### A tool's settings

The answer has `updatedAt`, or null until the organisation has saved any. Add the
table to the second list in `packages/db/src/last-change.ts`, and register the
route with `settingsChange('dca.settings')`. Beside the page's other loaders:

```ts
export const saveSettings = keepingOthers<SavedDcaSettings, DcaSettingsInput>({
  load: loadSettings,
  input: (settings) => dcaSettingsSchema.parse(settings),
  send: (body, options) => call(routes.setDcaSettings, { body }, options),
});
```

Then `await saveSettings(settings, { warnDays })`, where `settings` is what the
form was filled from. A form that stays open is filled again from what it
answers, and keeps that. Where a page has several forms, each keeps its own copy,
as another form's save can bring in a colleague's change to what this one shows.
A list is merged a line at a time where every line has a `key`, `code` or `id`,
and is taken whole where not. Two values that only make sense together go in as
a list of one: see `signing` in the Bid Manager's settings.

### A save with no form

A switch or a choice that saves at once has nothing typed to keep. Send the time
read with the list, and wrap the save in `orReadAgain(save, read)`. On a refusal
it reads the page again, so the message stands beside what is there now.

## What breaks if you go around it

- `useOpened()` in a page that stays up while a dialog opens and closes keeps
  the time from the first opening. Put it in the dialog.
  Where the page holds the form itself, call `opened.again(record)` as the form
  opens.
- A write to the row by a nightly job counts as a change. Keep what a job
  records in a table of its own where you can.

## Checklist

- [ ] The contract has `refusesStale: true`, and the answer has `updatedAt`.
- [ ] The handler reads the row again after writing it.
- [ ] The route is registered with `changeOf()` or `lastChange`.
- [ ] The form uses `useOpened()` beside its other state.
- [ ] `apps/api/test/stale-saves.integration.test.ts` passes. It asks every such
      route when its record last changed.
