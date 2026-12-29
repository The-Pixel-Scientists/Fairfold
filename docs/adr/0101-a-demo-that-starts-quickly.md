# ADR 0101: A demo that starts quickly

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

The hosted demo stops when nobody is using it, which is why it costs about £10
a month. The first visitor after that waits. On 29 December 2026 we measured
21.9 seconds for the console and 23.9 for the applicant site, against under
half a second once they were running. Somebody who follows a link from an email
does not wait that long.

Most of the wait is the API starting. It loads 3,635 files, strips the types
from 1,771 of them, and checks every route against the route rules twice.
Running from source like this is deliberate (ADR 0001): there is no build step
to go wrong, and an error names a line somebody wrote.

The console has a second problem. The worker runs beside its API, so the
console kept a processor for as long as it ran. That made keeping it ready
cost about £110 a month, or £30 for office hours only.

## Options considered

1. **Keep an instance running.** No change to the code. It costs money every
   month, and a restart is as slow as before.
2. **A Node compile cache in the image.** Tried earlier. V8 ties the cache to
   the processor it was made on, so Cloud Run ignores it.
3. **Pack the API into a few files when the image is built.** Fewer files to
   open and no types to strip. It adds a build step and a tool to run it.
4. **Bill the console only while it answers, as the portal is.** Cloud Run does
   not charge for an instance nobody is using, so a request every few minutes
   keeps one ready for nothing. The worker stops between requests.

## Decision

Options 3 and 4.

**The API image starts from a packed file.** `node apps/api/bundle.ts` packs
`apps/api/src/main.ts` and what it imports with rolldown. The image runs it.
Development, tests and the worker still run from source, and the source stays
in the image, so a command that names a source file still works.

**Routes are checked when the image is built.** The build first loads the API
from source, which checks each route as it always has and stops the build if one
breaks a rule. Only then does it pack a copy marked as checked
(`ROUTES_CHECKED`), and that copy does not check them again.

**So are the console's and the portal's** (`scripts/routes-checked.ts`, #525).
The browser was checking every contract too, on each page load. Their builds
now load each module that defines a route from source, stop if one breaks a
rule, and write an app that does not check them again.

**Two packages stay outside the packed file.** `pdfkit` and `css-tree` read
data files that sit beside their own code, so they load from `node_modules`.

**In a demo, every container is billed only while its service answers.** Cloud
Scheduler asks both sites for something every five minutes. `cell.sh console
always` still buys Google's promise to keep one running, now about £25 a month
by our estimate. The office hours option goes, since the free request does more.

Staging and production run the worker as a service of its own and are not
affected by the billing change.

## Consequences

- On one processor core here, from start to ready went from 7.2 to 8.2 seconds
  down to 2.2. Cloud Run is slower than that and starts containers of its own
  first, so we will measure the real sites once this is live.
- On the demo, background work gets done while the console is answering
  somebody. With the worker stopped between requests, which is the harshest
  reading of Google's rules, a board pack took 12 seconds instead of 2.
- Cloud Run may still stop an instance that only the five-minute request keeps.
  That visitor waits for a start, which is now shorter.
- A file read with `new URL('...', import.meta.url)` is copied beside the packed
  file. A package that finds its data another way must be added to the ones left
  outside. The build does not notice by itself; the image's own tests in CI do.
- A stack trace from the API image names the packed file, with the function but
  not the source line.

## Dependency check

| Package  | Version | Licence | Notes                                                                                                                                 |
| -------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| rolldown | 1.2.19  | MIT     | Used at build time only, and not in the image that runs. Already in the lockfile, because Vite builds the console and portal with it. |
