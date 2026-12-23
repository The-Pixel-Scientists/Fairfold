# Field App

**A first version is built, for v1.1.** It works with synthetic data only until
independent testing is done, like the rest of Fairfold.

Field App is for work where there is no signal. A member of staff takes a
record out on a phone, fills it in and photographs what they see, and sends it
back when a signal returns. It starts with Due Diligence's monitoring visits.

It is a page of the console that a phone puts on its home screen. There is
nothing to install from an app store. It runs in up-to-date versions of
Safari, Chrome, Edge and Firefox.

Code name: `field`. The design is
[ADR 0080](../../docs/adr/0080-working-without-a-signal.md), and the guide for
administrators is [Field App](../../docs/admin/field-app.md).

## What is built

- **Taking records out.** A phone offers the planned visits its member is
  going on. Each one taken out brings the people to meet, the visit's
  checklist and the answers so far, and nothing else.
- **Working without a signal.** The page opens, unlocks and saves with no
  connection. It says so only once every file it needs is on the phone.
- **Photos.** Made smaller on the phone, with the place they were taken
  removed, and scanned like any other upload when they arrive.
- **What has not been sent.** Shown first on every screen, on the lock screen
  and, where the phone allows it, as a number on the icon.
- **Sending.** Records go one by one, by themselves, once the page is open,
  unlocked and connected. A send repeated after a lost reply counts once.
- **Two people, one answer.** Only what was changed on the phone goes back.
  Where a colleague changed the same answer meanwhile, nothing is overwritten:
  someone sees both and picks, or writes a new one.
- **A lost phone.** Everything on it is sealed under a passcode, runs out
  after a set number of days, and is erased after too many wrong tries.
  Stopping a phone erases it when it is next online.
- **The office side.** What is ready to take out, what waits for a choice,
  every send with its history, every phone, 12 months of figures, and the
  settings.

## For a tool that wants its records on a phone

Return a `FieldSource` for each kind of record from the tool's own
composition (`fieldSources`, as Due Diligence does in
[`fieldwork.ts`](../assure/src/server/visits/fieldwork.ts)). It says which
records a member may take out, describes one as a list of fields and answers,
and saves what comes back through the tool's own code, so the tool's own
permission, checks and audit events hold. The phone draws the form from that
and never needs to know the tool.

A source must not offer special category data, bank details or a record that
only named people may read. The contract has no way to allow it.

## What it does not do yet

- Only monitoring visits go on a phone. Other tools add theirs later.
- A record cannot be started on the phone. It is planned in the console first.
- It never sends while the page is closed. No phone lets a web page do that
  reliably.
- A forgotten passcode cannot be reset. What was not sent is lost.
- A phone with no signal cannot be erased from the office.
