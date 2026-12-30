# Known accessibility issues

This register lists every known accessibility problem and every check still to
do. The [accessibility statement](statement-template.md) links here and does
not copy the list.

## How to use this register

Whoever finds a problem adds a row, at merge or after an audit. Give it the
next free id (`A11Y-nnn`). Ids are never reused. When a problem is fixed, change
its status to "fixed" and its date. Do not delete the row. Keep one row per
issue and no paragraphs. Put long findings from an audit in the auditor's
report, and link the finding number in the row.

Columns:

- **Status** is one of: open, fixed, not yet checked, disproportionate burden,
  out of scope.
- **Found by** is one of: axe, manual check, audit, user report, review of the
  code.
- **Task** is the task that fixes or checks the row.

Last updated: 24 December 2026.

## What the evidence covers

- Axe finds only part of WCAG. It cannot judge, for example, whether a label
  makes sense or whether a page works with a screen reader.
- The axe checks cover the pages the specs visit, listed in the
  `apps/console/e2e` and `apps/portal/e2e` folders (specs tagged `@a11y`).
  They do not cover a page nobody wrote a check for.
- The checks run on the production builds in Chromium, Firefox and WebKit.

## Platform <a id="platform"></a>

The sign-in and account screens, the console and portal shells, the router and
the shared components.

| Id       | Area     | Journey or screen                      | WCAG 2.2 criterion    | Level    | Browsers and assistive technology | Found by     | Status                                                                  | Task            | Date            |
| -------- | -------- | -------------------------------------- | --------------------- | -------- | --------------------------------- | ------------ | ----------------------------------------------------------------------- | --------------- | --------------- |
| A11Y-001 | Platform | Console pages in the axe specs         | Any (automated rules) | A and AA | Chromium                          | axe          | Not yet checked: no result recorded for this register                   | S11-16          | 27 October 2026 |
| A11Y-002 | Platform | Console pages in the axe specs         | Any (automated rules) | A and AA | Firefox                           | axe          | Not yet checked: no result recorded for this register                   | S11-16          | 27 October 2026 |
| A11Y-003 | Platform | Console pages in the axe specs         | Any (automated rules) | A and AA | WebKit                            | axe          | Not yet checked: no result recorded for this register                   | S11-16          | 27 October 2026 |
| A11Y-004 | Platform | Portal pages in the axe specs          | Any (automated rules) | A and AA | Chromium                          | axe          | Not yet checked: no result recorded for this register                   | S11-16          | 27 October 2026 |
| A11Y-005 | Platform | Portal pages in the axe specs          | Any (automated rules) | A and AA | Firefox                           | axe          | Not yet checked: no result recorded for this register                   | S11-16          | 27 October 2026 |
| A11Y-006 | Platform | Portal pages in the axe specs          | Any (automated rules) | A and AA | WebKit                            | axe          | Not yet checked: no result recorded for this register                   | S11-16          | 27 October 2026 |
| A11Y-007 | Platform | All pages                              | Any                   | A and AA | Development builds                | axe          | Not yet checked: the Firefox and WebKit runs use production builds only | To be scheduled | 27 October 2026 |
| A11Y-008 | Platform | Component gallery and API-backed specs | Any                   | A and AA | Firefox, WebKit                   | axe          | Not yet checked: specs tagged `@gallery` or `@api` run in Chromium only | To be scheduled | 27 October 2026 |
| A11Y-009 | Platform | All pages                              | Any                   | A and AA | Safari on macOS and iOS           | manual check | Not yet checked: Playwright's WebKit is not real Safari                 | To be scheduled | 27 October 2026 |
| A11Y-010 | Platform | All pages                              | Any                   | A and AA | Mobile browsers                   | manual check | Not yet checked                                                         | To be scheduled | 27 October 2026 |

### Router: moving between pages

The router moves focus to the page's main heading and announces "Navigated to"
and the page title in a polite live region. The check below uses NVDA with
Firefox on Windows, and VoiceOver with Safari on macOS. The results are not yet
recorded, so every row is "not yet checked". The automated route-announcement
spec covers the same cases in Chromium, Firefox and WebKit.

| Id       | Area     | Journey or screen                   | WCAG 2.2 criterion    | Level | Browsers and assistive technology | Found by           | Status                                                                                                   | Task   | Date            |
| -------- | -------- | ----------------------------------- | --------------------- | ----- | --------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------- | ------ | --------------- |
| A11Y-011 | Platform | Follow a link to a new page         | 4.1.3 Status messages | AA    | NVDA with Firefox                 | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-012 | Platform | Open an address that does not exist | 4.1.3 Status messages | AA    | NVDA with Firefox                 | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-013 | Platform | Back and forward                    | 4.1.3 Status messages | AA    | NVDA with Firefox                 | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-014 | Platform | A page slow to load                 | 4.1.3 Status messages | AA    | NVDA with Firefox                 | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-015 | Platform | A page that fails to load           | 4.1.3 Status messages | AA    | NVDA with Firefox                 | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-016 | Platform | Change only the search string       | 4.1.3 Status messages | AA    | NVDA with Firefox                 | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-017 | Platform | Follow a link to a new page         | 4.1.3 Status messages | AA    | VoiceOver with Safari             | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-018 | Platform | Open an address that does not exist | 4.1.3 Status messages | AA    | VoiceOver with Safari             | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-019 | Platform | Back and forward                    | 4.1.3 Status messages | AA    | VoiceOver with Safari             | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-020 | Platform | A page slow to load                 | 4.1.3 Status messages | AA    | VoiceOver with Safari             | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-021 | Platform | A page that fails to load           | 4.1.3 Status messages | AA    | VoiceOver with Safari             | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-022 | Platform | Change only the search string       | 4.1.3 Status messages | AA    | VoiceOver with Safari             | manual check       | Not yet checked                                                                                          | S11-07 | 27 October 2026 |
| A11Y-023 | Platform | Any page change                     | 4.1.3 Status messages | AA    | Screen readers                    | review of the code | Not yet checked: a screen reader may read the heading and the announcement, so a page may be heard twice | S11-07 | 27 October 2026 |

### Other assistive technology and browsers

| Id       | Area     | Journey or screen                                    | WCAG 2.2 criterion       | Level    | Browsers and assistive technology                                                          | Found by           | Status                                                                            | Task            | Date            |
| -------- | -------- | ---------------------------------------------------- | ------------------------ | -------- | ------------------------------------------------------------------------------------------ | ------------------ | --------------------------------------------------------------------------------- | --------------- | --------------- |
| A11Y-024 | Platform | Portal: sign up, profile, apply, submit, see outcome | Any                      | A and AA | iOS Safari 16.4 (the oldest we support) and the oldest iOS version available to the tester | manual check       | Not yet checked: required before Gate 1 (ADR 0006)                                | To be scheduled | 27 October 2026 |
| A11Y-025 | Platform | Key journeys                                         | Any                      | A and AA | JAWS                                                                                       | audit              | Not yet checked                                                                   | To be scheduled | 27 October 2026 |
| A11Y-026 | Platform | Key journeys                                         | Any                      | A and AA | Narrator                                                                                   | audit              | Not yet checked                                                                   | To be scheduled | 27 October 2026 |
| A11Y-027 | Platform | Key journeys                                         | Any                      | A and AA | TalkBack                                                                                   | audit              | Not yet checked                                                                   | To be scheduled | 27 October 2026 |
| A11Y-028 | Platform | Key journeys                                         | Any                      | A and AA | Dragon                                                                                     | audit              | Not yet checked                                                                   | To be scheduled | 27 October 2026 |
| A11Y-029 | Platform | Dialogs and notices                                  | 1.4.11 Non-text contrast | AA       | Windows forced colours mode                                                                | review of the code | Checked in part: see the pass of 29 December 2026 below; not yet on Windows       | To be scheduled | 27 October 2026 |

### Known patterns

| Id       | Area     | Journey or screen                                 | WCAG 2.2 criterion | Level | Browsers and assistive technology | Found by           | Status                                                                                                                 | Task | Date            |
| -------- | -------- | ------------------------------------------------- | ------------------ | ----- | --------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------- | ---- | --------------- |
| A11Y-030 | Platform | Close a tab or reload a page with unsaved changes | None identified    | n/a   | All browsers                      | review of the code | Open: the browser shows its own warning, which a page cannot reword. Moving inside the service uses a designed dialog. | None | 27 October 2026 |

### Found in the screen reader pass of 23 December 2026

What was tested, and how, is in the
[script](screen-reader-script.md#23-december-2026-orca).

| Id       | Area     | Journey or screen                                                 | WCAG 2.2 criterion           | Level | Browsers and assistive technology | Found by     | Status                                                                          | Task | Date             |
| -------- | -------- | ----------------------------------------------------------------- | ---------------------------- | ----- | --------------------------------- | ------------ | ------------------------------------------------------------------------------- | ---- | ---------------- |
| A11Y-031 | Platform | Pages where a button is replaced by its form, or a row is removed | 2.4.3 Focus order            | A     | Orca with Chromium on Linux       | manual check | Fixed: focus fell to the top of the browser; it now goes to what took its place | #133 | 23 December 2026 |
| A11Y-032 | Platform | Pages about one record                                            | 2.4.2 Page titled            | A     | Orca with Chromium on Linux       | manual check | Fixed: every record had the same title; its name now comes first                | #133 | 23 December 2026 |
| A11Y-033 | Platform | The screens inside Reporting and Data Protection                  | 2.4.2 Page titled            | A     | Orca with Chromium on Linux       | manual check | Fixed: opening one changed neither title nor focus, and said nothing            | #133 | 23 December 2026 |
| A11Y-034 | Platform | Filters on submissions, commitments and the audit log             | 4.1.3 Status messages        | AA    | Orca with Chromium on Linux       | manual check | Fixed: the number of results was not said                                       | #133 | 23 December 2026 |
| A11Y-035 | Platform | Move to the next stage, change month, reorder the menu            | 4.1.3 Status messages        | AA    | Orca with Chromium on Linux       | manual check | Fixed: the change was not said                                                  | #133 | 23 December 2026 |
| A11Y-036 | Platform | Error summaries                                                   | 3.3.1 Error identification   | A     | Orca with Chromium on Linux       | manual check | Fixed: a line such as "Choose an answer" did not name its question              | #133 | 23 December 2026 |
| A11Y-037 | Platform | Dialogs with a wrong answer and no error summary                  | 3.3.1 Error identification   | A     | Orca with Chromium on Linux       | manual check | Fixed: focus stayed on the button; it now goes to the first wrong field         | #133 | 23 December 2026 |
| A11Y-038 | Platform | Pages with a word count, a save line or a loading line            | 4.1.3 Status messages        | AA    | Orca with Chromium on Linux       | manual check | Fixed: they spoke over the page as it opened                                    | #133 | 23 December 2026 |
| A11Y-039 | Platform | Labels with words only a screen reader hears                      | 1.3.1 Info and relationships | A     | Orca with Chromium on Linux       | manual check | Fixed: the hidden words ran into the visible ones                               | #133 | 23 December 2026 |
| A11Y-040 | Platform | Error summaries                                                   | None identified              | n/a   | Orca with Chromium on Linux       | manual check | Open: Orca reads a summary more than once, as an alert and then on focus        | #464 | 23 December 2026 |
| A11Y-041 | Platform | Contact lists, possible duplicates, choices of a field            | 2.4.6 Headings and labels    | AA    | Orca with Chromium on Linux       | manual check | Fixed: buttons such as "Rename list" had the same name in every row             | #464 | 24 December 2026 |
| A11Y-042 | Platform | Some tables in the console                                        | 1.3.1 Info and relationships | A     | Orca with Chromium on Linux       | manual check | Fixed: a table answer had no row header                                             | #464 | 24 December 2026 |
| A11Y-043 | Platform | Portal: Your applications                                         | 2.4.6 Headings and labels    | AA    | Orca with Chromium on Linux       | manual check | Fixed: the heading of each application gave only the name of its round          | #464 | 24 December 2026 |

### Found in the pass on display settings of 29 December 2026

The busiest pages for each kind of user were opened in Chromium in the dark
scheme, with forced colours emulated (Windows High Contrast), with the text
spacing of WCAG 1.4.12, at 200% and 400% zoom, with the browser's own text
size doubled, and with reduced motion. Forced colours were emulated by the
browser, not checked on Windows itself.

| Id       | Area     | Journey or screen                                       | WCAG 2.2 criterion       | Level | Browsers and assistive technology     | Found by     | Status                                                    | Task | Date             |
| -------- | -------- | ------------------------------------------------------- | ------------------------ | ----- | ------------------------------------- | ------------ | --------------------------------------------------------- | ---- | ---------------- |
| A11Y-044 | Platform | Progress bars and small bar charts                      | 1.4.11 Non-text contrast | AA    | Chromium with forced colours emulated | manual check | Fixed: the bar and its track were not drawn               | #909 | 29 December 2026 |
| A11Y-045 | Platform | Status tags, the open tab, the current page in the menu | 1.4.11 Non-text contrast | AA    | Chromium with forced colours emulated | manual check | Fixed: the outline, underline and side bar were not drawn | #911 | 29 December 2026 |
| A11Y-046 | Grants   | Score an application                                    | 1.4.1 Use of colour      | A     | Chromium with forced colours emulated | manual check | Fixed: the chosen score looked like the others            | #921 | 29 December 2026 |
| A11Y-047 | Platform | Search and other pickers with suggestions               | 2.4.7 Focus visible      | AA    | Chromium with forced colours emulated | manual check | Fixed: the highlighted suggestion looked like the others  | #923 | 29 December 2026 |
| A11Y-048 | Insight  | Charts in a report and on a dashboard                   | 1.4.11 Non-text contrast | AA    | Chromium with forced colours emulated | manual check | Open: the bars are not drawn; the numbers beside them are | #910 | 29 December 2026 |

### Found in the screen reader run of 30 December 2026

What was tested, and how, is in the
[script](screen-reader-script.md#30-december-2026-orca).

| Id       | Area     | Journey or screen      | WCAG 2.2 criterion | Level | Browsers and assistive technology | Found by     | Status                                                                                     | Task | Date             |
| -------- | -------- | ---------------------- | ------------------ | ----- | --------------------------------- | ------------ | ------------------------------------------------------------------------------------------ | ---- | ---------------- |
| A11Y-049 | Platform | Portal: the start page | 2.4.2 Page titled  | A     | Orca with Chromium on Linux       | manual check | Fixed: its title, and what was said on arriving, were not the name the page and links use | #812 | 30 December 2026 |

## Grants <a id="grants"></a>

No grants-specific rows yet. The grants screens are covered by the axe specs
under the platform rows above, and by the screen reader pass below.

## Contacts and organisations <a id="crm"></a>

No screens yet; checked when their screens merge (S12 screens).

## Assurance <a id="assure"></a>

No screens yet; checked when their screens merge (S12 screens).

## Forms <a id="forms"></a>

No screens yet; checked when their screens merge (S12 screens).

## Privacy <a id="privacy"></a>

No screens yet; checked when their screens merge (S12 screens).

## Insight <a id="insight"></a>

No screens yet; checked when their screens merge (S12 screens).
