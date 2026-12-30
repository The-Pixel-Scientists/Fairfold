# Administrator guide

This guide is for the person who runs an organisation's account in Fairfold.
Most of it says "funder", and it works the same way for a charity that uses
Fairfold for its own bids, volunteers or members.
In the software that person has the **Administrator** role. You do not need to
be technical. If you also run the servers, see
[Self-hosting Fairfold](../self-hosting/README.md).

## What an administrator can do

You can:

- set your funder's name, time zone, logo and colours;
- switch modules on and off;
- invite people to your team, change their roles, suspend them and remove them;
- add roles to your own, such as **Programme manager** to set up rounds;
- set up single sign-on for your staff;
- set how long some data is kept, export a person's data and erase it;
- save your 360Giving publisher details;
- download your data and read the audit log.

You cannot:

- reset another person's password or authenticator app. Ask the operator,
  who runs the service for you;
- create a funder. The operator does that;
- record or release decisions, unless you also hold the **Programme manager**
  role. See [Releasing decisions](releasing-decisions.md);
- read applications, unless you also hold the **Programme manager** role.

The guide calls the people who run the software the operator. If you host it
yourself, that is whoever looks after your server.

## Contents

1. [Your first programme and round](first-round.md): from an empty funder
   to a round applicants can apply to.
2. [Settings and look](settings-and-theme.md): name, time zone, logo, colours.
3. [Modules](modules.md): choose which tools are on.
4. [Team and roles](team-and-roles.md): invite, change roles, suspend, remove.
5. [Publishing to 360Giving](publishing-360giving.md): your publisher details.
6. [Exports](exports.md): the 360Giving file and the warehouse snapshot.
7. [Audit log](audit-log.md): who did what, and when.
8. [Retention and subject access](retention-and-subject-access.md): how long
   data is kept, subject access exports, and erasure.
9. [Releasing decisions](releasing-decisions.md): tell applicants, and send
   emails again.
10. [Account security](account-security.md): your own password, authenticator
    app and backup codes.
11. [Single sign-on](single-sign-on.md): let staff sign in through your
    organisation's OIDC provider.
12. [Ledger export](ledger-export.md): finance system references and the
    CSV file your finance system imports.
13. [Tasks](tasks.md): work for one person on one record, My tasks, and the
    tasks a round makes for itself.
14. [Due diligence risk](due-diligence-risk.md): risk signals, ratings, the
    check queue and the visit calendar.
15. [Reporting](reporting.md): saved reports, dashboards and reports emailed
    on a schedule.
16. [Home](home.md): what each person sees first, and why a part may be
    missing.
17. [Fellowships](fellowships.md): awards to people for a set time, with
    hosts, supervisors, reviews, pauses and a stipend.
18. [Funds and budgets](funds.md): what each fund has to spend, and which
    funds each award draws on, and [funds held for donors](donor-funds.md): charges,
    capital, and a statement for the donor.
19. [Volunteers](volunteers.md): roles, checks, shifts, hours and expenses.
20. [Field App](field-app.md): visits on a phone with no signal, what a phone
    may hold, and a lost phone.
21. [Community votes](community-votes.md): rounds where local people or
    members say what they would fund, from the register to the results.
22. [Risks, policies, incidents and trustees' access](governance-registers.md):
    the registers your board answers for, and the trustees' own pages.
23. [Organisation Profile](organisation-profile.md): keep your details once and
    share them by choice, or ask organisations for theirs.
24. [Money owed to you](money-owed.md): who has to pay you back, what is late,
    reminders and write-offs.
25. [Your accounts package](accounts-package.md): send awards, payments and
    money owed to Xero, QuickBooks Online or Sage Intacct, or make a file of them
    for any other package to import.
26. [Recruitment](recruitment.md): vacancies, shortlisting without names,
    interviews, offers and how long records are kept.
27. [A public page of what you fund](public-page.md): released awards and
    published stories for anyone to read, and pictures in stories.
28. [Copying a programme with a set-up file](programme-set-up-files.md): what
    the file holds, and what is left out when it does not fit.
29. [Case Management](case-management.md): services, who can open a case,
    referrals, emergencies, copies and erasure.
30. [Funding Map](funding-map.md): who funds what and where, and the places and
    causes few others reach.
31. [AI agents](ai-agents.md): letting an agent read, and deciding on the
    changes it proposes.
32. [Bid Manager](bid-manager.md): for organisations that apply for grants. Find
    funders, write bids, have them signed off, and see how they go.
33. [Projects, buying and contracts](activities.md): run your own work beside
    your grants, and report the two together.
34. [Supporters, gifts and Gift Aid](fundraising.md): record what people give,
    read payments from Stripe, PayPal and GoCardless, thank donors, run campaigns
    and claim Gift Aid.
35. [Membership](membership.md): grades and prices, renewals, money, events,
    professional development and the directory.
36. [Your dates in your own calendar](your-calendar.md): a private link that
    keeps shifts, interviews, visits and meetings right when they move.
37. [A grant's dates and values](grant-dates.md): what was first agreed, what is
    agreed now and what happened, and how to change a date.
38. [Conversations and changes to a grant](conversations.md): write to
    grantees, and turn what they ask for into changes to the grant.
39. [Bringing data in](bringing-data-in.md): records from the system you use
    today, and later files that update them.
40. [See how grants and applications are going](keeping-track.md): every live
    grant on one page, what needs attention, applications under way, and how
    long decisions take.
41. [Matching payments to your bank](bank-matching.md): see that each payment
    left the account once, from the bank's own export.
42. [Signing grant agreements](signing-agreements.md): ask for one signature or
    several, and see who has signed.
43. [Scoring and comparing reviewers](scoring.md): say what each score means, see
    where reviewers disagree, and allow for people who mark high or low.
44. [Keep an email on a record](keep-an-email.md): drag one from your mail
    program onto a person, an organisation, a grant or an application.
45. [Ratings and the scorecard](ratings-and-scorecards.md): how each live grant
    and programme is doing, in red, amber and green, by your own thresholds.
46. [Who you speak to, and who you know](relationships.md): when you last spoke to
    each organisation, how they are linked, and who you have never funded.
47. [Your mailing service](mailing-service.md): send the people who agreed to
    Mailchimp, and bring back who unsubscribes.
48. [Figures from your own warehouse](figures-from-your-warehouse.md): show what
    your analysts work out, such as a risk score, on the record it is about.

## What is not available yet

Where the software does not do something yet, the guide says "not yet
available". Search for that phrase to list every gap.

The gaps that matter most to an administrator:

- Staff at a domain cannot be made to use [single sign-on](single-sign-on.md):
  password sign-in stays available.
- You can set up teams, under **Team**, then **Teams**, but only
  [Case Management](case-management.md) keeps a record to the teams on it.
- [Account security](account-security.md) has no list of your signed-in
  sessions, and the [audit log](audit-log.md) cannot be searched by name.

[What v1.2 leaves out](../demo/mvp1-known-gaps.md) has the rest.

## How the guide is written

Button and page names are in **bold**, exactly as the screens show them. All
names, organisations and identifiers in examples are invented. The guide
describes the software as it is today, not as planned.
