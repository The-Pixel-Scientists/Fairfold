# Show a form on your own website

A form that anyone can answer can sit inside a page of your own website.
People answer it there, without leaving the page or signing in, and the
response arrives with the others.

You need three things: the service switched on for it, your website on your
organisation's list, and a published form.

## Before you start

Whoever runs Fairfold for you turns this on once, for everyone, because it
needs a web address of its own. If **Share** on a form says the service is not
set up to show forms on other websites, ask them. The steps for them are in
[Forms on other websites](../../../docs/self-hosting/install.md#forms-on-other-websites).

## 1. List your websites

An administrator does this.

1. Go to **Settings**, then **Websites**.
2. Enter your website's address, such as `https://www.example.org`. A longer
   address from your browser works too: the page keeps only the part it needs.
3. Select **Add website**.

Each address counts by itself. If people reach your website at both
`example.org` and `www.example.org`, list both. The list holds up to 20.

Browsers show your forms on the websites listed and refuse them everywhere
else, so nobody can put your form on a page that pretends to be yours. When
you remove a website, its page stops showing the form within a minute.

## 2. Copy the code

1. Open the form and select **Share**. The form must be published, and anyone
   must be able to answer it.
2. Check **Name of the form on your page**. Screen readers say it when
   someone reaches the form.
3. Leave **Fit the box to the form** ticked unless your website does not allow
   scripts. Without it, choose a height, and a longer form scrolls inside its
   box.
4. Select **Copy** under the code.

**How it looks** shows the form as wide as a phone, a column of text or a full
page.

## 3. Paste it into your page

In your website's editor, add an HTML, custom code or embed block where the
form should go, and paste the code into it. Editors name the block
differently, and some only offer it on certain plans.

Open the page as a visitor would and send a test response. You can mark it as
spam afterwards so it is not counted.

When you publish a new version of the form, the page shows it without new
code. When the form closes, the page says so.

## What people see

- Your organisation's name, colours and corners, and dates and numbers written
  the way your organisation writes them.
- No sign-in, no menu and no cookie banner, because the form sets no cookie.
- A note that their answers are kept on their device until they send them, for
  this website only, with a button to clear them.

## If the form does not appear

| What you see                                               | What to do                                                                                                                                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An empty box, or one that says the page refused to connect | The website is not on the list, or is listed with a different address. Compare it with the address bar, `www` included. Forms switched off for your organisation looks the same. A change takes up to a minute |
| "We cannot find this form"                                 | The form is no longer open to anyone, or the address in the code was changed. Copy the code again                                                                                                              |
| The code itself, as text                                   | The block shows text rather than running it. Use your editor's HTML block                                                                                                                                      |
| The form, in a box that scrolls                            | Your website removed the script line, or does not allow scripts from other addresses. Ask whoever runs it to allow the address in the `src` of the `script` line, or set a height instead                      |

## What stays the same

- Only forms that anyone can answer can go on a website. Nobody signs in from
  inside another page. For a form where people sign in, use its link.
- The console and the portal can never be shown inside another website.
- Everything in [Anonymous forms and spam](anonymous-forms-and-spam.md) holds:
  the browser check, the limits and the spam marking.
