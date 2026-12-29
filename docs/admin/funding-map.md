# Funding Map

Funding Map shows who funds what, and where, from the grants other funders
publish, with your own beside them. Use it to see which places and causes few
others reach, and to follow the ones that matter to you. Switch it on first, in
[Modules](modules.md).

The data comes from files that whoever runs Fairfold for you has named
([open grants data](../self-hosting/open-grants.md)). Until they name one, the
map shows your own grants alone.

## Set it up

1. Open **Funding Map**. The first time, choose **Use the usual ones** to start
   with twelve themes and five stages.
2. Open **Themes** and make them yours. A theme is a name and the words that
   mark it: a grant that uses any of the words has that theme. A grant can have
   several, so themes do not add up to the total.
3. Open **Settings** and check how many years to show, how few grants count as
   a gap, and where one size of grant ends and the next begins.
4. If you publish your own grants as open data, say which funder is you under
   **Which funder is us**. Your published grants then leave the others'
   figures, so nothing is counted twice.
5. Open **Where it comes from**. Under **Places we could not put on the map**,
   say where each belongs. The same list has postcodes of your own grants that
   cross two regions.

## Read the map

**Map** has a tile for each nation and region, darker where there is more
money. **Show on the map** changes it to the number of grants, or to your own.
Pick a tile to see one place, and pick it again to go back.

The table below holds the same figures by place, theme, funder, size or year.
Choose a number to see the grants behind it. **Download as CSV** takes the
table with you, with the credit and licence of each source, which must stay
with it if you pass it on.

**Save this view** keeps your choices, not the figures, so a view is up to date
whenever it is opened. Tick the box to show it to colleagues. You can remove
your own views, and whoever can change the settings can remove a shared one.

## Find and follow a gap

**Places and causes** sets every theme against every place. Shaded squares have
few grants from others.

> A low number can mean nobody funds it. It can also mean that whoever does
> has not published it. Ask around before you act on one.

1. Choose **Note it** on a square, or **Note a gap** under **Gaps**.
2. Say what is missing, why it matters, who looks after it and when to look
   again. Leave out anything that says who a person is.
3. On that day it shows on the owner's Home and under **What needs doing**.
4. The gap's page sets the figures of the day you noted it beside today's.
   Add a note of what you found out, then choose **Change or move on** to give
   it a new stage or a new date.

A stage marked as one that finishes a gap closes it. You can name the stages
yourself in **Settings**.

## Look a funder up

**Funders** lists everyone who has published a grant, the largest first. A
funder's page has its years, places, themes, usual size of grant and newest
grants. **Grants** searches every published grant by what it was for or who
received it.

## See who else funds an organisation

An organisation's page in CRM has **Who else funds them**: how much other
funders have published, who gave the most, the newest grants, and how old the
data is. The same panel is beside an application, for anyone who may see both.
**See every grant** opens a page with each year, each funder and every grant,
and a CSV of them with the sources' credits and licences.

Two things have to be true first: Funding Map is switched on, and whoever runs
Fairfold for you has named a source. Until there is one the panel stays away.

> Only funders who publish their grants are here. No grants found does not mean
> no other funders. It is worth asking the organisation too.

Fairfold only shows this. It never scores an application, filters one or moves
one because of who else funds it.

### How it finds them

- By charity number or company number. Funders write the same number in
  different ways, and Fairfold reads them as one.
- If the organisation's record has no number, the panel says so. Add it to the
  record and the grants appear.
- Your own grants are left out, if you have said **Which funder is us** in
  **Settings**, and the panel says how many.
- Grants to people are never matched to anybody.

### When only the name is the same

A funder may have published a grant with no number, or with a different one.
Those are listed under **Published under the same name**, and are in no figure
until somebody has looked.

1. Check the funders, years and places, and the number if there is one.
2. Choose **Yes, the same** and the grants are counted, or **No, somebody
   else** and it isn't suggested again.
3. Changed your mind? Choose **Undo**, beside the answer. It says who gave it
   and when.

An answer holds for every grant published the same way, now and later. If two
records are merged, the answers go with them.

## If data does not load

Each source is checked every morning. If one fails, the map keeps showing the
last good copy with its date, and **Where it comes from** says why. There is
nothing for you to do unless it goes on for days. Then tell whoever runs
Fairfold for you.

Grants with no reference, funder, date or amount are left out, and the page
counts them by reason.

## Who can do what

| Task                                               | Permission                                                         | Roles that have it                        |
| -------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------- |
| See every page, save views, download               | View who funds what and where, beside your own grants              | Administrator, Programme manager, Analyst |
| See who else funds an organisation                 | The one above, with one that shows organisations or applications   | Programme manager, Bid manager            |
| Say whether the same name is the same organisation | Say which published grants went to an organisation on your records | Administrator, Programme manager, Analyst |
| Note a gap, change it, add notes                   | Note places and causes few others fund, and follow them up         | Administrator, Programme manager, Analyst |
| Set themes, stages, sizes, places and who you are  | Set up the Funding Map: its themes, stages, sizes and places       | Administrator                             |

Administrators and analysts who have no other role don't see organisations'
records, so they don't see who else funds them.

Every change is in the [audit log](audit-log.md).
