// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The messages of an award's agreement, conditions, variations and closeout,
// in the words of docs/CONTENT-STYLE.md: what is wrong and how to fix it.
// None repeats a submitted value.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const awardMessages = {
  terms: 'Write the terms of the agreement.',
  termsTooLong: 'Keep the terms to 20,000 characters or fewer.',
  hiddenCharacters: 'Remove hidden characters.',
  lineBreaks: 'Remove line breaks and hidden characters.',
  conditionTitle: 'Say what has to happen, such as a signed bank mandate.',
  conditionTooLong: 'Keep a condition to 200 characters or fewer.',
  tooManyConditions: 'An award can have up to 40 conditions. Remove one first.',
  reason: 'Say why the award needs to change.',
  reasonTooLong: 'Keep the reason to 2,000 characters or fewer.',
  noteTooLong: 'Keep the note to 2,000 characters or fewer.',
  accept: 'Confirm that your organisation accepts the agreement.',
  signaturesNeeded: 'Enter how many people must sign, from 1 to 10.',
  signaturesIndividual:
    'This grant is to one person, so only they can sign the agreement. Ask for one signature.',
  signerRole: 'Enter your role at the organisation, such as chair of trustees.',
  signerName:
    'Add your name to your details before you sign, so that the agreement shows who signed it.',
  signerRoleTooLong: 'Keep your role to 100 characters or fewer.',
  alreadySigned: 'You have signed this agreement already. Somebody else needs to sign it too.',
  agreementChanged:
    'The agreement has changed since you opened this page. Reload the page and read it again before you sign.',
  notAwarded:
    'This application has no award. Record an award in its decision and release it first.',
  notReleased:
    'The decision has not been released to the applicant yet. Release it before you offer the agreement.',
  paymentNotReleased:
    'The applicant has not been told of this decision yet. Release it before you send a payment.',
  offerGone:
    'The funder has withdrawn the offer of this grant, so its agreement can no longer be accepted.',
  offerWithdrawn:
    'The offer of this grant has been withdrawn, so nothing more can be sent to be paid. Change its status first if the offer stands.',
  agreementOffered:
    'The agreement has been offered, so its terms cannot change. Take the offer back first.',
  agreementAccepted: 'The grantee has accepted the agreement, so it can no longer change.',
  noAgreement: 'This award has no agreement yet. Write one first.',
  notOffered: 'The agreement is not waiting for the grantee to accept it.',
  notAccepted:
    'The grantee has not accepted the agreement yet. Payments are held until they accept it, with every signature it needs.',
  noAgreementWritten:
    'No agreement is written for this grant, and you usually ask more than one person to sign one. Write the agreement first, or say that the payment goes without one.',
  conditionsOpen:
    'A condition on this payment is not met yet. Mark it met, or waive it, before you send the payment.',
  conditionGone:
    'One of these conditions is no longer on the award. Reload the page, then make your changes again.',
  paymentGone: 'That payment is no longer on the schedule. Choose another, or the whole award.',
  reportGone: 'That progress report is no longer owed. Choose another, or none.',
  paymentHasConditions:
    'A payment with a condition on it cannot be removed. Move the condition to another payment, or remove it, first.',
  conditionDecided: 'This condition has been met or waived already.',
  conditionNotDecided: 'This condition is still open.',
  agreedUseVariation:
    'The grantee has accepted the agreement, so its payments change through a variation. Ask for one below.',
  variationWaiting:
    'A variation of this award is waiting already. Settle it before you ask for another.',
  raisePastAuthority:
    'This raises the award past what you may approve. Ask an administrator who can approve variations, or someone whose authority covers it.',
  variationNotWaiting: 'This variation is not waiting any more.',
  variationNotApproved:
    'This variation has not been approved yet. It is applied once it has its approvals.',
  variationStale:
    'The payments have changed since this variation was asked for, so it cannot be applied. Withdraw it and ask again.',
  variationSame: 'This variation changes nothing. Change the award or its payments.',
  variationNotYours: 'Only whoever asked for this variation can withdraw it.',
  overAward: 'These payments add up to more than the award. Lower them, or raise the award.',
  spendLineGone: 'A line of your budget has changed. Reload the page and try again.',
  spendAmount: 'Enter the amount spent, such as 1250 or 1250.50.',
  spendDate:
    'Enter the date your spending is up to, such as 30 11 2026. It cannot be in the future.',
  spendBeforeStart: 'Enter a date on or after the day the grant starts.',
  closed: 'This award is closed, so it can no longer change.',
  financeReference:
    'Enter a reference of up to 60 letters, numbers, spaces and . / _ : # -, starting with a letter or number.',
  reportsOpen:
    'Every progress report must be accepted before the award is closed. Accept or remove the rest first.',
  paymentsOnTheirWay:
    'A payment is still with Payments. Wait for it to be paid, or take it back, before you close the award.',
  underspendTooLarge: 'The underspend cannot be more than was paid.',
  underspend: 'Enter the underspend, such as 1250 or 1250.50, or 0.',
  moveKeepsAward:
    'Moving money keeps the award as it is. Change the payments only, or ask for a change of award instead.',
  writebackLowers:
    'A writeback lowers the award. Enter an award below what it is now, or ask for a change of award instead.',
  repaymentAmount: 'Enter the amount repaid, such as 1250 or 1250.50.',
  repaymentTooLarge:
    'More cannot come back than was paid. Check the amount, or void a repayment recorded in error.',
  receivedOn: 'Enter the date the money arrived, such as 30 11 2026. It cannot be in the future.',
  repaymentAgain:
    'A repayment with this amount, day and reference is recorded already. If this is more money, confirm that it is another repayment.',
  repaymentReference:
    'Enter a reference of up to 60 letters, numbers, spaces and . / _ : # -, starting with a letter or number, or leave it empty.',
  nothingPaid: 'Nothing has been paid on this award yet, so nothing can be repaid.',
  repaymentVoided: 'This repayment has been voided already.',
  repaymentWriteOff:
    'Somebody has asked in Payments to write off money owed on this grant, and this repayment would take in that money too. Approve, reject or withdraw the write-off there first.',
  repaymentInPayments:
    'This came in for money recorded as owed in Payments. Take it back out there, and it goes from here too.',
} as const;

export type AwardMessage = (typeof awardMessages)[keyof typeof awardMessages];

/** Options that attach a catalogue message to a check. */
export function says(message: AwardMessage) {
  return inOurWords(message);
}
