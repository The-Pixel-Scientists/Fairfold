# Write your portal's own stylesheet

This page is for a designer who knows CSS and works for an organisation on
Fairfold. It covers the applicant portal's own stylesheet: what it can name,
what is taken out of it, and who answers for the result. An administrator
uploads it under **Settings**, **Look**
([the steps](../admin/settings-and-theme.md#use-your-portals-own-stylesheet)).

Start with a [funder stylesheet](funder-stylesheet.md) instead if you can. It
sets every colour, corner and size, it works in the console too, and each value
is checked for contrast. This one is for what that cannot do, such as a wider
column or a line under the header.

## Where it applies

It is on the portal's pages for finding a grant, applying, answering a form,
reading a decision, messages, grants and progress reports, for the
organisations a person applies for, for jobs and volunteering, for members'
events, development and directory, and on the public page of what you fund.

It is never on:

- the staff console;
- the pages for signing in, creating an account, codes and passwords;
- a person's own details, account safety, contact choices and requests about
  their data;
- applying for a job or to volunteer;
- joining, renewing or leaving as a member, and what a member lets the
  directory show;
- the page where an applicant checks and sends an application, a grant
  agreement, and the equality monitoring questions;
- forms shown on another website.

Those pages keep your colours, corners and logo.

## What to name

Name a part of a page by its `data-part`:

```css
[data-part='header'] {
  border-block-end: 4px solid var(--color-accent);
}

[data-part='button'][data-variant='primary'] {
  text-transform: uppercase;
}
```

The starting file you download lists every part with what it is. The names stay
the same from release to release. You can also name elements, such as `h1` and
`a`. Class names in the page change without notice, so the check warns about
each rule that uses one.

Use the values from your look by name, such as `var(--color-accent)` and
`var(--radius-md)`. They change with the light and dark schemes, and a colour
written as `#0b5394` does not.

Your rules win over ours, so `!important` is rarely needed.

## What is taken out

The service reads the file, keeps what it understands and leaves out the rest.
Your own file is kept as you wrote it, and the page lists each line that was
left out.

| Taken out                                                                      | Why                                                            |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| `@import`, `@font-face`, `url()`, `image-set()` and the like                   | Nothing on the portal loads from an address a stylesheet names |
| Any at-rule but `@media`, `@supports`, `@container`, `@layer` and `@keyframes` | Only these are known to be safe here                           |
| Functions other than those for sums, colours, gradients, transforms and shapes | The same                                                       |
| `expression()`, `behavior` and `-moz-binding`                                  | They once let a stylesheet run code                            |
| Anything that cannot be read as CSS, and names spelled with escapes            | It cannot be checked                                           |

A file can be up to 64 KB.

## Accessibility is yours

We test the standard look against WCAG 2.2 AA. We cannot test yours, so the
person who publishes a stylesheet confirms that their organisation answers for
the portal's accessibility from then on. The confirmation is in the
[audit log](../admin/audit-log.md) with their name and the date.

Look at the draft before you publish it:

- in the light and the dark scheme;
- on a phone, and at 200% and 400% zoom;
- with the keyboard alone, watching that you can always see where you are;
- on a form with mistakes in it, so that the error messages show.

Leave the outline on focused elements alone, or replace it with one that is as
clear. The check points out rules that take it away.

After an upgrade of the service, look at the portal again. Parts keep their
names, but a page can gain something new.

## Switch it off

Whoever runs the service decides whether organisations may do this. It is on
by default.

- With the Compose kit, set `TPS_PORTAL_CSS=off` in `fairfold.env`, then run
  `./fairfold up`.
- On Kubernetes, set `api.portalCss: false`.

Published stylesheets go out of use within five minutes, and administrators
see that the service has switched them off. Nothing is deleted, so turning it
on again brings them back.
