# Your accounts package

The link to your accounts package saves typing awards and payments in twice.
Fairfold lists what is not in your accounts yet, you send it, and each record
then shows where it stands there.

Your accounts stay the book of record. Fairfold keeps no balances and works
out no tax. Nothing is sent until someone sends it, and nothing in Fairfold is
marked paid because your accounts say so.

You can link **Xero**, or try the link out with **practice accounts**, which
are made up and send nothing anywhere. Other packages are not yet available:
use the [ledger export](ledger-export.md) for those.

> The link to Xero is new and has been tested against a copy of how Xero
> answers, not yet against a live organisation. Try it on Xero's demo company
> first, with **As drafts** chosen, and check a few of each kind.

## Who can do what

| Task                                                                          | Permission                                                    | Roles that have it                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| See the link, what is ready and what was sent                                 | View payment requests and payment runs                        | Prepare payments, Approve payments, Release payments |
| Send records, leave them out, try again, put back, read the accounts again    | Send records to your accounts package                         | Prepare payments                                     |
| Link a package, choose what is sent and where, change credentials, end the link | Set up the link to your accounts package                    | Approve payments                                     |

Linking, changing the settings and ending the link ask you to confirm it is
you.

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
5. In Fairfold choose **Payments**, **Your accounts package**, then **Xero**.
   Enter both, and the date to start from. The first day of your financial
   year is a good choice. Anything dated earlier is left alone.

Fairfold reads your accounts, which takes a few seconds.

## Choose what is sent and where it goes

Open **Settings** on the same page.

- **Send these**: awards, payments, payments sent back, money paid back and
  money owed to you. Leave awards out if you record the cost of a grant when
  you pay it.
- **How a payment arrives**: as money spent once it is paid, or as a bill
  first and then a payment against it.
- **How journals, bills and invoices arrive**: as drafts someone approves in
  your accounts, or ready to use.
- **Where it goes**: an account each for grants awarded, work you run
  yourselves, grants payable, the bank and money paid back.
- **Tracking categories** for programmes and for funds, if you use them.

Under **Programmes, funds and kinds** you can give any of them an account of
its own, and choose its tracking option. A fund's account comes first, then
the programme's, then the general one.

If an account or option is missing, add it in your accounts package and
choose **Read the accounts again**.

## Send records

**Ready to send** lists everything since your start date that is not in your
accounts. Open **Where it goes** to see the accounts for each. Tick what you
want, up to 200 at a time, and choose **Send**.

- If a record says it **needs something first**, it says what: usually an
  account, or a bill or invoice that has to be sent before what settles it.
- **Leave out** is for something already in your accounts. Say why. You can
  put it back later.
- If an award changes after you sent it, the difference shows as ready.

## Afterwards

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
stays in your accounts. If you link again, start from a later date, or the
same records will be offered a second time.

## Personal data

A person or organisation you pay becomes a contact in your accounts package,
with their name and nothing else. Erasing them in Fairfold does not erase that
contact. If someone asks to be erased, look there too.
