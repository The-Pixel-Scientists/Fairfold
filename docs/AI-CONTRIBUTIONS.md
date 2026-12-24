# AI-assisted contributions

Claude, Anthropic's AI model, writes most of the code in this project. The
maintainer decides what gets built and is responsible for the result.

- AI-assisted code is welcome and held to exactly the same standards as any
  other contribution.
- Every commit carries a Developer Certificate of Origin sign-off from a named
  person, who certifies they have the right to submit it.
- A change merges once the automated checks pass: tests, type checks, linting,
  and scans for vulnerabilities, secrets and licence conflicts.
- A person does not review every change. That includes changes to
  authentication, row-level security, the audit log, migrations and data
  export. Decision records that ask for line-by-line review of these describe
  an aim, not what happens today.
- Sign-in and row-level security have not had an independent review. The
  [known gaps](demo/mvp1-known-gaps.md) list what else is missing.
- Agents never have access to production systems or real personal data, or to
  secrets, except the API key that pays for the review described below.
- Agent configuration is kept outside the repository, apart from that review's
  workflow. The standards agents work to are the same ones in this repository's contributing guide,
  definition of done and architecture decision records.

## Claude review

A pull request from a branch of this repository gets one review from Claude
when it is marked ready. It arrives as a comment, and is advice: no check
depends on it. To ask for another, turn the pull request back to a draft and
mark it ready again.

Pull requests from forks and bots are not reviewed. The limits on each run, and
the reasons for them, are in
[claude-review.yml](../.github/workflows/claude-review.yml).
