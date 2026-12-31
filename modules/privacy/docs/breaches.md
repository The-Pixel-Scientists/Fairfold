# Personal data breaches

Use this guide to record a personal data breach, assess it and record who you
told. You need the `privacy.breaches.manage` permission. Under UK GDPR Article
33 you must tell the ICO within 72 hours of becoming aware of a breach, unless
it is unlikely to risk people. Article 34 covers telling the people affected.
If you answer to another regulator, give its name under **Settings**, then
[**Wording**](../../../docs/admin/settings-and-theme.md#use-your-own-words). The
EU's GDPR sets the same 72 hours.
Confirm what applies to you with your own data protection adviser.

The tool records and counts the time, and reminds your colleagues of it. It
sends nothing to the ICO or to the people affected. For what to do about the
incident itself, follow your incident runbook.

## Record a breach

1. Open **Data Protection**, then **Breaches**.
2. Choose **Record breach**. The dialog says that nothing is sent to the ICO, and
   that your colleagues who manage breaches get an email.
3. Enter **When you became aware**. This starts the 72-hour clock. It is the
   time you were aware, which may be after the breach was found.
4. Enter **When the breach was found**, and **What happened**.
5. Choose the kinds of data involved. The special category choices say so.
6. Enter roughly how many people and records, or leave them blank if you do not
   know. Describe the likely consequences and what you have done about it.
7. Choose **Record breach**.

Times in the future are refused. Do not put names in the description unless you
must. The description is treated as special category text.

## Watch the clock

The breach page shows a **72-hour clock**: "23 hours left to tell the ICO, by
3:15pm on 9 December 2026". Hours are elapsed hours, not working hours. A
weekend or a clock change does not move the deadline. Times show in your
funder's time zone.

If the deadline passes, the page says "ICO deadline passed 4 hours ago". The
breaches list shows the same. The **Overview** puts a breach the ICO may need to
hear of first until somebody records that they told the ICO, or an assessment
says there is no need to.

## Reminder emails

Fairfold emails everyone whose role lets them manage breaches:

- at once when somebody else records a breach
- on the last morning or two of the 72 hours, when no more than 36 are left
- once more, the morning after the 72 hours have passed

The morning emails go at 07:45 UK time. They stop when somebody records that
you told the ICO, or an assessment says there is no need to. An email holds
the deadline and a link. It never says what happened.

## Assess it

Choose **Add assessment**. Say whether the breach is unlikely to risk people, a
risk to people or a high risk to people. Say whether the ICO needs to be told,
whether the people affected need to be told, and why.

Each assessment is kept as it is. Add another if the picture changes. The tool
does not decide for you. As a guide, Articles 33 and 34 set the tests: tell the
ICO unless it is unlikely to risk people, and tell the people affected when it
is a high risk. Ask your adviser if you are unsure.

## Record that you told the ICO

After you have told the ICO yourself, choose **Record that we told the ICO**.
Enter when you told them and the **ICO reference** they gave you.

If that was more than 72 hours after you became aware, you must also give a
reason: Still investigating, A processor told us late, Reported in phases, or
Another reason. If it was within 72 hours, leave the reason blank. The tool
refuses a time before you became aware.

## Record that you told the people affected

After you have told them, choose **Record that we told the people affected**.
Enter when and how: email, post, phone or in person. The tool refuses a time
before you became aware.

If you record either of these on another day, or after the deadline, the page
says so beside the time you gave: "Recorded on 31 December 2026 by" and the
name, "7 days after the deadline".

## What is recorded

Recording, changing, assessing and telling each write an audit event, as does
opening a breach. The event holds ids and codes, never the description.

## How long it is kept

A breach is deleted, with its assessments, six years after anyone last changed
or assessed it. You can set another period, from a year upwards, under
**Settings**, **Data retention**. Article 33(5) says to document every breach
but not for how long, so check the period with your adviser.

## Next

- Your incident runbook, for the steps to contain and investigate. If you host
  the software yourself, the [runbooks](../../../docs/runbooks/README.md) are
  where the operator's own procedures live.
- [Records of processing](records-of-processing.md)
