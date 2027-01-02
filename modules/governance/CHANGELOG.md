# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- A decision made between meetings cannot be dated before the day the group was
  asked.
- A version of a policy cannot be recorded as approved before the version it
  replaces.
- A risk's review is refused once if a colleague has reviewed or changed the
  risk since the page was opened.

## v1.2.3

### Fixed

- A policy or a meeting's minutes can't be approved when the words changed after
  they were opened.
- The wording, votes and subject of a decision made between meetings stay as the
  trustees answered them. The history shows what a decision said before.
- An interest declared with an answer counts in the decision, one that ends today
  still counts today, and one that an answer relied on can't be removed.
- Past months of the risk picture keep the levels then in force.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: a board member, a meeting's attendance and a trustee's
  answer to a proposal. An earlier answer is kept in the history.
- Correcting a decision's votes, or the organisations it is about, keeps what
  they were. Removing a decision keeps its wording and votes.
- A role your organisation made itself can hold delegated authority.
- The tabs leave out the pages somebody may not read.

## v1.2.0

- A meeting pack downloads whatever is in its names and titles, and gives the day
  minutes were approved where the organisation is.

## Up to v1.1.2

- Trustees and staff ask and answer questions about a meeting's papers (migration
  0478, ADR 0091).
- The way between Governance's own pages is a row of tabs under the title.
- Registered the module, with four permissions and a switch under Settings,
  Tools.
- Boards and groups, meetings with an agenda and minutes, and decisions.
- Delegation rules held by a role, a team or a board, and the
  `delegationFor` check for other tools.
- Staff screens for all of the above.
- Members of a group with a role and a term, each member's vote on a
  decision, and the register of interests with two permissions of its own.
  All three link to the shared record of people, and are covered by subject
  access, erasure and merging.
- Registers of risks, policies and incidents, with settings for their words,
  categories and review times (#394, ADR 0069).
- Trustees' pages in the portal, by invitation: meetings, packs, minutes,
  decisions, policies to read and their own interests.
- Everyone on the team can declare and confirm their own interests, and read
  the policies they are asked to.
- Grants asks whether a reviewer has declared an interest in an applicant
  before assigning them.
