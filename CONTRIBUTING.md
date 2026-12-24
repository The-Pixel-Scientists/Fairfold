# Contributing to Fairfold

Thanks for helping. Fairfold is an open source suite of tools for funders,
foundations and charities. Everything is open: there is no paid tier and no feature is
held back, so improvements reach every funder that uses it.

## Before you start

- Read the [V1 plan](docs/V1-PLAN.md) for what is in scope. Work outside V1
  goes to the backlog rather than the current sprint.
- Ask questions and float early ideas in
  [Discussions](https://github.com/The-Pixel-Scientists/Fairfold/discussions).
- Report bugs and request features through the
  [issue forms](https://github.com/The-Pixel-Scientists/Fairfold/issues/new/choose).
- For anything bigger than a small fix, open an issue first so we can agree
  the approach before you spend time on it.
- Report security problems through [SECURITY.md](SECURITY.md), never in a
  public issue.
- Never put real personal data in code, tests, fixtures, screenshots or
  issues. Use synthetic data.

## Pull requests

- Keep each pull request to one logical change. Small, focused changes are
  reviewed faster, especially in security-sensitive areas.
- `main` is protected. Changes reach it through a pull request with a green
  pipeline.
- A person does not review every change.
  [AI-assisted contributions](docs/AI-CONTRIBUTIONS.md) says what checks a
  change does go through.

## Release branches

New features go to `main`. A released minor version is kept on its own
branch, such as `release/1.0`, which takes fixes alone, and its tags are cut
from that branch.

- Open a fix for 1.0 against `release/1.0`. Once it has merged, carry it to
  `main` in a second pull request, from a new branch that cherry-picks it.
  Never open a pull request from the release branch itself: GitHub deletes a
  merged pull request's branch.
- Carry every fix to `main` before the release that holds it is tagged, so
  the next minor version never loses it.
- A 1.0 fix with a migration takes a number from 0392 to 0399, and keeps it
  on `main`. Migrations run in number order and none may be added below one a
  database has already run, so this works only until 1.1 is released. A
  development database that has run a higher number needs dropping and
  migrating again.

## Sign your commits (DCO)

Every commit needs a sign-off certifying the
[Developer Certificate of Origin 1.1](https://developercertificate.org/):

```bash
git commit -s
```

The sign-off confirms you wrote the change, or otherwise have the right to
submit it under the project licence. Read it through before you sign it.

## Definition of done

A change is ready to merge when:

- its acceptance criteria pass
- tests cover the new logic, with an end-to-end test for any change to a
  user journey
- permissions are checked on the server and covered by a test, including a
  cross-tenant denial test for any new data
- state changes and sensitive reads write audit events
- new fields are classified with a retention rule
- screens work with a keyboard and a screen reader, with no axe violations
- interface text follows the [content style guide](docs/CONTENT-STYLE.md)
- the pipeline is green: no new high or critical vulnerabilities, secrets or
  licence conflicts
- migrations are reversible, or the rollback is documented
- admin or self-hosting docs are updated where behaviour changed

## AI-assisted contributions

See [AI-assisted contributions](docs/AI-CONTRIBUTIONS.md). The same standards
apply to every change, however it was written.

## Licensing

By contributing you agree that your code is licensed under the
[GNU Affero General Public License v3.0](LICENSE) and your documentation
under [CC BY 4.0](LICENSE-docs).

## Development setup

See [Working on it](README.md#working-on-it) in the README for the toolchain,
running the stack locally and running the checks.
