# AI-assisted contributions

This project uses AI coding agents alongside human engineers.

- AI-assisted code is welcome and held to exactly the same standards as any
  other contribution.
- Every commit carries a Developer Certificate of Origin sign-off from a named
  human, who certifies they have reviewed the change and have the right to
  submit it.
- A human reviews and merges every pull request. Changes to authentication,
  row-level security, the audit log, migrations and data export always get
  line-by-line human review.
- Agents never have access to production systems or real personal data, or to
  secrets, except the API key that pays for the review described below.
- Agent configuration is kept outside the repository, apart from that review's
  workflow. The standards agents work to are the same ones in this repository's contributing guide,
  definition of done and architecture decision records.

## Claude review

A pull request from a branch of this repository gets one review from Claude
when it is marked ready. It arrives as a comment, and is advice: a person still
reviews and merges, and no check depends on it. To ask for another, turn the
pull request back to a draft and mark it ready again.

Pull requests from forks and bots are not reviewed. The limits on each run, and
the reasons for them, are in
[claude-review.yml](../.github/workflows/claude-review.yml).
