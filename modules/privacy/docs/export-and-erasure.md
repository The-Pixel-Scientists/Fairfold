# Export and erase a person's data

Use this guide to answer an access, portability or erasure request. You need
the `privacy.requests.export` or `privacy.requests.erase` permission. Both ask
you to confirm it is you before they start.

Nothing is exported or erased until a named person on your team chooses to. The
tool never does either on a schedule, in bulk or on its own.

## Before you start

The request must be open, and its identity check must be **Verified** or **Not
needed**. Otherwise the tool says "Check and record the person's identity
before you start this." Open the request and edit it to update the check.

Export is for access and portability requests. Erasure is for erasure
requests. The server refuses any other kind, even if the screen shows the
button.

If the panel says "They may have another record with you", open each record it
names before you go on. An export or an erasure reaches only the record the
request is about and those merged into it. See
[One person, two records](../../../docs/admin/retention-and-subject-access.md#one-person-two-records).

## Export a person's data

1. Open the request and find the **Export and erasure** panel.
2. Choose **Export this person's data**.
3. Confirm it is you if asked, then choose **Export this person's data** in
   the dialog.
4. The panel says "The export is being made". A background job makes the file,
   so the service's worker must be running. The panel checks again by itself
   and usually takes a few minutes.
5. When it says "The export is ready", choose **Download as a Word document**
   for an access request. For a portability request, choose **Download for a
   computer (JSON)**: Article 20 asks for a format another system can read.

The export collects what you hold about the person from every tool, including
tools you have switched off. The field classification map decides which fields
it reads, so a new field is included from the day it ships.

The Word document sets the data out tool by tool, with each question the person
was asked beside what they answered, so you can read it and take out what they
should not have. Both files hold the same data.

Only you can download them. They are deleted after 7 days. The panel then says
"The export has been deleted". Start another export if you need it again.
Nothing is sent to the person for you. Check the file for other people's details
first. If they asked from the portal, you can then
[hand it over there](rights-requests.md#hand-them-a-file). If they did not,
send it to them yourself. The JSON file cannot be handed over on the portal, so
agree another safe way to send that one.

If it fails, the panel says "No file was made." Ask the operator to check the
service.

## Erase a person's data

1. Open the erasure request and find the **Export and erasure** panel.
2. Choose **Erase this person's data**.
3. Read the dialog. It says this cannot be undone.
4. Type the person's name exactly as shown. This guards against erasing the
   wrong person.
5. Confirm it is you if asked, then choose the erase button, which carries the
   person's name.

Erasure removes or anonymises personal data in every tool, including tools
that are switched off. It does not delete the person's record. It anonymises it
in place and marks it as erased, so everything that points to it still works.

In this tool it clears the request summary and task titles, and deletes any
files handed over on the person's requests. It keeps the
request's kind, dates, clock changes and outcome, so you can show you dealt
with it.

The audit trail keeps ids and codes only. It is append-only, so the history
stays true and the erased person cannot be read from it.

When it finishes, the panel says "The person's data has been erased." If it
cannot finish, nothing was erased. A legal hold placed since, or a role the
person still has with you, stops it. If there is neither, ask the operator to
check the service.

### What stays

Some records must stay for a time whatever the person asks, and the request
shows them before you erase, under **What an erasure leaves in place**, with
the law behind each and the day it ends:

- bank details that money was paid to, for seven years from the last payment.
  Fairfold then deletes them by itself;
- the record that the person asked, and when you answered.

Tell the person what stays and why. If you must keep something Fairfold does
not list, ask your data protection adviser before you start.

If somebody has placed a [legal hold](legal-holds.md) on the person, the
request says "A legal hold stops this erasure" and offers no erase button.

## Next

- [Rights requests and deadlines](rights-requests.md)
- [Retention and subject access](../../../docs/admin/retention-and-subject-access.md)
