# Your accounts package

The link to your accounts package saves typing awards, payments and gifts in twice.
Fairfold lists what is not in your accounts yet, you send it, and each record
then shows where it stands there.

Your accounts stay the book of record. Fairfold keeps no balances and works
out no tax. Nothing is sent until someone sends it, and nothing in Fairfold is
marked paid because your accounts say so.

There are three ways to do it:

- **Xero, QuickBooks Online and Sage Intacct** are linked directly. Records go
  to them, and come back with where they stand.
- **A file to import** is for every other package. Fairfold makes a file of
  journals laid out the way your package wants it, you import it, and say so.
- **Practice accounts** are made up and send nothing anywhere. Use them to try
  the link out.

The [ledger export](ledger-export.md) is something else: a plain list of
payments between two dates, which does not remember what you exported before.

> The links to Xero, QuickBooks Online and Sage Intacct are new. Each has been
> tested against a copy of how the package answers, not yet against the package
> itself. The records that Xero and QuickBooks get were also tried by hand in
> their own test companies. Try yours on a demo or test company first, with **As drafts** chosen
> where it is offered, and check a few of each kind.

## Who can do what

| Task                                                                          | Permission                                                    | Roles that have it                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| See the link, what is ready and what was sent                                 | View payment requests and payment runs                        | Prepare payments, Approve payments, Release payments |
| Send records, make files, leave records out, try again, put back, read the accounts again | Send records to your accounts package                         | Prepare payments                                     |
| Link a package, choose what is sent and where, enter codes, lay out the file, change credentials, end the link | Set up the link to your accounts package                    | Approve payments                                     |

Linking, changing the settings, codes or layout, and ending the link ask you to
confirm it is you.

## Link Xero

You need someone who can make an app in Xero for your organisation, and
whoever runs your Fairfold server must have set `TPS_CONNECT_SECRET`.

1. In Xero's developer pages, add an app of the type **Custom connection**.
   Xero may charge for one.
2. Give it these scopes: `accounting.invoices`, `accounting.payments`,
   `accounting.banktransactions`, `accounting.manualjournals`,
   `accounting.contacts` and `accounting.settings.read`.
3. Choose who authorises it. They get an email from Xero and pick your
   organisation.
4. Copy the client ID and make a client secret.
5. In Fairfold choose **Payments**, **Accounts package**, then **Xero**.
   Enter both, and the date to start from. The first day of your financial
   year is a good choice. Anything dated earlier is left alone.

Fairfold reads your accounts, which takes a few seconds.

## Link QuickBooks Online

You need an app of your own on Intuit's developer site, someone who can sign
in to your QuickBooks company as an administrator, and `TPS_CONNECT_SECRET` set
on your Fairfold server.

1. In Fairfold choose **Payments**, **Accounts package**, then
   **QuickBooks Online**. Copy the redirect address it shows.
2. At `developer.intuit.com`, make an app with the **Accounting** scope and add
   the redirect address to it, exactly as copied. Intuit also asks for an
   address people go to when they have to connect again. Give it the address of
   this page in Fairfold.
3. Intuit gives an app one pair of keys for its test companies and another for
   real ones, which it asks you some questions for. Copy the client ID and
   client secret of the pair you want.
4. Enter both in Fairfold, with the date to start from. Tick **This is one of
   Intuit's test companies** if you are using that pair.
5. Choose **Sign in to QuickBooks Online**, sign in there and choose the
   company. You come back to Fairfold, where you choose **Finish linking**. Do
   all of this within 15 minutes.

If another company runs Fairfold for you, ask them before you make an app.
Intuit has terms about who may hold an app's client ID and secret.

What is different about QuickBooks:

- It keeps no drafts of these records, so whatever you send counts in your
  accounts at once.
- Everything has to be in your home currency. Anything else is held for you to
  enter by hand.
- Its own debtors and creditors accounts want a customer or a supplier on each
  line, so Fairfold does not offer them. Use another liability account for
  grants payable.
- Its one category is **Class**, and only if your company uses a class on each
  line. Locations are not sent.
- Payments and bills name a supplier, and money owed names a customer.
  QuickBooks does not let the two share a name, so someone who is both appears
  a second time, with "(customer)" or "(supplier)" after it.
- For money owed, QuickBooks invoices for a service. Fairfold makes one for
  each account it needs, named "Fairfold" and a number. QuickBooks can show an
  invoice's note, which is Fairfold's number and what the money is for, on the
  customer's statement.
- No tax is worked out. Each record says it is outside tax, except an award: a
  QuickBooks journal entry has no place to say so, and carries no tax code.

A sign-in ends if someone disconnects the app in QuickBooks, if it goes unused
for about 100 days, or when Intuit's own limit is reached. The page then asks
you to sign in again, and what was waiting goes afterwards. It has to be the
same company. For a different one, end the link and make another.

## Link Sage Intacct

You need a client ID and secret for an app registered with Sage, which takes a
Web Services developer licence, and `TPS_CONNECT_SECRET` set on your Fairfold
server.

1. In Sage Intacct, make a Web Services user for Fairfold. It needs to read
   general ledger accounts and journals, and add and read journal entries. To
   offer your bank accounts and dimensions it needs to read those too.
2. Under **Company**, **Setup**, **Company**, **Security**, add the client ID
   to the authorised client applications.
3. In Fairfold choose **Payments**, **Accounts package**, then **Sage
   Intacct**. Enter the client ID, the secret and whom it signs in as: the
   user, then the company, such as `fairfold@your-company`. To work in one
   entity add it at the end, as in `fairfold@your-company|entity`.
4. Choose your base currency, because Intacct does not tell Fairfold what it
   is, and the date to start from.
5. Under **Settings**, choose the **journal** the entries go in.

What is different about Sage Intacct:

- Everything is a journal entry in the general ledger. Fairfold makes no bills
  or invoices there, so nothing it sends can be paid a second time from
  Intacct.
- Entries arrive as drafts for someone to post, or posted, as you choose.
- Everything has to be in your base currency.
- Accounts and journals that take no entries directly are not offered.
- Departments, locations, classes, projects and dimensions of your own can be
  matched to programmes and to funds.
- An entry does not say how it was reversed. If something is taken back in
  Fairfold after it was sent, correct Intacct and then choose **It has been put
  right** on the record.

## Link by a file to import

This needs nothing from your accounts package and nothing set up on the server.

1. Choose **Payments**, **Accounts package**, then **A file to import**.
   Say which package you import it into, the currency your accounts are kept
   in, and the date to start from.
2. **Enter your codes.** Fairfold cannot read them from your package. Put one
   to a line, the code then the name, or take them from a CSV file your
   package exports. You need the accounts that grants, payments and money owed
   go to, and the bank accounts you pay from, not your whole list. If your
   package goes by names alone, enter only the names.
3. Add a **category** for anything else your package sorts lines by, such as a
   department, a class or a cost centre. You can have six.
4. **Choose what is sent and where it goes**, as below.
5. **Check the layout.** Open **Layout** and compare it with the template or
   sample file your package gives you. You can move, change, add and remove
   columns, and change the headings, dates and separator. A made-up file at the
   foot of the page changes as you do.

There are layouts to start from for Sage 50, QuickBooks Online, Xero and Sage
Intacct, and a plain one for anything else. They follow what each publishes
about importing journals, and have not been imported into a live copy of each.
Try one small file first. In particular:

- **Sage 50**: check that `T9` is your code for transactions outside VAT.
- **QuickBooks Online**: it goes by account names. It also wants a customer or
  supplier on a line to its own debtors and creditors accounts, which a file
  from Fairfold does not give, so use another account for grants payable and
  money owed to you.
- **Xero**: check that `No VAT` is the name of your tax rate for it.
- **Sage Intacct**: check that `GJ` is the journal to post to.

The file is saved as UTF-8. If accented letters look wrong, choose UTF-8 when
you import it.

## Choose what is sent and where it goes

Open **Settings** on the same page.

- **Send these**: awards, payments, payments sent back, money paid back, money
  owed to you, and [donations and Gift Aid](#send-donations-and-gift-aid). Leave awards out if you record the cost of a grant when
  you pay it.
- **How a payment arrives**: as money spent once it is paid, or as a bill
  first and then a payment against it.
- **How journals, bills and invoices arrive**: as drafts someone approves in
  your accounts, or ready to use. QuickBooks Online has no drafts, so it is not
  asked.
- **Where it goes**: an account each for grants awarded, work you run
  yourselves, grants payable, the bank and money paid back. With a file or Sage
  Intacct there is one more, for money owed to you. Donations, Gift Aid and
  payment fees have theirs when you send donations.
- **Categories** for programmes and for funds, if you use them: tracking
  categories in Xero, classes in QuickBooks and dimensions in Sage Intacct.

Under **Programmes, funds and kinds** you can give any of them an account of
its own, and choose its tracking option. A fund's account comes first, then
the programme's, then the general one.

If an account or option is missing, add it in your accounts package and
choose **Read the accounts again**. With a file, add it to your codes.

You can rename a tracking option in Xero and records still go to it. If you
archive or delete one, a record that uses it is refused here and not sent,
because Xero would post it with no category and not tell you. Read the accounts
again, choose another option, then try the record again.

With a file or Sage Intacct every record is a journal, so how a payment arrives
is not asked. With a file neither are drafts, because your package decides what
importing one does.

## Send donations and Gift Aid

This needs [Fundraising](fundraising.md). Tick **Donations and Gift Aid** under
**Send these**, choose an account for each, and save.

- Each sum that reached your bank is one record, so it can be matched to your
  bank statement. If a payment service kept a fee, the gifts are at their full
  value, with the fee on a line of its own.
- Gift Aid is one record for each claim, dated the day HMRC paid it and shared
  between the funds the gifts were for.
- A gift you paid back is a record of its own, for money going out.
- **No donor is named.** Every gift goes under one name, which is "Donations"
  until you change **Name for donors**. Only HMRC goes under its own name.
- A fund can have an income account of its own: under **Programmes, funds and
  kinds**, choose **Change** beside it, then **Account for gifts and Gift Aid**.
- A gift with no fund is coded as the fund you chose for those in
  [Fund Accounting](funds.md).

Check your start date first. If you already type gifts into your accounts,
Fairfold will list every gift since that date. Leave out those that are there.

If a gift that was sent then has a different amount, day, currency or fund, its
record shows as **different**. Open it to see what it was and what it is now.
Correct your accounts, then choose **It has been put right**. A move between two
funds that share an account and a category does not show, because your accounts
are right as they are. If the gift changes again after that, the record shows as different
again.

You can move the start date later. Gifts already sent stay as they are, and
Fairfold goes on watching them for changes.

## Send records

**Ready to send** lists everything since your start date that is not in your
accounts. Open **Where it goes** to see the accounts for each. Tick what you
want, up to 200 at a time, and choose **Send**.

- If a record says it **needs something first**, it says what: usually an
  account, or a bill or invoice that has to be sent before what settles it.
- **Leave out** is for something already in your accounts. Say why. You can
  put it back later.
- If an award changes after you sent it, the difference shows as ready.
- An award is sent at what you are bound to pay. An instalment that depends on
  a condition is left out, so the figure can be lower than the award on the
  grant's own page, and the record says so. When the condition is met, the
  instalment shows as a change to the award, ready to send.

## Make a file

**Ready for a file** lists the same things. Either choose a date and **Make
the file** of everything ready up to it, or tick the records you want.

- A file holds up to 500 records, the oldest first. Make another for the rest.
- Every record is a journal of two lines or more, whose debits and credits come
  to the same.
- Records in a currency your accounts are not kept in are held, because a
  journal has no rate of its own. Leave them out and enter them by hand.

The file has a page of its own. **Download** it, import it, then choose **It
has been imported**. What is in it is in no other file from the moment it is
made.

- If your package refuses the file, change the layout and download it again.
  What is in it stays the same.
- If the wrong records are in it, or an account was wrong, choose **Take it
  back**. Everything in it is ready again. Only do this if none of it went into
  your accounts.
- If you marked it by mistake, choose **It was not imported**.

Fairfold cannot see into your accounts, so it takes your word for what was
imported. If something is taken back or written off in Fairfold after its file
was imported, the record shows as **different**. Correct your accounts, then
choose **It has been put right**. If it then stands in Fairfold again, because
a return was undone or money owed was opened again, the record shows as
different once more.

## Follow a payment from your bank to your accounts

A payment has a reference on your bank's statement that starts with FF, such as
`FFE202783647`, and its record in your accounts has a number of its own, such as
`FF-7Q2M4K9ABC`.

- Search **Records sent** for the reference on the statement to find the record. Its
  page shows both.
- What is sent to your package has the reference at the start of its description or
  note, so you can search there too. That covers records sent from version 1.2.1 on.
- For a file, add the **Bank reference** column under **Layout**.
- The CSV file from the payments ledger lists both for each payment.

## Afterwards

This part is about a package linked directly.

Once a day Fairfold reads where each record stands. **Records sent** shows it.

- **Refused** means the package would not take it, and the record says why in
  the package's own words. Put it right and choose **Try again**, or **Put it
  back on the list**.
- **Different** means the two disagree, such as an invoice someone voided. The
  record says how. Fairfold changes nothing: decide which is right and correct
  the other.

If the link stops, the page says why. A new secret goes in under
**Settings**, **Enter the credentials again**.

## End the link

**End the link** deletes the credentials and stops everything. What was sent
stays in your accounts. With a file, import or take back every file first,
because you cannot open them afterwards. With QuickBooks, disconnect the app
there as well. Fairfold forgets its sign-in but does not tell Intuit.

A new link starts empty. It does not know what an earlier one sent, and the
records of the earlier one no longer show in Fairfold. Before you end a link,
note anything still waiting or shown as **different**.

When you link again, Fairfold says how many records went before and the day of
the last, and suggests starting the day after. If you choose an earlier day, the
same records are offered a second time. To move to another package, bring your
accounts across yourself, then start from that day. Look for anything dated
earlier that was never sent, and enter it by hand.

## Personal data

A person or organisation you pay becomes a contact in your accounts package,
with their name and nothing else. In Sage Intacct, and on a journal or deposit
in QuickBooks, the name is in the entry's description instead. Erasing them in Fairfold does not erase that
contact. If someone asks to be erased, look there too.

A file names who was paid. Once downloaded it is yours to look after, so delete
it when you have imported it. A file downloaded again after somebody is erased
no longer names them. Each download is in the audit log.
