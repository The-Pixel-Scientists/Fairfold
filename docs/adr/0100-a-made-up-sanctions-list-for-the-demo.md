# ADR 0100: A made-up sanctions list for the demo

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

[ADR 0031](0031-registry-lookups-and-sanctions-data.md) has the worker download
the UK Sanctions List each morning, and a run with no list says so rather than
clearing anyone. That is right for a real funder. On the hosted demo it means
screening never shows what it does: no list address is set, the data is wiped
every night, and the worker sleeps when nobody is there. Every run said "no
list", and there was never a match to review.

## Options considered

1. **Give the demo the real list's address.** The real thing. But the nightly
   wipe takes the list away until the worker is next awake at the right time,
   and the demo's applicants are invented, so nothing would ever match. It also
   puts the names of real people on a public demo.
2. **Leave it, and say so in the guide.** Honest, and a due diligence officer
   sees an empty screen.
3. **Seed a made-up list.** Matches to review from the first minute, and
   nobody real in it.

## Decision

Option 3. The demo's seed loads the invented names the tests already use
(`packages/db/seed/scenarios/wave1/sanctions.ts`), through the list's own loader
function and role, so no permission changes. It goes in as the UK list, because
that is where screening looks, and every entry gives its regime as "Synthetic
test regime (not a real regime)".

The seed then records the runs and matches screening would have made, using the
same comparison and the same threshold. Only the demo scenario does this. An
installation that anybody else runs still has no list until its operator sets
the address.

An operator who does set the address on a demo gets the real list, which
replaces the made-up one at its first download.

## Consequences

- The demo's due diligence officer has matches to decide on, and **Screen now**
  gives a result.
- Nothing the demo finds or clears is about anybody real. The known gaps page
  says so.
- `packages/db` cannot depend on a module, so the seed has its own copy of the
  name comparison. A test holds the names against the module's own normaliser.
