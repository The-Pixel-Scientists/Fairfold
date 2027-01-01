# Your mailing service

If you send your newsletters from Mailchimp, link it. Fairfold sends it the
people who agreed to hear from you, keeps it right as your lists change, and
brings back who unsubscribes.

You use your own Mailchimp account. You still write and send the newsletter
there. A short email to one of your lists can go from
[Communications](../../modules/engage/README.md) with no mailing service at all.

> Try the link first on an audience with nobody real in it, so you can see what
> it does before your readers are involved.

There is also **a practice service**. It is made up and sends nothing anywhere,
so you can see how the link works before you make a key.

## Before you link it

**Mailchimp keeps people's details in the United States.** Sending them there is
a transfer outside the UK. Mailchimp says it is certified under the UK
Extension to the EU-US Data Privacy Framework, and has a
[page about transfers](https://mailchimp.com/help/mailchimp-european-data-transfers/).
Check that with whoever looks after data protection for you, add Mailchimp to
your privacy notice, and record it in your
[data protection impact assessment](../compliance/dpia-template.md).

You also need these on your Fairfold server: `TPS_CONNECT_SECRET`, which
encrypts the key, and `TPS_SUPPRESSION_SECRET` and `TPS_UNSUBSCRIBE_SECRET`,
which Fairfold needs to record an unsubscribe. If your server limits where it
may connect, it also has to [allow Mailchimp's address](../self-hosting/install.md).
Without them only the practice service can be linked. A public demo takes no
key either, because anybody can sign in to it.

## Who can do what

| Task                                                                          | Permission                                                    | Roles that have it                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| See the link, who was sent and what became of them | View mailings, who they went to, stories and events | Programme manager, Analyst |
| Stop sending a list, update now | Send a mailing to the people who agreed to it | Programme manager |
| Link an account, change its key, choose the audience, choose who goes, end the link | Link your mailing service and choose who is sent to it | Programme manager |

Linking an account decides where people's addresses go, so it has a permission
of its own and asks you to confirm it is you. An administrator can take it from
one role and give it to another in
[Team and roles](team-and-roles.md).

## Link it

1. In Mailchimp, open your profile, then **Extras**, then **API keys**, and make
   a key.
2. In Fairfold choose **Communications**, then **Mailing service**. Choose
   Mailchimp and paste the key. It is encrypted and never shown again.
3. Choose the **audience** in Mailchimp that people go to, and **what they must
   have agreed to hear about**. You can't change either later without ending the
   link, because everybody sent agreed to that and nothing else.
4. Choose **Send a list or segment**. Pick everyone who agreed, or one list or
   segment from your CRM, and give it a tag. Fairfold says how many people would
   go, and how many would not and why, before you start.

You can send up to 20 lists and segments, each with up to 50,000 people.

An organisation on a list is sent as its current contacts, each by their own
address and their own consent.

## What goes to Mailchimp

For each person: their email address, first name, last name, and the tags of the
lists they are on. Nothing else goes. Nothing at all goes about somebody who has
not agreed, or has no email address.

Anybody who can sign in to your Mailchimp account can see the tags, so choose
words that say nothing private. “Spring news” is a good one. “Bereaved families”
is not.

Fairfold brings Mailchimp up to date every hour, or when you choose
**Update now**. It checks each person's consent again as they go.

## When you write a newsletter there

**Send each campaign to a tag, not to the whole audience.** Taking somebody off
a list in Fairfold takes the tag off in Mailchimp. They stay subscribed there,
because they have not asked to leave. The page says how many people are there
with no tag.

If your audience sends an automatic welcome to new subscribers, decide whether
you want that before you send a list. New people may get it.

## When somebody leaves

| What happens | What Fairfold does |
| --- | --- |
| They unsubscribe from a Mailchimp email | Ends their consent here within the hour, so no mailing from Fairfold on that subject reaches them either |
| They unsubscribe here, or take their consent back | Unsubscribes them in Mailchimp within the hour |
| Somebody rings and asks you to stop | Record it on their page in CRM, under **Marketing**. Their consent ends here at once, and Fairfold unsubscribes them in Mailchimp within the hour |
| Their email bounces for good | Marks them “Email bounced”. Their consent stands, because they did not ask to leave |
| You archive or delete them in Mailchimp | Leaves them out there. If Mailchimp says they had unsubscribed first, their consent here ends. If it can't say, their consent stands, but no mailing from Fairfold on that subject reaches them either |
| Their email address changes here | Archives the old one in Mailchimp and sends the new one |
| You [erase them](retention-and-subject-access.md) here | Deletes them in Mailchimp for good within the hour. Mailchimp never lets that address be added again except by them |

**Fairfold never subscribes anybody again.** Once somebody has unsubscribed
in Mailchimp, been archived or been deleted there, only they can sign up again,
on a sign-up form of yours. If they agree in Fairfold after leaving Mailchimp,
their new consent here stands and the page says so.

Mailchimp keeps no time when you unsubscribe somebody yourself, and once they are
archived it no longer says that they had unsubscribed. So Fairfold holds back
anybody who was archived or deleted before it saw them leave. Mailings to them
start again when they agree again here. They also start again within a day of the
same address being subscribed there again, while they are on a list you send. The
mailing says how many it left out and why. This lasts after the link ends, and a
new link does not sign them up.

A subject access export says which service, account and audience somebody's
address went to, and with which tags.

## What it costs in Mailchimp

Mailchimp charges by the number of contacts. People who have unsubscribed count
towards that number, and people who are archived do not
([Mailchimp's explanation](https://mailchimp.com/help/about-your-contacts/)).
Once Fairfold shows somebody as unsubscribed you can archive them there safely.

## If the link stops

Mailchimp may refuse the key, or the audience may have been deleted. The
Communications page then says the link has stopped, and its own page says why.
Until you put it right, nobody new goes and an unsubscribe on one side does not
reach the other, so do it soon. Fairfold tries again every hour.

## End the link

**End the link** brings back the last unsubscribes, then deletes the key. The
people it sent stay in Mailchimp. After that, an unsubscribe or an erasure on
one side no longer reaches the other, so you have to do it in both.

If Mailchimp can't be reached, the link still ends, and the page counts anybody
who should have been deleted or unsubscribed there and was not. Link the same
audience again and Fairfold does those first.

If you switch Communications off, nobody new is sent. Unsubscribes, ended
consents and erasures still cross.

## What it does not do

- It fills one audience in one account. An unsubscribe in another audience is
  not read.
- It brings nobody in from Mailchimp. To start with people who are already
  there, see [bringing data in](bringing-data-in.md).
- It does not bring back who opened or clicked an email.
- If somebody is deleted in Mailchimp by hand, Mailchimp keeps nothing about
  them, so Fairfold can't tell whether they had unsubscribed first.
- If somebody changes their own address on Mailchimp's page, Fairfold does not
  know them by the new one, and does not see them unsubscribe later.
- Two people who share one address are one contact there. If one of them leaves,
  neither is sent.
- Merging two records keeps the consent of the record you keep. If that one had
  not agreed, the other's address is unsubscribed in Mailchimp, and undoing the
  merge does not put it back.
