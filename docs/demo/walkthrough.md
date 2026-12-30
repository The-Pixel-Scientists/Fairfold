# A walk through the demo, persona by persona

This is the script for showing Fairfold to a funder. It follows the twelve people
on the demo's sign-in page through a normal week at Hollinsea Community
Foundation, an invented funder, and at a charity it funds. Everything in it, people, groups and money,
is invented.

Each section says who the persona is, which pages to open and what to point
out. The screenshots are from the v0.9.0 release candidate at 1280 pixels
wide for staff and 390 for applicants. Allow about 25 minutes for the lot, or
pick the personas that match the audience.

To run it on your own machine rather than the hosted demo, see
[Before you start](mvp1-demo.md#before-you-start), then seed the demo with
`TPS_DEMO=1 pnpm db:seed demo` and start the apps with `TPS_DEMO=1 pnpm dev`.

## The shape of the story

1. **Callum** runs the grants. He starts on Home, which tells him what is
   waiting, then works through submissions, a live grant and the reports.
2. **Grace** reviews applications blind.
3. **Hannah** checks the groups behind the applications, visits grantees and
   approves payments.
4. **Maeve** runs the account: the team, the menu, data protection.
5. **Imogen** builds the reports and prepares the files the funder publishes.
6. **Jordan** is an applicant with a grant and a new application on the go.
7. **Mark** was turned down, and finds out why and what to do next.
8. **Aileen** chairs the trustees, and reads the board's papers in the portal.
9. **Priya** runs Jordan's charity: its bids, volunteers, members and contacts,
   and what the funder sees of its records.
10. **Owen**, **Nadia** and **Ruth** use Case Management, the foundation's own
    one-to-one support for local people.

Sign in by choosing **Sign in as** under a persona. No password is needed. To
switch persona, sign out and choose **Choose another persona**.

## Callum Armstrong, grant manager

Callum runs three funds: one at panel, one closing in five days and one still
being planned.

### Home: what is waiting for him

![Callum's Home page, with late reports, a report to review, an unreleased decision and payments waiting](walkthrough/callum-home.webp)

- **Waiting for you** lists what needs him, most urgent first, each with the
  one link that does it: chase late reports, review a report, release a
  decision, make a payment run. He works in many tools, so the list starts
  with the eight most urgent and **Show all** opens the rest.
- **Your grants** gives the headline figures: live grants, awarded, paid,
  still to pay and late reports. Under them, **Awarded and paid in recent
  years** charts the last five years across every programme, with the
  numbers a click away. The **Grants** page has the same chart for every
  year.
- Point out that every figure is a link to the list behind it.

### Submissions and one submission

![The submissions list with filters, saved views and actions for chosen submissions](walkthrough/callum-submissions.webp)

- Filter by programme, round, stage, status, eligibility or lateness, and
  save the filters as a view.
- Choose several submissions to move them on, give them an owner or labels,
  assign reviewers or **Create board pack**, a PDF of the chosen applications
  for a panel.

![A submission with its stage, eligibility, reviewers, decision and tasks](walkthrough/callum-submission.webp)

- The stage line across the top shows where it stands and the next step.
- Tabs keep the application, eligibility, budget, progress reports, notes,
  messages and history one click away.
- The panels beside it are the jobs to do: reviewers, the decision, tasks.

### A live grant

![A grant with its figures, what needs doing, payments and tasks](walkthrough/callum-grant.webp)

- Awarded, paid, still to pay, spent by the grantee and the next payment.
- **What needs doing** says, in words, what is late and what is blocked: a
  late report, a payment waiting on a condition, an agreement not yet written.
- Payments, tasks and the grant's history sit below.

### Progress reports

![Progress reports to chase, by step, with reminders](walkthrough/callum-progress-reports.webp)

- Every report not yet accepted, by how late it is. Send a reminder from the
  row. **By month due** shows the year ahead.

### Reviewer workload

![Each reviewer's reviews across rounds, with how their scores sit against others](walkthrough/callum-reviewer-workload.webp)

- Who has what, who is late, and whether anyone scores out of line with the
  others who read the same applications.

### Reporting

![A dashboard with two bar charts and a table](walkthrough/callum-dashboard.webp)

- Open **Reporting**, then **Dashboards**, then **Grant-making at a glance**.
- Each tile is a saved report, as a chart or a table, and opens the report.
- Any report can be emailed weekly or monthly to yourself or a team: open a
  report and choose **Email this report**.

### Who else funds what

![A map of the UK with a tile for each nation and region](walkthrough/callum-funding-map.webp)

- Open **Funding Map**, then **Map**. Each tile is what other funders gave
  there, from the grants they publish. Every funder and grant in the demo is
  made up, and the credit at the foot of each page says so.
- The table under the map holds the same figures by place, theme, funder, size
  or year, with Hollinsea's own beside them.

![Every theme against every place, with the thin ones shaded](walkthrough/callum-places-and-causes.webp)

- **Places and causes** shades the pairs few funders reach. **Noted** opens a
  gap Callum is following, and **Note it** starts another.

### An AI agent working for him

- Open **Integrations**. Callum has connected the **Office assistant** twice.
  One connection reads, with five tools that carry no personal data. The other
  may only ask for changes. Each stops working on its own after 90 days.
- Choose **Decide on them**. Six changes wait for him. Open **Visit to…**: the
  findings as they stand are beside what they would become, with the agent's
  reason. **Make this change** saves it in Callum's name, on the visit itself.
- Open the oldest one. Somebody corrected the record after the agent read it,
  so the page shows how it stands now and the change can only be declined.
- The chart below the list shows what became of the last five months of them.
- **Drafts from your agents** holds what it wrote for him: a board summary of
  the Impact framework and a reminder email about a late report. Nothing is
  sent or saved anywhere until Callum uses it himself.
- Point out that an agent only ever sees what the person it acts for can
  already see, and every call it makes is in the audit log.

### What the public sees

- Open **Communications**. **What needs doing** says which stories and mailings
  are waiting on somebody.
- **Public page** sets up the page of what Hollinsea funds. One award is kept
  off it: choose **Kept off the page** under **Show** to see why.
- Follow the page's address, or sign out and choose **What we fund** on the
  portal's front page. Search for an organisation, then narrow by year.
- Point out that nobody types these figures in: an award appears when its
  decision is released, and a person given one is never named.

## Grace Milburn, assessor

Grace scores Digital Inclusion Fund applications. One review is half done.

![Grace's reviews: assigned, submitted and to do](walkthrough/grace-reviews.webp)

![A blind review: the application's answers beside the scoring panel](walkthrough/grace-review.webp)

- Reviews are blind: each application is a reference, and anything that
  could identify the applicant is left out.
- The scoring panel stays beside the answers, with the rubric's guidance for
  each criterion and a weighted total.
- If Grace knows the applicant she declares a conflict, and the review leaves
  her list.

## Hannah Bell, due diligence officer

Hannah checks the groups behind applications, visits grantees and follows up
what they still owe. She also approves and releases payments.

![Monitoring visits with their open follow-ups](walkthrough/hannah-visits.webp)

![Checks in progress, complete, running out and run out](walkthrough/hannah-checks.webp)

![Possible matches from sanctions screening, waiting for a decision](walkthrough/hannah-matches.webp)

- **Possible matches** has the names that screening thought looked like one on
  the sanctions list. Open one: the two names sit side by side, and Hannah says
  whether they are the same. Nothing is turned down by a computer. The demo's
  list is made up, and says so on every entry.
- **Checks** shows every checklist started on an application, with those that
  have run out or soon will first. Funders set how long a check lasts.
- **Visit calendar** shows planned and past visits month by month. Two
  visits are booked in the coming weeks, so the overview opens on the next.
- **Field App** shows the visits she can take out on a phone, a year of sends,
  and one that needs someone to choose, because she and a colleague both wrote
  up the same visit. Choose **Open Field App on this device** to set up your
  own phone or browser and fill in a visit with the connection off.
- An application's **Due diligence** page lists its **Possible duplicates**.
  The demo holds three organisations twice from the old system's records:
  two flags are open for her to dismiss or send to the CRM, one is already
  dismissed.

![Payments waiting to be paid, with payment runs](walkthrough/hannah-payments.webp)

- One person makes a payment run, someone else approves it, and only then can
  the payment file be released for the bank.
- **Payments**, **Ledger export** gives the finance system its file, in the layout
  it imports.
- **Match to your bank** takes the bank's own CSV export, read in your browser,
  and shows which payments left the account, which did not, and which may have
  left twice.
- **Stichting Vrienden van Hollinsea**, the twin town's group in the
  Netherlands, waits to be paid into an IBAN. Its payee page shows the kind
  of account, the country and the BIC, and a payment file carries them after
  the UK columns.

## Maeve Robson, funder administrator

Maeve looks after the team, the tools, the look and the settings. Her Home
lists what needs an administrator: an approval, a meeting whose minutes are
still to approve, and payments waiting. Overdue rights requests, breaches
with the ICO's clock running and assessments due for review appear there too
when there are any.

![The team, with each person's roles and status](walkthrough/maeve-team.webp)

- Invite people, change roles, suspend or remove them. Roles are the funder's
  own; the shipped ones are only a start.

![Menu settings: rename, reorder and add sections](walkthrough/maeve-menu.webp)

- The menu's sections and their names are the funder's to change, so the
  console reads in the funder's own words. **Wording** does the same for
  terms used across the screens.

![The data protection overview: rights requests, breaches, assessments and consent](walkthrough/maeve-privacy.webp)

- Rights requests by days left, breaches by the step they wait for, impact
  assessments due for review, and consent over time.
- The open access request is due a calendar month after it arrived, moved
  off a weekend, as the clock counts it. The breach was assessed the next
  morning as unlikely to risk anyone, so nothing is overdue: the log says
  there is no need to tell the regulator.

![The generated record of processing, folded by tool with its counts](walkthrough/maeve-processing.webp)

- **Records of processing** keeps the funder's own activities and processors
  first. After them comes the record generated from how every field is
  classified, folded by tool: open one to see its tables, or download the
  whole register as a CSV file.

- **Data**, under **Figures from your warehouse**, has two sources: a risk
  model about organisations and a forecast about grants. **Read history** shows
  a night when the table was empty, and that the figures stayed as they were.
  Both are paused, as the demo has no warehouse behind it. To see where the
  figures go, sign in as **Callum**, open **Grants** and choose "Risk band: High".

![The audit log](walkthrough/maeve-audit-log.webp)

- Who did what, and when, for everything that changes data or settings.

## Imogen Shaw, analyst

Imogen builds the reports and dashboards the rest of the team reads, and
prepares the files a funder publishes. Her Home opens on the dashboards she
can see, latest changed first.

![The reports, which anyone who reads reports can open](walkthrough/imogen-reports.webp)

- A report shows its figures as soon as it opens. **Create report** picks
  what to count, how to group it and whether to chart it; **Dashboards**
  puts saved reports side by side.
- The three **Applicants’** reports count equality monitoring answers, and
  run only when she chooses **Run report**. The age report hides its small
  groups, and the report on a round of four applications is withheld whole,
  so nobody can be picked out. **Awards by sex** and **How far applicants got**
  break the answers down by outcome and by the furthest stage reached.
- **Publication runs** prepares a 360Giving file of the funder's grants, or
  draft figures for its accounts or annual return, for a named person to
  check and submit. Nothing is sent anywhere by Fairfold.
- **Data contracts** says, tool by tool, what reaches the reporting
  warehouse and what never does.
- She reports on what her roles open. As an **Analyst** and a **Contacts
  reader** that is grants, funds, governance, fundraising and the people the
  funder knows, and not payments or recruitment.

## Jordan Heslop, applicant

Jordan runs a laptop refurbishing charity. Their award has come through and a
new application is half written. Show these on a phone, or at phone width.

![Jordan's applications: one to finish, one funded](walkthrough/jordan-applications.webp)

![Your grant: awarded, paid, spent and reports](walkthrough/jordan-grant.webp)

- **Your grant** shows the award, what has been paid, what they have spent and
  the reports due, with what to do next.

![An application in progress, section by section](walkthrough/jordan-draft.webp)

- Answers save as they type. The page says when the round closes and how many
  sections are done.

## Mark Hedley, applicant who was turned down

![The outcome: not funded, with feedback and what to do next](walkthrough/mark-outcome.webp)

- The outcome page says it plainly, gives the funder's feedback and points to
  a fund that is still open.
- Under **Your data and your rights**, Mark has asked for what the assessors
  wrote about them, and answered a question. Sign in as **Maeve** to see the
  same request waiting for a reply, with its clock running.

## Aileen Forsyth, chair of trustees

Aileen has an account in the portal and nothing in the staff console. Show
this on a tablet, or at tablet width.

- **Your board** starts with what is asked of her: policies to read, and
  interests to confirm once a year.
- Open the next meeting and download its pack, an accessible PDF made from the
  records as they stand. Open a past one for its minutes and decisions. The
  page shows minutes only once they are approved.
- **Decisions** searches everything her groups decided. She sees only the
  groups she sits on.
- Then sign in as **Maeve** and open **Governance**. **Risks** has the grid and
  the picture over a year, **Policies** says who has read each one, and
  **Trustee access** shows who else has been invited.
- As **Callum**, try to assign Grace to the application from the organisation
  she has declared an interest in. Fairfold says so before it happens.

## Priya Ramsden, charity manager

Priya looks after Brantmoor Digital Den, the charity Jordan applies for. She
signs in to the charity's own workspace, not the funder's.

![What needs doing on the charity's profile, with a request to answer](walkthrough/priya-overview.webp)

- **Overview** lists what needs her: Hollinsea has asked for the yearly check,
  the insurance certificate has run out and the equality policy is about to.
- **Shares** holds the request that is waiting and the one that went with
  Jordan's application. Open the waiting one and point out **What
  Hollinsea Community Foundation will get**: she reads exactly what the funder will, then approves or refuses.
- To show both sides, sign in as Jordan first, open the half-written
  application and choose **Get a code**. Sign in as Priya and enter it in
  **Shares**. Then sign in as Callum and open **Organisation Profile**,
  **Profiles we asked for**.

![The funder's copy, as the charity approved it](walkthrough/callum-profile-copy.webp)

- Callum's copy from the Autumn 2026 application has last year's safeguarding
  policy, because it went before Priya renewed it. A copy never changes.

### Asking for money

![What needs doing in Bid Manager, with a bid to sign off](walkthrough/priya-bids.webp)

- Back as Priya, open **Bid Manager**. **What needs doing** starts with a bid
  that Connor Brough, who writes most of them, has put forward to be signed
  off. One is late, and a report to a funder is overdue.
- Open the bid. **Questions** shows each answer against the funder's limit and
  the kept answer it started from. Choose **Sign off**. If anybody changes the
  bid afterwards, it needs signing off again.
- **Find funders** lists funders whose published grants went to work like the
  Den's, from the same data as the Funding Map.

![Win rate and money won over four years](walkthrough/priya-figures.webp)

- **Figures** has four years of bids: the win rate, the money won, and which
  funders say yes.

### Volunteers, members and contacts

![What needs doing in Volunteers, with who is waiting to hear](walkthrough/priya-volunteers.webp)

- **Volunteers** has the eighteen people who mend the computers and help with
  classes. **What needs doing** shows four people applying, a check that has
  run out, shifts with places to fill and two expense claims for Priya to
  approve.
- **Figures** adds up a year of their time, by month and by role, which is what
  funders ask for.

![Members, what they have paid and who has asked to join](walkthrough/priya-membership.webp)

- **Membership** has the Den's members, including three local businesses. Two
  people have asked to join, and a few are due to renew.
- **CRM** has the businesses that give computers, and the library, surgery and
  jobcentre that send people. Open **Fellgate Finance** for the calls and emails
  so far, and the task that comes out of the last one.

## Owen, Nadia and Ruth, who support people directly

Hollinsea also runs two services of its own: one-to-one support, whose cases
only the people on them can open, and digital coaching, which is open to
everyone who works on cases. There are no pictures of Case
Management here yet.

**Owen Charlton, case worker**

- The first page has his appointments, his actions and the cases of his that
  are late.
- A case shows its serious concerns and how to contact the person safely above
  everything else, then notes, plan, appointments, assessments and documents.
- **All cases** lists only what he can open. The rest are not greyed out or
  counted: he is not told that they exist.

**Nadia Forster, case manager**

- Two referrals wait in **Referrals from forms**. **Check and add** puts the
  answers in the boxes for her to look over. Nothing becomes a case by itself.
- **Figures** counts referrals, waits and caseloads over 12 to 36 months,
  including cases she cannot open, and names no client.
- **Who can open it**, on a case, lists the people and teams on it.

**Ruth Dixon, safeguarding lead**

- **Restricted cases** answers with a reference and a service, and
  records that she asked. Look for Kayleigh Marsh.
- **Open** asks for a reason, then opens the case to her for an hour, to read
  and not to change.
- Sign in as **Maeve** afterwards. Her Home asks her to check it, and the page
  shows who, why and what was read, but never which case.

## Questions funders ask

- **Can we change the words?** Yes: menu sections, roles, stages, statuses and
  many terms are the funder's to rename in **Settings**.
- **Can we host it ourselves?** Yes, on one Linux server, and the software is
  free: see [Self-hosting Fairfold](../self-hosting/README.md).
- **Can we get our data out?** Yes: CSV downloads from lists, the 360Giving
  file, the warehouse snapshot and the ledger export.
