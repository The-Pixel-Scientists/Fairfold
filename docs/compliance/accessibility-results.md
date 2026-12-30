# Accessibility results

This page says what accessibility checking the software has had. It does not
claim that the software meets the Web Content Accessibility Guidelines (WCAG)
2.2 at level AA.

Last checked against the code: 30 December 2026, at v1.2.0.

## What the automated checks cover

The project runs axe checks (an automated accessibility scanner) in its
end-to-end tests. Specs that carry the `@a11y` tag run with `pnpm test:a11y`.

| Area             | Spec files with axe checks | Where               |
| ---------------- | -------------------------- | ------------------- |
| Staff console    | 64                         | `apps/console/e2e/` |
| Applicant portal | 24                         | `apps/portal/e2e/`  |

They cover the sign-in and account screens, the main screens of each tool in the
console, and the journeys of applicants, grantees, trustees, volunteers,
candidates and members in the portal.

Browsers: the checks run in Chromium on every pull request, and the
`@a11y` specs also run on production builds in Firefox and WebKit before a
pull request merges. Playwright's
WebKit is not Safari. Specs tagged `@gallery` or `@api` run in Chromium only.

Axe finds only part of the problems. It cannot judge whether a label makes
sense, or whether a page works with a screen reader.

Run the checks yourself with `pnpm test:a11y` on the release you deploy. This
edition quotes no result counts, because no run is recorded for a tagged
release.

## Manual and screen-reader checks

One full pass is recorded, on 23 December 2026, with Orca and Chromium on
Linux, and a shorter one on 30 December 2026 on what changed for v1.2.1. A
script pressed the keys and what Orca spoke was read from its log. What it
covered, and what it did not, is in the
[script](../accessibility/screen-reader-script.md#passes-so-far). NVDA and
VoiceOver were not run.

## Known issues

The [register of known issues](../accessibility/known-issues.md) lists every
known problem and every check still to do. At this edition most rows read
"not yet checked". It is the full list, and this page does not copy it.

## Your accessibility statement

The [statement template](../accessibility/statement-template.md) says
"partially compliant". Do not change that to "fully compliant" unless an
audit supports it for your deployment. If you change the software or add your
own forms and content, you take on the testing of those.

## What you must do

- Test your own forms, documents and email templates.
- Publish your accessibility statement and keep it current.
- Tell people how to ask for a different format.
