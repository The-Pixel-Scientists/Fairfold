# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A phone that has been stopped wipes itself as soon as it reaches the server,
  whether or not its member is still signed in.

## v1.2.3

### Fixed

- A visit whose phone gave a time in the future is recorded at the time it
  arrived. The audit log keeps the time the phone gave.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: its settings.
- Somebody who only checks the work sent from phones is told so, and what else
  they need to open it.
- The tabs leave out the overview for somebody who may not read visits.

## Up to v1.2.0

- Monitoring visits on a phone with no signal: taking one out, its checklist,
  findings, follow-up actions and photos, and sending it back
  (migrations 0414 and 0415).
- Clashes held for a person to settle, with both answers side by side.
- A list of every send, a page for each, 12 months of figures, every phone
  with a way to stop it, and settings for what may go on a phone, for how long
  and how it is locked.
- Sends in subject access, erasure, party merges and the warehouse.
