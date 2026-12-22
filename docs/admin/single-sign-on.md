# Single sign-on

Single sign-on lets your staff sign in with your organisation's own identity
provider. You need the **Administrator** role. Choose **Settings**, then
**Single sign-on**. Only administrators see that section.

Use an **OIDC** (OpenID Connect) provider if you can. That covers Microsoft
Entra ID (formerly Azure AD), Google Workspace, Okta and most others. If yours
speaks only **SAML**, whoever runs your service can switch that on, and then
you can [add a SAML provider](#add-a-saml-provider). Your IT person can supply
the values below.

### Microsoft Entra ID

1. In the Entra admin centre, open **App registrations** and choose **New
   registration**. Any name will do, such as `Fairfold`.
2. Under **Redirect URI**, choose **Web** and leave it blank for now: you copy
   it from the provider card once the provider is added.
3. Under **Certificates & secrets**, make a **client secret** and copy its
   value.
4. The **Issuer or discovery URL** is
   `https://login.microsoftonline.com/<your directory (tenant) ID>/v2.0`.
   The **Client ID** is the application (client) ID.
5. Under **Token configuration**, add the optional claims **email** and
   **xms_edov** to the ID token, so the provider shares each person's address
   and whether its domain is verified in your directory. Entra does not
   otherwise say whether an address is confirmed: it sends whatever an
   administrator typed for the person. Fairfold refuses an address that
   `xms_edov` says is unverified, and only ever accepts addresses on the
   domains you verify here, so the people who can change addresses in your
   directory are the people you are trusting.
6. Entra sends `mfa` in `amr` when someone used multi-factor authentication, so
   you can trust it (see below).

### Google Workspace

1. In the Google Cloud console, open **APIs & Services**, then **OAuth consent
   screen**, and set **User type** to **Internal**, so only accounts in your
   Workspace can use it.
2. Open **Credentials** and make an **OAuth client ID** of type **Web
   application**.
3. Leave **Authorised redirect URIs** blank for now, and copy it in from the
   provider card once the provider is added.
4. The **Issuer or discovery URL** is `https://accounts.google.com`. The
   **Client ID** and **Client secret** come from the OAuth client.
5. Google signs in every Google account under that one address, including
   personal accounts made with a work email address. So Fairfold also checks
   that the account belongs to a Workspace whose primary domain you have
   verified here. Verify that domain even if your staff use other ones too.
   A personal account, or a leaver whose Workspace account is suspended, is
   refused.
6. Google does not say whether someone used multi-factor authentication, so
   choose **Ask for a code from this service as well**, unless you enforce
   2-Step Verification for everyone in Google Workspace and accept that.

## Confirm it is you first

Every change here asks you to confirm it is you. The box appears before a form
opens, so nothing you type is lost. See
[Account security](account-security.md#confirm-it-is-you-first).

## Add a provider

1. Choose **Add OIDC provider**.
2. Enter a **Display name**, for example `Example Trust sign-in`.
3. Enter the **Issuer or discovery URL** (an https address), the **Client ID**
   and the **Client secret**. The software reads the provider's discovery
   document from that address to check it.
4. Under **Multi-factor authentication**, choose how staff prove a second
   factor (see below).
5. Choose **Add OIDC provider**.

The provider card then shows the **Redirect URI** your identity provider needs
from us, with a copy button. Enter it in your identity provider as the redirect
(or reply) address.

To change a provider, open its change form. Leave **Client secret** blank to
keep the saved one. Then choose **Save provider**. The secret is stored
encrypted and is never shown again.

## Add a SAML provider

You see **Add SAML provider** only if whoever runs your service has switched
SAML on. It is off by default, because nobody independent has reviewed this
part of Fairfold yet. If your provider also offers OpenID Connect, use that.

1. Get your provider's **metadata**: an XML file, or an address that shows one.
   - **Microsoft Entra ID:** make an enterprise application, choose **Single
     sign-on**, then **SAML**, and download the **Federation Metadata XML**.
   - **Okta:** on the application's **Sign On** tab, open the metadata URL and
     save the page.
   - **AD FS:** open
     `https://<your AD FS server>/FederationMetadata/2007-06/FederationMetadata.xml`
     and save it.
2. Choose **Add SAML provider** and enter a **Display name**.
3. Paste the metadata, or choose its file, then choose **Fill in the fields**.
   That fills in the **Identity provider entity ID**, the **Single sign-on
   URL** and the signing certificates. You can type them instead.
4. Leave **Signed requests** as it is, unless your provider refuses unsigned
   ones (see below).
5. Under **Multi-factor authentication**, choose how staff prove a second
   factor. Entra ID sends
   `http://schemas.microsoft.com/claims/multipleauthn` when someone used MFA.
6. Choose **Add SAML provider**.

The provider card then shows what your provider needs from us:

| On the card                    | Entra ID calls it                          | Okta calls it               | AD FS calls it                   |
| ------------------------------ | ------------------------------------------ | --------------------------- | -------------------------------- |
| **Service provider entity ID** | Identifier (Entity ID)                     | Audience URI (SP Entity ID) | Relying party trust identifier   |
| **ACS URL**                    | Reply URL (Assertion Consumer Service URL) | Single sign-on URL          | SAML 2.0 POST assertion consumer |

Then check four things at your provider:

- **It signs the assertion**, not only the response, with SHA-256. Entra ID
  does by default. In Okta, set **Assertion Signature** to **Signed**. AD FS
  signs assertions unless someone has changed it.
- **It does not encrypt the assertion.** Fairfold refuses encrypted ones.
- **It sends an email address**, in an attribute called `email`, `mail`,
  `emailaddress` or one of the usual long names, or as the name ID in email
  format. Two different addresses are refused.
- **It sends a name ID that stays the same** for each person. Entra ID's
  default is fine. In Okta and AD FS choose the **persistent** format, or email
  if addresses never change hands. A temporary one is refused.

Last, [verify your email domain](#verify-an-email-domain), as for any provider.

Sign-in always starts here. Someone who chooses the Fairfold tile on their
provider's own page is told to start from this service's sign-in page instead.

### When your provider changes its certificate

The provider card says when each signing certificate ends, and marks one that
ends within 30 days. Before your provider changes over:

1. Choose **Change provider** and paste the new certificate below the old one.
   You can save up to three.
2. Once the provider uses the new one, open the form again and remove the old.

Fairfold trusts exactly the certificates saved here. One that passes its end
date keeps working until you remove it, so a missed date does not lock your
staff out. If your provider tells you a key has leaked, remove its certificate
at once.

### Signed requests

Most providers do not ask Fairfold to sign its requests. If yours does, it
needs a certificate from you, and Fairfold needs the key that goes with it.

Bash (on Windows, Git Bash), in a folder of its own:

```bash
openssl req -x509 -newkey rsa:3072 -sha256 -days 1095 -nodes \
  -subj "/CN=Fairfold sign-in" -keyout key.pem -out certificate.pem
```

Under **Signed requests**, choose **Sign requests** and paste both files. Give
`certificate.pem` to your provider, then delete `key.pem`. The key is stored
encrypted and is never shown again. To replace it, choose **Sign requests with
a new key**. To stop, choose **Do not sign requests**.

## Multi-factor authentication

Staff who have multi-factor authentication (MFA) from neither the provider nor
this service cannot finish signing in. Choose one of two ways:

- **Trust MFA reported by this provider.** List the values your provider sends
  when it has done MFA: for OIDC as `amr` or `acr` values, such as `mfa` for
  Entra ID, and for SAML as authentication context classes.
  Staff who used MFA at the provider are not asked for a code here. Enter
  at least one value.
- **Ask for a code from this service as well.** Staff always enter a code from
  their authenticator app after the provider.

If you are unsure what your provider sends, choose the second.

## Verify an email domain

A provider applies to staff by the domain of their email address, and only
after you prove you own the domain.

1. On the provider card, enter the **Email domain**: the part after the `@`,
   for example `example.org`. Add it.
2. The card shows a DNS record with a **Record name** and a **Record value**.
   Add that record at your DNS host.
3. Wait a few minutes for DNS to update.
4. Choose **Verify domain**.

The domain shows **Verified**, or **Waiting for verification** until the
record is found. If it is not found, the page says so. Check the name and value
match exactly, wait, and try again.

## What staff see

On the sign-in page, staff enter their **Work email address** under **Sign in
through your organisation** and choose **Continue with your organisation's
sign-in**. If the address matches a verified domain, they go to your identity
provider and come back signed in. If not, the page says single sign-on could
not start and suggests the password.

Only people you have let in can sign in this way: someone already on the team,
or someone with an invitation waiting, who then accepts it as usual. Anyone
else at the domain is told to ask an administrator for an invitation, and no
account is made for them. The address your provider shares must be in one of
the provider's verified domains.

A sign-in through your provider counts only at your funder. Someone who is
also on another funder's team cannot switch to it from that sign-in: they sign
out and sign in to the other funder its own way.

Password sign-in stays available. The software does not yet make staff at a
domain use single sign-on: enforced single sign-on is not yet available.

When an action asks staff to confirm it is them, the box offers **Confirm
through single sign-on** beside the password. Your identity provider asks them
to sign in again, then they come back to the page they were on and repeat the
action. Anyone with an authenticator app also enters its code first, just as
they would with a password. This is how staff who joined through single sign-on,
and so have no password, confirm it is them. The provider must sign them in
afresh: a sign-in it remembers from earlier does not count, and a sign-in as
someone else is refused.

If sign-in fails, staff see "Single sign-on did not work", with the reason:
for example the sign-in took too long, they are not on the team yet, the
provider shared no confirmed email address, or the sign-in did not start here. They can try again or ask you.

Every change to a provider or domain asks you to confirm it is you, and is
recorded in the [audit log](audit-log.md), for example "SSO provider added".
Each sign-in through a provider is recorded as a sign-in.

## Turn it off safely

Remove a domain to stop one group using it. Remove the provider to stop all of
its domains. Choose **Remove domain** or **Remove provider** and confirm. Staff
then sign in with a password and code instead.

Before you remove one:

1. Check that everyone who uses it has a password and an authenticator app. Ask
   anyone who has not to set them up first.
2. Keep another administrator signed in while you test.

## What your identity provider and the operator do

Your identity provider decides who may sign in there and how strongly it checks
them. The software cannot see that. Your DNS host holds the verification
record. The operator provides the service itself, including its address.
