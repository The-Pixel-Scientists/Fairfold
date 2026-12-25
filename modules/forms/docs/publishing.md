# Publish a form

Publishing turns the saved draft into a numbered version that people answer.
A published version cannot be changed. To change the form, you edit the draft
and publish again, which makes the next version.

## Set who can answer, and when

Open the form, then choose **Form settings**.

1. **Title** and **Description**. People see the description under the title.
2. **Who can answer** has three choices: **People who sign in**, **Anyone**
   and **Anyone, signed in or not**.
3. **Opens** and **Closes** are optional and are in UK time. Leave **Opens**
   empty to open when you publish. Leave **Closes** empty to keep the form
   open. The closing time must be after the opening time.
4. **Places** is optional: how many responses the form takes, such as the seats
   at an event. Once they are all in, nobody else can answer, unless you keep a
   waiting list. When two people send at once for the last place, one gets it
   and the other is told the form is full. A response you mark as spam gives
   its place back.
5. **Keep a waiting list once the places are taken** is for a form with places
   that only people who sign in answer, because nobody else can be told that a
   place has come free. See
   [Places and the waiting list](responses-and-totals.md#places-and-the-waiting-list).
6. **Take one response from each person** is for forms that only people who sign in
   answer, because nobody else can be told apart. Someone who has answered is
   shown a link to what they sent. Leave it off for a form that more than one
   volunteer role asks for, or people can only apply for one of those roles.
7. **Message once the form is closed or full** is what people read when they
   come too late. Say what they can do instead, such as when you will open again.
8. **Confirmation message** is optional. People see it after they send their
   answers. If you leave it empty, they see "Thank you. We have your answers."
9. **Email people to say their response has arrived** sends your confirmation
   message and a link to their own copy, never their answers. Only people who
   sign in get it, because nobody else gives an address.
10. **Follow up each response** gives staff a list to work through. See
    [Follow up responses](responses-and-totals.md#follow-up-responses).
11. Choose **Save settings**. The page says "Settings saved."

Forms that anyone can answer cannot ask for files or answers counted only in
totals. See [Anonymous forms and spam](anonymous-forms-and-spam.md).

A calm, honest confirmation message says what happens next and what is kept.
For example: "Thank you. We read every response. We keep your answers for 12
months."

## Publish

1. Open the form and choose **Publish form**. The builder saves the draft
   first.
2. The dialog is titled "Publish version 2?" (with the next number). It
   repeats that a published version cannot be changed and shows who can
   answer.
3. Choose **Publish form** to confirm, or **Keep editing**.

The page then says "Version 2 is published." A form with no published version
says "Not published yet. Nobody can answer until you publish it."

Each response keeps the version it was answered on. Changing the form later
never alters old answers. If you publish while someone is answering without
an account, the page tells them "This form changed while you were answering"
and asks them to check their answers and send again. It keeps their answers to
questions that still exist.

## When publishing is refused

The server compares the draft with every version published before it. It
refuses to publish if:

- a question's type changed. The message is "This question had another type
  when it was published. Change it back, or add a new question instead."
- a question's sensitivity was lowered. The message is "This question was
  published with a higher classification. Set it back, or add a new question
  instead."
- the form can be answered by anyone and has a file question or an **Only in
  totals** question. The messages are "Forms anyone can answer cannot ask for
  files. Remove this question, or let only people who sign in answer." and the
  same for questions only counted in reports.

The builder also warns about a lowered sensitivity before you try. Each
problem shows next to its question. To fix a changed type or a lowered
sensitivity, set it back and add a new question for what you wanted. Removing
a question and adding a new one is allowed.

## Who can answer is fixed with each version

The **Who can answer** setting in force when you publish is recorded on that
version. If you change it, publish again for the change to apply to new
answers.

## Share the form

Open the form and choose **Share**. The page gives you the form's link and a
**QR code** for a poster, a leaflet or a slide. Download the code as a picture
(PNG), or for print (SVG), which stays sharp at any size. Print it at least
2 cm wide with its white border, and scan it once yourself first. The code is
drawn in your browser and holds the form's link and nothing else, so nobody is
counted or followed when they scan it.

A form that anyone can answer can also sit in a page of your own website. See
[Show a form on your own website](embedding.md).

## Close, archive or bring back

These are at the end of **Form settings**.

- **Close form now** stops responses at once by setting the closing time to
  now. Someone part way through cannot send, and is told so. To open the form
  again, change or clear **Closes**.
- **Archive form** puts away a form you have finished with. Nobody can answer
  it, its address says "not found", and it cannot be changed. Its responses
  stay, can still be read and followed up, and are deleted on their dates.
- **Bring this form back** undoes that. The form is as it was, so one that had not
  closed takes responses again.

## How long responses are kept

Under **How long responses are kept**, **Months to keep responses** accepts
1 to 120. A new form keeps responses for 12 months. A form that anyone can
answer can keep them for 12 months or less, because nobody can be identified
to ask what they want. If you try to set more, the page says "Keep responses
to a form anyone can answer for 12 months or less. Shorten how long they are
kept first."

Choose **Change retention**. You are asked to confirm it is you, and only
members with the permission to change how long form responses are kept (the
administrator by default) can do it. Shortening retention can remove
responses, which is why it is separate from building forms.

Someone who may change retention but not build forms does not see a form's
settings. For them, **Forms** opens on **How long responses are kept**: every
form with its months, and a page for each where they change it. Someone who
may do both reaches the same list from the **Retention** button on **Forms**.

The database sets each response's end date when it is sent, and no screen or
route changes it. A nightly job deletes responses once that date passes; see
[Responses and totals](responses-and-totals.md).

## Rules that apply

- Each version, and each change of settings or retention, is recorded in the
  audit log. A publication records the version number, never the content of
  the form.
- Settings changes are versioned configuration with author and history.
- Another funder cannot publish, change or see your forms.
