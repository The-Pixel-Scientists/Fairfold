# Signing grant agreements

You write the agreement for each grant, and the grantee accepts it in the
portal. You can ask for more than one person to sign, such as a chair and a
treasurer. No payment on the grant goes to be paid until everybody it needs has
signed. A payment also waits until the decision is released to the applicant,
whether or not the grant has an agreement.

## Who can do what

| Task | Permission | Roles that have it |
| --- | --- | --- |
| Say how many people sign a new agreement | Manage programmes | Programme manager |
| Write, offer and take back an agreement | Record decisions on applications | Programme manager |
| Sign it | None: they sign in to the portal | The applicant, and colleagues they let submit |

## Set the usual number

1. Open **Programmes** and choose **Signing agreements**.
2. Enter how many people sign, from 1 to 10. It is 1 until you change it.
3. Choose **Save**.

New agreements start with this number. Agreements already written keep theirs.

A grant can still be paid with no agreement at all, as grants from before you used
Fairfold may need to be. Where the usual number is more than one, whoever sends a
payment on a grant with no agreement is told so first, and has to choose **Send without
an agreement**. The [audit log](audit-log.md) records that they did. A grant to one
person is not asked about.

## Write a programme's terms once

1. Open the programme and find **Standard agreement terms**.
2. Choose **Write standard terms**, write them and save.

**Write the agreement** on each of the programme's grants then starts from these
words, with the award, its payments, reports and conditions above them. Change
the words to suit the grant. Leave amounts and dates out of the standard terms:
the grantee reads the payments and conditions with the agreement. Agreements
already written keep the terms they have.

A Programme manager can do this. It needs **Manage programmes**.

## Ask for a different number on one agreement

1. Open the grant and find **Grant agreement**, beside its payments.
2. Choose **Write the agreement**, or **Change the terms** if it is written and
   not offered yet.
3. Change **How many people sign it** and save.

A grant to one person always takes one signature. To change an agreement you have
offered, take the offer back first. That ends any signatures given to it.

## What the grantee does

Everybody on the application is told by email that the agreement is ready and how
many people must sign it. Each signer:

1. signs in to the portal as themselves;
2. reads the agreement, the dates, the payments and the conditions;
3. gives their role at the organisation, ticks the box and signs.

A signer with no name in **Your details** is asked to add it first. Their name is
kept as it was when they signed, whatever they change it to later.

The applicant can invite a colleague from the application's own page and let
them submit. That colleague can then sign too. If fewer people can sign than you
asked for, both you and the grantee are told on the agreement. If a signature is
still wanted when a colleague is invited, their invitation says so.

Two accounts that read their email at one address count as one person, so they
give one signature between them. Adding something after a plus sign to an
address, such as `sam+chair@example.org`, does not make it another.

While an agreement waits for signatures, you see who can still sign and who has
been invited to. If a signer also applies to you for another organisation, the
agreement names that organisation, so you can decide whether they are the second
person you had in mind.

The last signature accepts the agreement, and whoever offered it gets an email.
You see who signed, their role, and the day and time.

## If something changes before everybody has signed

A signature is for exactly what that person read. If you change the award, its
dates, its payments or its conditions before the last person signs, the earlier
signatures stop counting, and those people are marked **Needs to sign again**.
That includes what a payment depends on, which payment a condition holds back
and the report that meets it, with the day it is due.

You are warned before you save a change to the payments or conditions that ends
a signature. Once you save, everybody on the application gets a message, by
email and in the portal, that says the agreement must be signed again. The
signatures that ended stay listed, so the record shows who signed twice.

Marking a condition as met, or a payment as made, changes nothing about the
signatures.

## If the conditions change after everybody has signed

You can still add, change or remove a condition once the agreement is accepted.
The signatures stand, for the conditions as they were. You and the grantee both
see that the conditions have changed since, with the ones that were signed and
the payment each held back. Moving a condition to another payment counts as a
change, even where its words are the same.
Everybody on the application gets a message to say that the conditions have
changed. It does not ask them to agree, so get their agreement in writing first.
The [audit log](audit-log.md) keeps what each condition said before and after.

## If you take an offer back and change the terms

Fairfold keeps the terms of every offer. When you offer the agreement again, you
and the grantee can both read the terms offered before, with the day each was
offered. The message to the grantee says whether the terms have changed. No
signature given to an earlier offer counts.

An agreement accepted before version 1.2 has no copy of the conditions it was
signed with, and says so.

## What a signature here is

Fairfold keeps who signed, the role they gave, when, and a fingerprint of what
they read. The fingerprint is a SHA-256 hash, shown with the signatures to you and
to the grantee. Signatures with the same one were given to the same words. It checks that each signer has their own account, with an email
address they have confirmed. The applicant chooses who can sign, so Fairfold does
not check that somebody is the treasurer because they said so. If that matters
for a grant, check the names against the organisation's own list of trustees.

It does not make a signed PDF or a certificate, and nobody witnesses
it. If your agreement has to be a deed, or your lawyers want a sealed document,
use a signing service for it and keep the link with the grant's documents.
