# Screen reader script

A written script for checking Fairfold by hand with a screen reader. It walks
the main journey of each demo persona, says what to do with the keyboard and
what you should hear, and ends with a sheet to record the pass. Automated
checks (axe, in the `@a11y` specs) cannot tell whether a page makes sense when
heard, so this pass is the evidence for that.

Run it before each release candidate, and after any release that changes a
screen in one of these journeys. Record each pass in a copy of the sheet at
the end, and add a row to the [register](known-issues.md) for anything that
fails.

## Set-up

Use the demo (any deployment started with `TPS_DEMO=1` and the demo seed), so
every persona has the same records. Choose a persona on the sign-in page; no
password is needed.

Run the whole script with at least these two pairs. They are what most
screen reader users have:

| Screen reader | Browser              | Device         |
| ------------- | -------------------- | -------------- |
| NVDA (latest) | Firefox, then Chrome | Windows laptop |
| VoiceOver     | Safari               | Mac            |

[Orca with Chromium on Linux](#a-first-run-with-orca) is a useful first run
between releases, because it needs no other computer. It does not stand in for
either pair: each screen reader has habits of its own.

If you have time, run the applicant journeys (Jordan and Mark) once more with
VoiceOver on an iPhone and TalkBack with Chrome on Android, at phone width:
applicants are the people most likely to be on a phone.

Before you start:

- Set the screen reader to its default verbosity. Do not turn on extra
  announcements: the pass is about what a person hears out of the box.
- Use only the keyboard (or the phone's gestures). Do not use a mouse.
- Keep the browser at 100% zoom and a normal window width, except where a
  step says otherwise.

## What every page must do

Check these on every page you reach. They are not repeated in each journey.

1. **Arriving on a page.** After following a link, you hear "Navigated to"
   and the kind of page ("Navigated to Grant"), and the page's main heading,
   which has focus. On a record the heading and the browser tab's title name
   the record (for example the organisation's name, then "Grant").
2. **Skip link.** The first Tab on a page lands on "Skip to main content".
   Enter moves to the page itself.
3. **Landmarks.** The landmarks list (NVDA: Insert+F7, Landmarks; VoiceOver:
   the rotor, Landmarks) shows a banner, one "Main" navigation (and a
   section's own navigation where it has one), main, and a footer.
4. **Headings.** The headings list shows one heading level 1, naming the
   page, and the sections below it in order, with no level skipped.
5. **Menu on a narrow screen.** Below tablet width the navigation is behind a
   "Menu" button. You hear "Menu, button, collapsed"; pressing it says
   "expanded" and the links follow it. Following a link closes it again.
6. **Loading and errors.** When a part of the page takes more than half a
   second to load, you hear what is loading ("Loading grants"). If it fails you
   hear what went wrong and there is a "Try again" button.
7. **Tables.** A table is announced with its name, its number of rows and
   columns. Moving between cells (NVDA: Ctrl+Alt+arrows; VoiceOver: VO+arrows)
   reads the column heading with each cell. A table wider than the screen
   scrolls inside a region you can Tab to.
8. **Forms.** Every field reads its label, whether it is required, and its
   hint. Sending a form with a mistake moves focus to an error summary at the
   top, which is read out and names each question, and each error link takes
   you to its field. A short dialog may have no summary: focus then goes to
   the first field that is wrong, and you hear why.
9. **Dialogs.** Opening a dialog moves focus into it and reads its name.
   Escape closes it and returns focus to the button that opened it. Tab does
   not leave the dialog while it is open.
10. **Status messages.** Saving, sending or a change of filter is confirmed
    in words without moving focus ("Saved", "12 grants shown", "No submissions
    match these filters").
11. **Keeping your place.** When a button is replaced by the form it opens,
    you land in the form's first field, and on the button again when you cancel.
    When a row or a button goes because of what you did, you are on the heading
    of that part of the page. Focus is never dropped at the top of the browser.

## Journeys

Each step is something to do, then what you should hear or find. Mark a step
"fail" if what you hear is missing, wrong, read twice, or out of order.

### Jordan Heslop, applicant (portal)

Jordan's award has come through and a new application is half written.

1. Choose Jordan on the sign-in page. You land on the applicant home page and
   hear its title. The headings list shows Jordan's applications and grant.
2. Open the half-written application. You hear its fund's name in the title.
   The task list reads each section with its status ("Not started",
   "In progress", "Completed").
3. Open a section that is not finished. Fill in one field and leave a
   required one empty. You hear that it saved. Choose "Save and come back
   later": you are on the task list, with that section "In progress". A
   section can be left half done, so nothing is refused here.
4. Choose "Check your answers". Each thing left to do is a link that names its
   question, and takes you to it.
5. Go back to the home page and open the award. "Your grant" reads the award,
   what has been paid and what is to come, as words and figures, not only as
   a chart.
6. Open the next progress report. Each question reads its label and hint;
   any note from the funder on a section is read beside that section. Empty a
   required question and send the report: the error summary is read out and
   its link takes you to the question.
7. Sign out. You hear that you are signed out.

### Mark Hedley, applicant who was turned down (portal)

1. Choose Mark. The home page says his application was declined.
2. Open the declined application. The decision and the funder's feedback are
   read as text, under a heading.
3. Find the other fund that is open and start an application. The eligibility
   questions read as a group, with the question first and each choice after.
4. Answer one eligibility question so that Mark is not eligible. The reason is
   read out, with what he can do next.

### Callum Armstrong, grant manager (console)

Callum runs three funds: one at panel, one closing in five days, one still
being planned.

1. Choose Callum. The console home reads its headline figures as a list of
   labels and values, then the next thing to do.
2. Open Submissions. The table is announced with its name and size. Filter by
   a round: you hear how many submissions are now shown, without focus moving.
3. Open a submission. The title names the organisation. The tabs read as tabs
   ("Application, tab, 1 of 4, selected"); arrow keys move between them.
4. Move the submission on with the button under "Next step". You hear the
   stage it moved to ("Moved to Assessment"), and focus is on the page's
   heading.
5. Open Grants and then one grant. The headline figures, then the next
   action, then each panel's heading are read in that order.
6. Open Commitments and Progress reports. Each "By month" view reads as a
   table, with month and count headings, not only as a chart.
7. Open Reporting, then a dashboard. Each tile has a heading; a chart tile has
   its figures as a table too.

### Grace Milburn, assessor (console)

1. Choose Grace. The home page says how many reviews she has to do.
2. Open My reviews. The table reads each review with its status.
3. Open the half-done review. The title names the application. The
   application's answers and the scoring form are in separate sections with
   their own headings.
4. Score a criterion. The scale reads as a radio group named by the criterion
   ("Need, radio group"), with each score as a radio button. Arrow keys move
   between scores; the chosen one is read as checked.
5. Leave one criterion unscored and submit the review. The error summary links
   to the criterion still to score.
6. Score it and submit. You hear that the review was submitted.

### Maeve Robson, funder administrator (console)

1. Choose Maeve. Open Settings. The settings navigation is its own landmark.
2. Open Team. Invite a colleague: the dialog's fields read their labels, the
   role choice reads as a group, and sending says the invitation was sent.
3. Open the look settings. Change the logo. The result is read out, and the
   preview of both colour schemes has text that says what it shows.
4. Open Menu settings. Each "Move up" and "Move down" button names its
   section ("Move up Reporting"), and pressing one says where it is now
   ("Reporting is now section 2 of 5"). Saving the menu is confirmed in words.
5. Open the audit log. Filtering reads how many events are shown. Each row
   reads who did what and when.

### Hannah Bell, due diligence officer (console)

Hannah checks the groups behind applications, visits grantees, and approves
and releases payments.

1. Choose Hannah. She lands on Visits. The list reads each visit with its
   organisation, date and open follow-ups.
2. Open the visit calendar. The month is a heading; each visit is a link.
   "Next month" says the month and how many visits it has.
3. Record a visit. The date reads as one group of day, month and year. Adding
   an attendee uses a combobox: typing reads how many matches there are, and
   arrow keys read each match.
4. Open Checks. The table reads each organisation's checks and when they run
   out.
5. Open Payments, then "Payees and bank details", and choose the payee with a
   change under way. Approve the new details without saying how you checked
   them: the error summary says what is missing.

## Record of a pass

Copy this sheet into the pull request or release notes for the release you
checked. One sheet per screen reader and browser pair.

```
Release:
Date:
Tester:
Screen reader:      NVDA 2026.x / VoiceOver (macOS 26) / ...
Browser:            Firefox / Chrome / Safari, version
Device and width:

Every page (1-11):  pass / fail, with notes

Jordan  steps 1-7:  pass / fail per step, with notes
Mark    steps 1-4:
Callum  steps 1-7:
Grace   steps 1-6:
Maeve   steps 1-5:
Hannah  steps 1-5:

New rows in the register (A11Y ids):
```

For each fail, add a row to [known-issues.md](known-issues.md) with "manual
check" as how it was found, and file an issue for the fix.

## Passes so far

| Date             | Build                                                      | Screen reader and browser                    | Result                                                                     |
| ---------------- | ---------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| 23 December 2026 | `release/1.0` after v0.12.3, with this pass's fixes, local | Orca 46.1 with Chrome for Testing 159, Linux | Nine faults found and fixed, four smaller ones left open (A11Y-031 to 043) |
| 30 December 2026 | The branch for v1.2.1, local                              | Orca 46.1 with Chrome for Testing 159, Linux | One fault found and fixed (A11Y-049). Part of the script only              |

### 23 December 2026, Orca

What was done:

- A script moved focus to the control each step names and pressed the keys, and
  what Orca spoke was read from its log. Nobody listened to the voice, so this
  says that the right words were spoken in the right order, not how the pages
  feel to use.
- Orca spoke every step for all six people on the build with the fixes, bar
  the logo in Maeve's step 3. Tables were checked by moving down a column, not
  cell by cell in every direction.
- Before the fixes, a script read 250 pages, as all seven personas, for what the
  browser hands to a screen reader: names, headings, table headers and hidden
  words. That is not a screen reader, and it is where several of the faults
  came from.

What it did not cover: NVDA and VoiceOver, neither of which was run; Firefox
and Safari; phones; and reading a page from top to bottom by ear.

### 30 December 2026, Orca

A shorter run, on what changed for v1.2.1. A script pressed the keys and what
Orca spoke was read from its log, as before. It covered:

- My tasks: marking a task as done, the count of what is left, and the next
  Tab going to the task that took its place.
- Grants: a search that finds nothing, and clearing it.
- Submissions: choosing a row and adding a label to it.
- The portal: moving between the sections of an application by name, and back
  to the start page.

One thing to know when you listen: after a row goes, focus is put on the next
row, and Orca said nothing for the row itself until the next key was pressed.
No whole journey was walked, and NVDA and VoiceOver were again not run.

### A first run with Orca

On Ubuntu, in a desktop session or under Xvfb with a window manager:

```
sudo apt-get install orca at-spi2-core speech-dispatcher
orca --replace --debug-file=/tmp/orca.log
chromium --force-renderer-accessibility
```

Each line of the log that starts `SPEECH OUTPUT` is something Orca said.
