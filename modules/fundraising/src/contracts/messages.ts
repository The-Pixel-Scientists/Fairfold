// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's messages, in the words of docs/CONTENT-STYLE.md: what is
// wrong and how to fix it. None repeats a submitted value. Validation
// messages are attached with says(), which marks them as written from a
// catalogue, so messageForIssue() shows them on both sides. Refusals are
// the detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const fundraisingMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  searchTooLong: 'Search with 100 characters or fewer.',
  wordLabel: 'Enter a name.',
  wordKey: 'An entry keeps the key it was made with.',
  wordOnce: 'Each entry in a list needs its own name.',
  wordKept: 'An entry that has been saved can be archived, but not removed.',
  wordOpen: 'Keep at least one entry in this list that is not archived.',
  stageOpen: 'Keep at least one stage that is still open and not archived.',
  wordLimit: 'Have up to 40 entries in a list.',
  likelihood: 'Enter a whole number from 0 to 100.',
  letterName: 'Enter a name for this letter.',
  letterSubject: 'Enter a subject.',
  letterBody: 'Write the letter.',
  letterLimit: 'Have from 1 to 20 letters.',
  charityName: 'Enter the charity name HMRC knows you by.',
  declarationWording: 'Enter the wording a donor agrees to.',
  purposes: 'Choose purposes from the list.',
  days: 'Enter a whole number of days from 1 to 365.',
  lateDays: 'Enter a whole number of days from 0 to 90.',
  lapseMonths: 'Enter a whole number of months from 1 to 120.',
  reference:
    'Enter a reference of up to 60 letters, numbers, spaces and . / _ : # - that starts with a letter or number.',
  askCurrency: 'This ask is in another currency. Choose one in the same currency.',
  donor: 'Choose a person or an organisation from the search results.',
  receivedOn: 'Enter the day it came in, which cannot be after today.',
  returnGift:
    'Choose a gift this money could have gone back from: in the same currency, no smaller, and from before it went back.',
  giftAlike:
    'A gift like this is recorded already, with the same amount and day. If this is another one, say so below and record it again.',
  amount: 'Enter an amount above zero, up to 1,000,000,000.',
  benefit: 'Enter what the donor got back, from zero up to the size of the gift.',
  currency: 'Choose a currency your organisation uses.',
  method: 'Choose how it was paid from the list.',
  campaign: 'Choose a campaign from the list, or leave it empty.',
  campaignCurrency: 'This campaign counts another currency. Choose a campaign in the same one.',
  fund: 'Choose a fund from the list, or leave it empty.',
  oneSource: 'A gift belongs to one regular gift, pledge, legacy or ask.',
  promise: 'Choose a regular gift or pledge from the same donor.',
  legacy: 'Choose a legacy from the list.',
  ask: 'Choose an ask from the list.',
  giftAidBar: 'Choose a reason from the list, or leave it empty.',
  voidReason: 'Say why it is being taken out.',
  givenBackOn: 'Enter the day the money went back, from the day the gift came in up to today.',
  frequency: 'Choose how often it is paid.',
  startsOn: 'Enter the day of the first payment.',
  endsOn: 'Enter a last day that is on or after the first day, or leave it empty.',
  promiseKind: 'Choose a regular gift or a pledge.',
  pledgeDates: 'Enter from 1 to 60 days, each once, that add up to the pledge.',
  dueOn: 'Enter the day it is due.',
  stoppedOn: 'Enter the day it stopped.',
  stopReason: 'Say why it stopped.',
  estateName: 'Enter the name of the estate.',
  share: 'Choose what the will leaves you.',
  stage: 'Choose a stage from the list.',
  toldOn: 'Enter the day you were told, which cannot be after today.',
  expectedOn: 'Enter the day you expect it, or leave it empty.',
  campaignName: 'Enter a name for the campaign.',
  kind: 'Choose a kind from the list.',
  parent: 'Choose a campaign that is not itself an appeal, in the same currency.',
  lead: 'Choose someone who can use Fundraising.',
  firstDay: 'Enter a first day, or leave it empty.',
  askName: 'Say what you are asking for.',
  decisionOn: 'Enter the day they decide, or leave it empty.',
  nextOn: 'Enter the day of the next step, or leave it empty.',
  way: 'Choose how the declaration was given.',
  givenOn: 'Enter the day it was given, which cannot be after today.',
  covers: 'Choose one gift, or every gift from a day on.',
  fromOn: 'Enter a first day no more than four years before the declaration was given.',
  coveredGift: 'Choose one of the gifts from this donor.',
  title: 'Enter a title of up to 20 characters, or leave it empty.',
  firstName: 'Enter their first name, in 35 characters or fewer.',
  lastName: 'Enter their last name, in 35 characters or fewer.',
  house: 'Enter the house name or number, in 40 characters or fewer.',
  postcode: 'Enter a full UK postcode, such as SW1A 2AA.',
  overseasPostcode: 'Leave the postcode empty for a home outside the United Kingdom.',
  confirmedOn: 'Enter the day you confirmed it in writing, on or after the day it was given.',
  endedOn: 'Enter the day the donor ended it.',
  claimTo: 'Enter a last day, which cannot be after today.',
  sentOn: 'Enter the day it was sent, which cannot be after today.',
  settledOn: 'Enter the day the money came in, on or after the day the claim was sent.',
  received: 'Enter what HMRC paid, from zero up to 1,000,000,000.',
  thankItems: 'Choose from 1 to 100 donors to thank.',
  thankGifts: 'Choose gifts from this donor that have not been thanked for.',
  thankPerson: 'Choose someone who can be written to by email.',
  importRows: 'Import from 1 to 1,000 gifts at a time.',
  importName: 'Choose a file with a name of up to 200 characters.',
  personName: 'Enter their first and last name.',
  personEmail: 'Enter an email address.',
  sourceName: 'Enter a name for this connection.',
  sourceSecret: 'Enter the whole key, as the service shows it, of the kind described here.',
  sourceAccountName: 'Enter the client ID, as the service shows it.',
  sourceTooOld: 'PayPal looks back three years at most. Choose a later day.',
  sourceStartOn: 'Enter the first day to read payments from, which cannot be after today.',
  paymentsChosen: 'Choose from 1 to 100 payments, each once.',
  paymentGift:
    'Choose a gift of the same amount, in the same currency, that has not been taken out.',
  fileReference: 'Give a reference of up to 60 letters and numbers, as the file shows it.',
  fileRows: 'Take in from 1 to 1,000 rows at a time.',
  fileGiftAid:
    'This file has Gift Aid the site paid. Say that the site claims the Gift Aid, so that nobody claims it again.',
  fileGiftAidLeft:
    'A row says the site has not claimed Gift Aid, and also gives an amount of Gift Aid. Take one of them out.',
  fileRepeats: 'Two rows have the same reference. Choose the column that is different for each.',
  receiptLetter:
    'Choose a letter that names the gifts and your organisation, with {{gifts}} and {{organisation}} in its wording.',
  smallMethods: 'Choose from your own ways to give, each once.',
  smallYears: 'Choose tax years with small donations to claim on.',
  paidInOn: 'Enter the day it reached the bank, which cannot be after today.',
  paidInFee: 'Enter what was taken off, from zero up to less than the gifts come to.',
  paidInGifts: 'Choose from 1 to 500 gifts, each once.',
} as const;

export type FundraisingMessage = (typeof fundraisingMessages)[keyof typeof fundraisingMessages];

/** Attaches a catalogue message to a schema check. */
export const says = (message: FundraisingMessage) => inOurWords(message);

export const fundraisingRefusals = {
  campaignNameTaken: 'You already have a campaign with this name.',
  campaignLevels: 'An appeal belongs to a campaign that is not itself an appeal.',
  campaignCurrency:
    'Money is already counted under this campaign in its own currency, so the currency stays.',
  campaignClosed: 'This campaign is closed. Reopen it to change it.',
  campaignOpen: 'This campaign is not closed.',
  campaignAppeals: 'Close the appeals in this campaign first.',
  giftVoided: 'This gift was taken out, so it does not change.',
  giftClaimed:
    'Gift Aid was claimed on this gift, so its amount, day and what the donor got back stay as they are. Take it out and record it again if they are wrong.',
  giftInDraft: 'This gift is on the Gift Aid claim you are making up. Take it off the claim first.',
  promiseStopped: 'This has already been stopped.',
  promiseRunning: 'This has not been stopped.',
  promiseGifts: 'Gifts are recorded against this, so its donor and currency stay as they are.',
  legacyGifts: 'Money is recorded against this legacy, so its currency stays as it is.',
  askGifts: 'Money is recorded against this, so its currency stays as it is.',
  declarationOnce: 'This gift already has a declaration.',
  declarationPerson: 'Only a person can make a Gift Aid declaration.',
  declarationEnded: 'This declaration has already been ended.',
  declarationEmptied:
    'The name and address on this declaration were removed when its time was up, so it does not change.',
  declarationClaimed:
    'Gift Aid was claimed on gifts after that day. End the declaration from a later day.',
  claimOneDraft: 'You already have a claim that has not been sent. Send it or delete it first.',
  claimNothing: 'Nothing up to that day is ready to claim.',
  claimEmpty: 'There is nothing on this claim. Delete it instead.',
  claimSent: 'This claim has been sent, so what is on it stays as it is.',
  claimDraft: 'This claim has not been sent yet.',
  claimSettled: 'HMRC has already paid this claim.',
  claimLater: 'A later claim has already been sent, so this one stays as it is.',
  claimOver:
    'What is being given back comes to more than this claim. Tell HMRC instead, or wait for more gifts to claim on.',
  claimLate: 'A gift on this claim is now too old to claim on. Take it off the claim first.',
  claimSmallLate:
    'It is more than two years since the end of a tax year on this claim, so its small donations are too late. Take them off the claim first.',
  claimSmallOver:
    'This claim now asks for more small donations than HMRC allows for a tax year, because less Gift Aid is claimed for it. Choose the tax years again to put it right.',
  smallOff: 'Small donations are switched off in the Fundraising settings.',
  claimEmptied:
    'The names and addresses on this claim were removed when their time was up, so its schedule cannot be made again.',
  claimLineGone: 'That gift is not on this claim.',
  erased:
    'This supporter was erased, so nothing more is written about them. Clear what you wrote and try again.',
  promiseErased: 'This supporter was erased, so nothing more is expected from them.',
  thanked:
    'One of these gifts has already been thanked for. Open the list again to see what is left.',
  noEmail: 'One of these people cannot be written to by email. Print their letter instead.',
  newPeople: 'Ask someone who can add records to CRM to add the new people first.',
  importTaken: 'One of these rows matches a gift that is already recorded. Check the file again.',
  addressHeld:
    'Somebody else has the email address of a person you asked to add. Take the address out of the file for one of them, or leave their rows out. Then check the file again.',
  sourceNameTaken: 'You already have a connection with this name.',
  sourceNoKeys:
    'This server has no key to keep credentials with, so it cannot connect to a payment service. Ask whoever runs the server to set TPS_CONNECT_SECRET.',
  sourceDemo:
    'Anyone can sign in to this demo, so it takes no key to a real account. Use a key from the service’s own test account.',
  sourceDemoPaypal:
    'Anyone can sign in to this demo, and a PayPal key does not say whether it is to a real account. So the demo takes none.',
  sourcePractice:
    'Practice payments never become gifts, so they are not recorded by themselves and nobody is sent a receipt.',
  practiceNotGifts:
    'These payments are from a practice account, where no money moved. Say that they are not gifts.',
  sourceEnded: 'This connection was ended, so it does not change. Set up another.',
  sourceOtherPlace:
    'A connection stays with real payments or with practice ones. Set up another connection instead.',
  sourceStopped: 'Put the connection right before asking it for payments.',
  sourceExample: 'This connection is an example, so there is no account behind it to read.',
  paymentGone: 'One of these payments is no longer here. Open the list again.',
  paymentDone:
    'Somebody has already dealt with one of these payments. Open the list again to see what is left.',
  paymentNotIn: 'Only money that came in can be recorded as a gift.',
  paymentNotBack: 'Only money that went back can take a gift out.',
  paymentCurrency:
    'One of these payments is in a currency your organisation does not use. Add the currency in your organisation’s settings first.',
  paymentFirst: 'Say what the payment itself was first. Then this can be dealt with.',
  paymentUnknown:
    'The payment this belongs to is not here. Change the gift by hand, then say this has been dealt with.',
  paymentInDraft:
    'This gift is on the Gift Aid claim you are making up. Take it off the claim first.',
  paymentGiftTaken: 'That gift already belongs to another payment.',
  paymentDiffers:
    'What went back does not fit the gift, because it is more than the gift or in another currency. Take the gift out by hand, then put this right.',
  paymentHasGift:
    'The payment this went back from is here, so what it does to the gift is worked out. Put the gift right instead.',
  paymentClaimed:
    'You have claimed Gift Aid on that gift, and the giving site claims it too. Take the gift out, then record this payment instead.',
  fileTaken: 'Every row of this file is here already.',
  fileCurrency:
    'Some rows of this file are here already in another currency. Check the currency you chose for the file.',
  giftSiteClaims:
    'The giving site has claimed Gift Aid on this gift, and HMRC pays it once. So it stays off your own claims.',
  giftHasPayment:
    'This gift came from a payment. If the donor or the details are wrong, change the gift. If it was never a gift, say so on the payment.',
  giftPaidIn: 'This gift was paid in with others. Undo the paying-in first.',
  paymentMatched:
    'One of these payments is in a payout that has been matched, so what was said about it stays as it is. If the money went back since, take the gift out instead.',
  paymentPutRight:
    'This money went back from a gift that is still recorded. Put the gift right instead of leaving this out.',
  giftAmountFixed:
    'This gift is matched to money that reached the bank, so its amount and currency stay as they are.',
  paidInTaken: 'One of these gifts has already been paid in, or came from a payment service.',
  paidInCurrency: 'Gifts paid in together are all in the same currency.',
  paidInBack:
    'One of these gifts was taken out after it was paid in, so the paying-in stays as it is.',
  paidInClaimed:
    'Gift Aid was claimed on small donations in this paying-in, so it stays as it is. If the claim has not been sent, take them off it first.',
  paidInSent:
    'This paying-in has gone to your accounts package. If it went in an accounts file, take that file back first. If it went to a linked package, void it there. Fairfold looks once a day, and lets you undo it here once it has seen that.',
  paidInMistake:
    'A payout is the service’s own record, so it stays. Only a paying-in made up here can be undone.',
} as const;
