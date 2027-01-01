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

A tool's settings are read and saved as one, so they do more. The page keeps
what a colleague has changed since it was opened, down to one line of a list,
and adds this person's own changes. It tells them only where both changed the
same thing, and then a second save replaces that alone. This is on the settings
of Activities, Bid Manager, Case Management, Due Diligence, Fund Accounting,
Fundraising, Funding Map, Governance, Membership, Payments (money owed),
Recruitment and Volunteers.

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
from others.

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

If the row's id is not in the path, give `lastChange` a function of your own.
`apps/api/src/modules/cases.ts` does this for a case's client, and
`apps/api/src/modules/last-changes.ts` for a policy's draft, a form's draft and a
programme's business case.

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

## What breaks if you go around it

- `useOpened()` in a page that stays up while a dialog opens and closes keeps
  the time from the first opening. Put it in the dialog.
- A write to the row by a nightly job counts as a change. Keep what a job
  records in a table of its own where you can.

## Checklist

- [ ] The contract has `refusesStale: true`, and the answer has `updatedAt`.
- [ ] The handler reads the row again after writing it.
- [ ] The route is registered with `changeOf()` or `lastChange`.
- [ ] The form uses `useOpened()` beside its other state.
- [ ] `apps/api/test/stale-saves.integration.test.ts` passes. It asks every such
      route when its record last changed.
