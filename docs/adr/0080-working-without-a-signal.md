# ADR 0080: What a phone may hold when it works without a signal

- **Status:** proposed
- **Date:** 2026-12-22
- **Deciders:** Aaron Gardner

## Context

Staff who visit funded organisations often have no signal in the building.
Fairfold Field App lets them take a visit out on a phone, fill in the
checklist, write notes and take photos, and send it all when the signal
comes back. Other tools will add their own forms to it later.

Until now nothing Fairfold holds has been kept on a device. The API answers
with `Cache-Control: no-store`, the console session is a cookie that ends
after 30 minutes without use ([ADR 0010](0010-authentication-security-rules.md)),
and a page reads what it needs each time. Working without a signal breaks
all of that, so this record settles four questions:

1. What may a phone hold?
2. How is it locked, and how is it wiped?
3. How long does it stay signed in?
4. What happens when two people changed the same record?

The limits are practical ones. There is no app store build, so this is a web
page the phone installs. A web page cannot reach the phone's secure key
store. A phone with no signal cannot be told to wipe itself. And the browser
may clear a site's storage: WebKit evicts by least recent use unless the
site has been granted persistent storage, and says it weighs whether the
site was opened from the home screen
([WebKit, Updates to Storage Policy](https://webkit.org/?p=14403)).

## Options considered

1. **A native app for each platform.** The phone's key store and remote wipe
   through device management, at the cost of two more code bases, two stores
   and a release process no self-hosting organisation can run for itself.
2. **Cache the API's answers in the browser and replay requests later.** The
   least code. It leaves personal data readable on the phone, holds far more
   than the visit needs, and replaying a save overwrites whatever a colleague
   did in the meantime.
3. **Take out named records, sealed, and send back only what was changed.**
   A person picks what to take. The phone holds that and nothing else,
   encrypted under a passcode, for a set number of days.

## Decision

Option 3.

### What a phone may hold

- Only records the member took out one by one. There is no "download
  everything", and no list, search result or other record is kept.
- For each: a title, the few lines needed to do the visit, the form, and the
  answers as they stood. A tool states these field by field
  (`FieldSource` in the module's contracts). It may not offer special
  category data, bank details or a safeguarding record. The contract has no
  way to mark such a field as allowed.
- What the member wrote or photographed until it is sent. Once the server
  has it, the phone deletes it.
- Photos are drawn again at a smaller size before they are kept. This drops
  the location and other hidden details a phone writes into a photo.
- A record taken out is deleted from the phone after a set number of days:
  7 unless the organisation chooses otherwise, and never more than 14. Work
  not yet sent is never deleted by a timer, because it may be the only copy.
- The server keeps, for each record taken out, who took it, on which phone
  and until when. To spot a change it keeps a digest of each answer, not a
  second copy of the answer.

### How it is locked

- The first time a phone is used, the member chooses a passcode for it, of at
  least 8 characters and not only digits. It is not their account password,
  and the page says so.
- A random 256-bit key seals everything on the phone with AES-GCM. That key is
  kept only wrapped, first under a key made from the passcode with
  PBKDF2-HMAC-SHA-256 at 600,000 rounds, which is
  [OWASP's current figure](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html),
  and then under a second key the browser holds and will not export.
- The unwrapped key is in memory only. It goes when the page closes, when the
  member locks it, and after a set time without use: 10 minutes unless the
  organisation chooses otherwise, from 1 to 30.
- After 10 wrong passcodes in a row the phone wipes itself. The organisation
  can choose from 5 to 10.
- What is in the clear on the phone, because it is needed before the passcode
  is typed: that Field App is set up there, the phone's id and the name its
  member gave it, the id of their membership, the rules it keeps, which
  country's number and date formats they use, how many wrong passcodes were
  tried, how many records it holds and how many are not sent, and the days on
  which they run out. None of it says who a record is about.

**What this does not do.** Someone who copies the browser's files off an
unlocked phone and has the skill to read them can try passcodes with no
limit on tries. The rounds slow that down and a longer passcode defeats it.
The phone's own lock and storage encryption remain the first defence, and
the admin guide says to require them. A passkey that hands the page a secret
(the WebAuthn PRF extension) would be better than a passcode. It is the
likely next step once every phone browser we support has it.

### How it is wiped

- The member can remove one record, or everything, at any time.
- An administrator can stop a phone from the devices page. The phone wipes
  itself the next time it reaches the server, unsent work included. _It needs
  nobody signed in, since a member whose phone is lost is often suspended as
  well: the phone asks by its own random id, and is told only whether it was
  stopped._
- **An offline phone cannot be wiped from the office.** The devices page says
  so in those words beside the button. What protects it until then is the
  passcode, the limit on tries and the number of days.

### How long it stays signed in

- It does not. Field App holds no token, and nothing in it extends a session.
  Taking a record out and sending work back need an ordinary signed-in
  console session, with multi-factor authentication, under the rules of ADR
  0010 unchanged.
- The passcode opens what is on the phone, and nothing on the server.
- What is on a phone belongs to one membership. If another member signs in on
  the same phone, their work cannot be mixed: the server refuses a send for a
  record someone else took out.
- A member who has left, or lost the permission, can send nothing.

### When two people changed the same record

- The phone sends only the answers the member changed.
- For each, the server compares three things: the answer as it was taken out,
  as it is now, and as the phone sends it. If nobody else touched that
  answer, or both people gave the same one, the phone's is applied. Otherwise
  the answer is a **clash**.
- With no clash, everything is applied at once. With one, none of the
  changed answers is applied. They wait together, and a person sees both
  answers side by side and settles each. Applying the rest at once was
  considered and dropped: a visit with half its answers reads as a finished
  one.
- New photos and new follow-up actions only add to what is there, so they can
  never clash. They are kept with the record straight away, even while the
  answers wait.
- The member who sent it, or someone with the permission to see everything
  sent, settles it. They need the tool's own permission on the record too.
  If the record changes again while they are choosing, they are shown the new
  answer and asked again.
- Until a clash is settled the server holds the phone's answers. When it is
  settled they are deleted, and what stays is which answers clashed and
  whose was kept. From v1.2.4 an answer nobody used goes in the record's own
  history ([ADR 0141](0141-what-a-field-said-before.md)), where whoever may
  open the record can read it.
- A record taken out is sent back once. A send repeated because the first
  reply was lost carries the same id, so the server applies it once. If the
  member changed something in between, the id differs, and the server refuses
  the second send rather than drop what was added. The phone keeps the work
  and says to take the record out again.

### How it is delivered

- One page of the console, `/<organisation>/field/phone`, works without a
  signal. A service worker whose scope is that page alone keeps the page and
  its scripts, never an API answer. The rest of the console is untouched.
- The page is kept together with the response headers it came with. Its
  content security policy and the nonce in it were made for each other, so
  the policy of [ADR 0006](0006-design-system.md) holds offline too. A
  repeated nonce matters little here: it allows a style element, never a
  script.
- The page asks for the newest version first and uses the kept one only when
  the server cannot be reached. A phone that has been offline through an
  upgrade can therefore send in an older shape. If the server refuses it, the
  phone keeps the work and says why.
- The page tells the member when it is ready to be used without a signal. It
  does not claim so before every file is kept.

## Consequences

- The Field App page is the only place in Fairfold where data rests outside
  the server. A change to what it may hold is a change to this record.
- An organisation's own data protection impact assessment has to cover its
  phones. The admin guide lists what to say.
- A tool joins by giving a `FieldSource`. It reuses its own permission checks
  and its own save, so an answer sent from a phone passes the same rules as
  one typed in the console.
- A member who forgets the passcode loses what was not sent. There is no way
  round it, and the page says so when the passcode is chosen.
- Someone has to settle clashes. The Field App's first page and the member's
  own list show those waiting.

## Dependency check

None added. Encryption is the browser's Web Crypto, storage is IndexedDB, and
the service worker is a file of our own.
