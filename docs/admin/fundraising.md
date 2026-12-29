# Supporters, gifts and Gift Aid

**Fundraising** keeps who gives to you, what they gave, who is still to be
thanked and what you can claim back from HMRC. Supporters are the same people
and organisations every other tool uses, so there is no second address book.

It takes no payments and holds no money. It can read what your Stripe, PayPal or
GoCardless account took, and take in a file from JustGiving or Enthuse. You can
also record gifts by hand.

## Who can do what

| Task                                                                                         | Permission                                                                      | Roles that have it                                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| See everything in Fundraising, and download its lists                                        | View supporters, donations, pledges, legacies, campaigns and Gift Aid           | Administrator, Programme manager, Analyst, Fundraise and look after supporters, Claim Gift Aid |
| Record and import gifts, regular gifts, pledges, legacies and declarations, and thank donors | Record donations, pledges, legacies and Gift Aid declarations, and thank donors | Administrator, Programme manager, Fundraise and look after supporters, Claim Gift Aid          |
| Check payments, take in a giving site's file, and pay gifts in together                      | Record donations, pledges, legacies and Gift Aid declarations, and thank donors | Administrator, Programme manager, Fundraise and look after supporters, Claim Gift Aid          |
| Add and close campaigns, and look after the pipeline of asks                                 | Plan campaigns and look after the fundraising pipeline                          | Administrator, Programme manager, Fundraise and look after supporters                          |
| Make up a Gift Aid claim, download its lines, and record it sent and paid                    | Make up Gift Aid claims and download their schedules                            | Claim Gift Aid                                                                                 |
| Change the lists, letters, Gift Aid wording and reminders                                    | Change the words, letters and Gift Aid wording for Fundraising                  | Administrator, Fundraise and look after supporters                                             |
| Connect a payment service, change it, give it a new key or disconnect it                     | Change the words, letters and Gift Aid wording for Fundraising                  | Administrator, Fundraise and look after supporters                                             |

Someone changing or downloading a claim is asked to confirm it is them,
because the file holds names and home addresses. So is someone connecting or
changing a payment service.

## Set it up

1. Switch on **Fundraising** under **Settings**, **Modules**.
2. Open **Fundraising**, then **Settings**.
3. Under **Gift Aid**, enter your charity's name as HMRC knows it. No
   declaration can be recorded until you do. The wording is HMRC's own. If you
   change it, keep [what a declaration has to
   say](https://www.gov.uk/guidance/gift-aid-declarations-claiming-tax-back-on-donations).
4. Rewrite the **thank-you letters** in your own voice.
5. Under **Asking for money**, tick the consent purposes that cover it. A
   supporter's page then shows whether they agreed.
6. Go through **Your words**: kinds of campaign and ask, stages, and ways to
   give. Rename what is there or add your own. You can archive an entry you no
   longer use, and records that have it keep it. For each way to give, say how it
   reaches the bank: **Each gift by itself**, **Several gifts as one amount**, or
   **It is not money**, such as shares.
7. Under **Reminders**, say when a thank-you is late, how many days a payment
   can be overdue before it counts as missed, and when a supporter has lapsed.
8. Under **Receipts**, read what donors are sent, if you want
   [receipts to go by themselves](#send-receipts).
9. Under **Small cash donations**, say which ways of giving are cash or contactless,
   if you want to [claim on them](#claim-on-small-cash-donations).
10. Give **Claim Gift Aid** to whoever makes your claims.

## Record gifts

Choose **Record a gift**. Leave the donor empty for a collection, or a gift from
nobody you can name.

- **What it counts towards** is a regular gift or pledge, an ask they said yes
  to, or a legacy.
- If the donor said what the money is for, write it under **What the donor said
  it is for** and choose the fund. It has to be spent on that.
- If they got something back, such as a dinner, enter what it was worth. Too
  much, and Gift Aid cannot be claimed.

If a gift like it is recorded already, Fairfold asks before it saves another. That
is one of the same amount on the same day, with the same donor or the same
reference. If yours really is another one, tick **This is another gift, so record it
as well** and save it again.

A gift recorded by mistake, paid back or bounced is **taken out**, never
deleted. It stays in the list, marked, and counts for nothing. Unless it was a
mistake, say which day the money went back, as your bank statement shows it. Your
funds and your accounts count it as gone from that day.

**Gifts** and **Supporters** can be searched, narrowed and downloaded as CSV. Each
download is in the audit log.

### From a file

Choose **Import gifts** and pick a CSV file from your bank or giving website.
It is read on your own computer and is not kept.

1. Check which column holds what, and say how the gifts were paid.
2. Choose **Check the file**. For each row you see who we think gave it and
   why.
3. Change any that are wrong. A row can go to the person found, add somebody
   new, be recorded with nobody named, or be left out.
4. Choose **Record**. Nothing is saved before this.

A row that matches by name alone is marked, because two people can share a
name. A donor with no email address in the file starts as nobody named: choose
**Add** for each one you want in CRM. They can then have Gift Aid claimed and
be thanked by a printed letter. A row with an email address that somebody in CRM
has is matched to them. If somebody else at that address gave it, record it with
nobody named and choose the donor on the gift. A gift that looks recorded already
is left out unless you say otherwise.

For a file from JustGiving, Enthuse or PayPal, [take it in as
payments](#take-in-a-giving-sites-file) instead, so that it can be matched to your
bank.

## Connect Stripe, PayPal or GoCardless

> **These have not been tried with a real account.** They were built from each
> service's published description and tested against a stand-in. Connect a test
> account first if you can. Then hold your first month of payouts against your
> bank statement before you rely on them.

Fairfold reads your own account with a key that you make there. It never takes,
refunds or moves money, and it never sees a card number or a donor's bank
account. Donors go on giving on the page they use now.

Whoever runs your Fairfold server must have set `TPS_CONNECT_SECRET`. If your
server limits where it may connect, they also need to [allow the service's
address](../self-hosting/install.md).

First make the key:

- **Stripe.** Open **Developers**, then **API keys**, and create a restricted
  key. Give it **Read** access to Balance, Charges, Customers, Disputes, Payment
  refunds and Payouts, and nothing else. Customers is where Stripe keeps the name
  of somebody who gives every month. It starts with `rk_live_`. Fairfold refuses
  your secret key, the one that starts with `sk_`, because that could move money.
- **PayPal.** In the PayPal developer dashboard, open **Apps & Credentials** and
  create an app for your business account. Switch on **Transaction search** for
  it and leave its other features off. Copy the client ID and the secret. PayPal
  can take some hours before a new app may search.
- **GoCardless.** Open **Developers**, then **Create**, then **Access token**, and
  choose read-only access. It starts with `live_`.

These steps may have moved since we wrote them. What matters is that the key can
only read. Fairfold never asks a service to move money, but it cannot tell whether a
key would let somebody else do it, so check before you copy it.

Then connect it:

1. Open **Fundraising**, then **Payments**, then **Payment services**.
2. Choose **Connect a payment service**, and the service.
3. Give it a name your team will know, and enter the key. It is kept encrypted
   and never shown again.
4. Under **Read payments from**, choose the day to start. If you have recorded
   gifts from this account by hand, choose the day after the last one. Payments
   from before that day can still be in the first payouts. They wait under
   **Payments** and are marked **From before you started**. Match each to the
   gift you recorded, or say it is not a gift, and the payout then adds up.
   PayPal looks back three years at most.
5. Under **The gifts it makes**, say how they were paid. Choose a campaign or a
   fund only if everything paid through this account is for it.
6. Leave **Record a payment by itself when we already know the donor** off until
   you have checked a few weeks yourself.
7. Choose **Connect it**.

The first read takes a few minutes, and longer if you start a year back. After
that Fairfold looks early each morning. Choose **Read it now** on the
connection's page if you cannot wait.

If a service refuses the key or stops answering, the first page of Fundraising
says so, and the connection's page says why. **New key** replaces the key and
keeps everything read before. **Disconnect** deletes the key and keeps the
payments and gifts. Delete the key in the service too.

A test account's payments are marked as practice. No money has moved, so mark
them as not gifts.

## Check payments

**Payments** lists what came in and waits for somebody. For each one you see what
the service said and who we think it is:

| It says                                | What it means                                                   |
| -------------------------------------- | --------------------------------------------------------------- |
| **Has paid this way before**           | The service names the same payer as on an earlier gift          |
| **Same email address**                 | Somebody on record has that address                             |
| **Same reference as an earlier gift**  | The reference is one you have recorded                          |
| **Same name only, so check**           | Two people can share a name                                     |
| **More than one person has this name** | You have to choose                                              |
| **Looks recorded already**             | A gift you recorded by hand is for the same amount around then |

1. Under **What it is**, choose the donor, add a new one, or leave **Nobody
   named**. **Choose somebody else, or what it is for** also sets the campaign and
   fund, which then show on the row.
2. For one that looks recorded already, keep your own gift chosen. The payment is
   matched to it and nothing is counted twice. To pick the gift yourself, use
   **Choose a gift you have recorded**. It offers gifts of the same amount that are
   not matched or paid in. If the gift was paid in, undo that paying-in first.
3. Tick the payments you have settled, and choose **Record**, which says how many
   gifts it will make.
4. Tick anything that was not a gift, such as a ticket, and choose **Not gifts**.

If you get one wrong, set **Show** to **Recorded as gifts** or **Not gifts**. **It was not a gift** takes
the gift out again, and **Check it again** puts a payment back on the list, with
any money that went back from it. Neither works once the payout it came in is
matched, or once its gift was paid in.

With **Record a payment by itself when we already know the donor** on, a payment
is recorded with nobody looking if its payer has paid this way before, or if both
the email address and the name match one person. One that looks recorded already
always waits.

### Refunds, disputes and failed payments

Money that goes back waits on the same list, and says what it will do. Tick it and
choose **Put 1 gift right**.

- The gift is taken out, with the day and the reason.
- If only part went back, the gift is replaced by one for what is left, and each
  links to the other.
- If you had claimed Gift Aid on it, your next claim gives that tax back.
- If it is on a claim you are making up, take it off the claim first.
- If you took the gift out by hand already, the gift stays as it is, and what went
  back is counted against the same fund.
- If more went back than the gift was for, or it was in another currency, Fairfold
  cannot say what is left. Take the gift out by hand first, then put it right.
- If the service then could not send a refund, and kept the money or gave it back to
  you, that comes in again as **Money returned to you**.
- If the payment itself was never read, because it was paid before the first day you
  asked for, choose **Choose the gift it went back from** and pick the gift you
  recorded by hand. That gift is then taken out, or made smaller, like any other.

You cannot mark money that went back as **Not gifts** while its gift still counts
it. If the donor has been erased, what is left of a gift names nobody.

A dispute you win comes in again as **Money returned to you**, from the same
donor.

A Direct Debit that fails before GoCardless has confirmed it never shows here,
because it never came in.

## Take in a giving site's file

For JustGiving and Enthuse, and for PayPal if you have not connected it.

> **Fairfold has never read a real file from JustGiving or Enthuse.** It knows the
> column names both publish, and has not seen what goes in them. Check each column,
> and check the payouts against your bank statement before you take a file in.

1. Download the report as CSV, with the site's own columns and days written
   DD/MM/YYYY.
   - From JustGiving choose the **payment report**, because that says which payout
     each donation was in. JustGiving gives payment and donation reports only on its
     paid Grow plan.
   - From Enthuse choose the **payments report**.
   - From PayPal choose **Balance affecting**.
2. Open **Payments**, then **Take in a file**. Say where it is from and choose the
   file. It is read on your computer and is not kept.
3. Check the column chosen for each part. The reference, the day and the amount
   are needed. With a payout reference too, Fairfold can match the file to your
   bank.
4. Leave **claims the Gift Aid** ticked if the site claims it for you.
5. Choose **Read the file**. You see the payments, refunds, fees and Gift Aid, any
   row that could not be read, and what each payout should have come to.
6. If some rows name no payout, and what they come to is one line on your bank
   statement, give the day it arrived. Otherwise leave the day empty. A later file
   can say which payout each was in, or you can [pay the gifts in
   together](#pay-in-cash-and-cheques) by hand.
7. Choose **Take in**. Then [check the payments](#check-payments).

You can take in the same file twice. Payments that are here already are left as
they are. A file has one currency, which must be one your organisation uses.

A file can hold part of a payout, because a report downloaded halfway through a
payout has only what was in it by then. Take in a later report and the rest joins the
payout, even one that was matched, until it has gone to your accounts package. After
that, take the accounts file back first, or void the payout in a linked package. Then
enter the new sum in a linked package yourself, because Fairfold does not send a
payout twice.

If you have already paid some of its gifts in by hand, Fairfold
refuses the file and says which paying-in to undo.

A day such as 03/04/2027 is read as 3 April. If any day can only be written month
first, the page warns you, because the others may be wrong too. Amounts written with
a comma before the pence, such as 12,50, are not read. Nor is an amount in another
currency than the one you chose, such as EUR 50.00 in a file of pounds.

A dispute can be lost or won. Fairfold goes by the minus sign: below zero, the money
went out, and above zero it came back to you. If nothing in the file is below zero,
it cannot tell, so it leaves the dispute out and lists its line. Look that one up on
the site.

Tickets and merchandise in an Enthuse file are no gift. They count towards the
payout, so that it matches your bank, and never become a donation.

### Gift Aid the site claims

JustGiving usually claims Gift Aid for the charity and sends it on. HMRC pays only
once, so gifts from a file marked this way say **The giving site claims it for
you** and never join your own claims.

If you had already claimed Gift Aid on a gift when a file says the site claimed it
too, HMRC has paid twice. Fairfold gives your part back on your next claim, and the
gift stays. If the gift is on a claim you are making up, take it off the claim first.
Nobody can put such a gift back on your own claims by changing it.

When a donation is refunded, the site can take back the Gift Aid it had paid. That
shows in the payout as Gift Aid below zero, and comes off the same fund.

JustGiving pays Gift Aid by itself, some time after the donation, and gives it a
report of its own. Take that in as well. Fairfold ticks **This is JustGiving's report
of the Gift Aid it paid** when it knows the columns, and each row is then Gift Aid,
not the donation again. What the donation report says is still to be claimed is left
out.

In an Enthuse file, a donation counts as claimed only where its Gift Aid status says
so. Any other stays free for your own claim, if you hold the donor's declaration.
Check with Enthuse first that it will not claim it later.

## Money in the bank

**Bank** lists each sum that reached your bank with several gifts in it. Each one
should match a line on your statement.

A **payout** comes from a service or a site's file. Open one to see **How it adds
up**: the gifts, less fees and refunds.

| Where it stands       | What it means                                                       |
| --------------------- | ------------------------------------------------------------------- |
| **On its way**        | The service has sent it and the bank does not have it yet           |
| **Payments to check** | It has arrived, and something in it still waits for you             |
| **Matched**           | Everything in it is settled. What is in it is fixed                 |
| **Did not arrive**    | The service could not pay it in. Look at your account there         |

Where something still waits, **Say what they are** on its page lists only the
payments in that payout. Somebody who may only look sees the payout and how it adds
up, but not who paid what is still waiting.

If a payout from a site's file comes to less than your statement shows, the report was
downloaded before the payout was finished. Take in a later one.

JustGiving gives a refund the day of the donation. Fairfold gives it the day of the
payout it was taken out of, because that is when the money left.

You can still change the fund of a gift in a matched payout. If the payout has gone
to your accounts package, the link then shows it as different, so that you can put
it right there.

A line that says **Not listed by the service** is money it did not explain. That is
often a balance brought forward, or payments from before the day you started
reading. PayPal never says what a withdrawal was made of, so everything since the
last one is taken to be in it.

### Pay in cash and cheques

Gifts recorded by hand whose way of giving arrives as **Several gifts as one
amount** wait to be paid in.

1. Open **Bank** and choose **Pay gifts in together**.
2. Tick each gift that was on the paying-in slip.
3. Enter the day it reached the bank, the slip's number, and anything taken off
   first, such as a card reader's fee.
   For gifts from a site's file, Fairfold fills in the fees the site took.
4. Check the total against your statement, and choose **Pay them in**.

Gifts are listed here for six months, or for as long as you can still claim on them
if you [claim on small donations](#claim-on-small-cash-donations). If there are
older ones, Fairfold says how many, and **Show them too** lists them.

You can change the fund of a gift that is paid in, but not its amount. **Undo this
paying-in** on its page puts the gifts back. You cannot undo it once:

- one of the gifts in it was taken out;
- small donations in it are on a claim;
- it has gone to your accounts package. If it went in an accounts file, take that
  file back first. If it went to a linked package, void it there. Fairfold looks once
  a day, and lets you undo it once it has seen that.

### What your accounts see

A payout goes to your accounts once it is matched. Gifts paid in together go once
you have paid them in, and a gift that arrives by itself goes as it is. A way to
give marked **It is not money** never goes.

## Regular gifts, pledges and legacies

A **regular gift** repeats. A **pledge** is an amount in parts, each with its
day. Fairfold says when a payment has not come in, and you can record it, ask
the donor, or choose **Stop waiting for it**. Stopping one here cancels nothing
at the bank.

If a regular gift changes amount, stop it and record a new one.

A **legacy** is followed from the first you hear of it to the last payment. The
name is the estate's. Money from a legacy never joins the list of people to
thank, so you can write to a family in your own way.

## Campaigns and the pipeline

A **campaign** has a target, dates and a lead, and can have **appeals** inside
it. Its page shows what each brought in, month by month. When it is over,
choose **Close campaign** and write down how it went.

The **pipeline** holds each sum you are asking a trust, a company or a major
donor for. Each ask has a stage, a next step, a day they decide and somebody
who looks after it. **Likely** is the amount times how likely it is.

## Say thank you

**Thank-yous** lists donors with gifts nobody has thanked them for, longest
wait first. Tick them, then:

- **Email them**, once you have read each one;
- **Print letters**, which are recorded as printed; or
- **I thanked them already**, if you rang.

One letter covers all of a donor's waiting gifts. An email that does not go, or
is still waiting a day later, puts the donor back on the list. A thank-you needs no consent to marketing, so do not
use one to ask for more. Send appeals from Communications,
which checks consent for each person.

### Send receipts

A donor can be emailed a receipt when their payment is recorded as a gift, whether
you record it or Fairfold does. It gives the day, the amount, how it was paid and
your organisation's name. It is off until you switch it on:

1. Check first that the service or your website does not send one already. Your
   donors do not need two.
2. In **Settings**, read the letter under **Receipts**. To use your own, write one
   under **Letters** with `{{gifts}}` and `{{organisation}}` in it, and choose it.
3. Tick **The receipt is the thank-you too** if nobody will write separately.
   Otherwise the donor stays on the list to thank.
4. On each payment service's page, choose **Change**, then tick **Email the donor a
   receipt**. For a site's file, tick it as you take the file in.

A gift has one receipt at most. None is sent for a payment more than 30 days old,
so connecting an account does not write to everyone who gave last year. None goes
to an organisation, to a gift with no donor, to somebody with no email address, or
for a practice payment.

The gift's page says when its receipt was sent, or that it failed. Gifts you record
by hand get no receipt. Thank those donors as above.

## Claim Gift Aid

**Gift Aid** shows what is ready to claim and what holds the rest up, with what
to do about each.

### Record a declaration

You need the donor's name and home address, the words they agreed to and the
day. It can cover one gift, or every gift from a day up to four years before.
A **spoken** declaration counts once you have confirmed it to them in writing
and entered the day you did. They have 30 days to change their mind.

If a donor stops paying enough tax, choose **End** beside the declaration on
their page.

### Make a claim

1. Choose **Start a claim**. It gathers every gift that is ready.
2. Check it. **Take off** any gift you are not sure of. It stays ready for the
   next claim.
3. Choose **Download the gifts**. HMRC takes 1,000 lines at a time, so a bigger
   claim is a list of files. Download each one. Its lines and total are beside
   it, to check against HMRC's spreadsheet.
4. Copy the values into [HMRC's own schedule
   spreadsheet](https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations)
   and claim through your charity's HMRC account. Fairfold sends nothing to
   HMRC.
5. Choose **Record as sent**, and **Record what HMRC paid** when the money
   arrives. Delete the file from your computer.

If you pay back a gift you had claimed on, take the gift out. Your next claim
gives the tax back.

### Claim on small cash donations

HMRC tops up small donations that have no declaration, under the Gift Aid Small
Donations Scheme. Its limits are:

- each donation is £30 or less, in cash or by contactless card;
- cash was paid into a bank account in the United Kingdom;
- up to £8,000 of them in a tax year, which starts on 6 April;
- no more than ten times the gifts you claim Gift Aid on in that year; and
- claimed within two years of the end of that tax year.

You also cannot claim for a year if HMRC charged you a penalty on a Gift Aid claim
in that year or the one before. Fairfold does not know, so check. Read [HMRC's
rules](https://www.gov.uk/claim-gift-aid/small-donations-scheme) before your first
claim. We could not open that page when we built this, so tell us if a limit here
is wrong.

To set it up, open **Settings**, and under **Small cash donations** tick **We claim
on small donations**. Choose the ways of giving that are cash or contactless. Then
choose which of those hold many people's donations, such as a collection tin,
because one of them can come to more than £30.

To claim:

1. [Pay in the cash](#pay-in-cash-and-cheques). Cash that has not been paid in does
   not count.
2. Open **Gift Aid**, then **Small cash donations**. Each tax year shows the donations
   that count, the most you can claim on, and what you have claimed on before.
3. Start a claim if none is being made up, tick the years, and choose **Put them on
   claim**.
4. On the claim, check **Small cash donations**. The page says what to enter for
   each tax year in HMRC's own form. They are not in the file you download.
5. Send the claim and record it as sent, [as for any other](#make-a-claim).

Until the claim is sent you can choose other years, or none. If you record one as
sent by mistake, step it back. A donation is never claimed on twice, and if you take
one out later, your next claim gives the tax back.

A donor's gift counts only if no declaration covers it and they got nothing back
for it.

## What the page tells you to do

The first page of Fundraising lists what needs someone: late thank-yous, emails
that did not go, payments to check, payment services that have stopped, late asks
and legacies, missed payments, gifts with no donor or declaration, and campaigns
past their last day. Home shows the ones that are
yours to deal with.

## What is kept, and what leaves

Every change is in the [audit log](audit-log.md), and so is every download.
The [warehouse snapshot](exports.md) has gifts, promises, asks, legacies,
campaigns and claims, without people's names, notes, letters or addresses.

A payment holds the payer's name, email address and message only until somebody
says whose it is. They then go, because the donor's own record has them. One that
was not a gift loses them after 90 days, and one that nobody has dealt with after
a year. The amount and the service's reference
stay.

A supporter gets what is recorded about them in a [subject access
export](retention-and-subject-access.md). Erasing them empties notes, letters
and the bank references on their gifts, stops their regular gifts and pledges,
and keeps the amounts, with no name. If they were the contact for a legacy,
choose another. HMRC asks you to keep Gift Aid records for six years after the financial year they belong to, so a declaration you have
claimed on, and the claim itself, keep the name and address until then. They are
emptied the night after, unless the donor is under a [legal
hold](retention-and-subject-access.md), which keeps them until somebody lifts
it. The rights request shows what stays, and until when, before you erase
anyone.

## Not yet available

- Taking card or Direct Debit payments, or setting a Direct Debit up. Donors do
  both on the service's own page.
- Reading JustGiving or Enthuse without a file.
- A payment showing the moment it is made. Fairfold looks once a day, or when you
  ask.
- A real key on the hosted demo at demo.fairfold.org.uk. Anyone can sign in there,
  so it takes a service's test key only.
- Sending a claim to HMRC from here.
- Claiming on small donations collected in a community building, which have a limit
  of their own.
- Receipts for gifts recorded by hand.
