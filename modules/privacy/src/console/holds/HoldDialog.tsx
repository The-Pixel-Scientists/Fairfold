// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { FormField, Input, Select, Textarea } from '@pixel-scientists/ui';
import type { FoundPerson } from '@pixel-scientists/ui/tool';

import { placeLegalHold, updateLegalHold } from '../../contracts/index.ts';
import type { LegalHold } from '../../contracts/index.ts';
import { ActionDialog, Options, refuse, text } from '../parts.tsx';
import { PersonField } from '../PersonField.tsx';
import { holdReasonWords } from '../words.ts';

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: (hold: LegalHold) => void;
  /** The hold to change. Without one, a new hold is placed. */
  hold?: LegalHold;
  /** The person a new hold is for, when the screen already knows. */
  person?: FoundPerson | undefined;
}

/** Places a legal hold, or changes an open one. The server takes today's date in the funder's time zone. */
export function HoldDialog({ open, onClose, onSaved, hold, person }: Props) {
  return (
    <ActionDialog
      open={open}
      onClose={onClose}
      title={hold === undefined ? 'Place a legal hold' : 'Change this hold'}
      description={
        hold === undefined
          ? 'Nobody can erase this person while the hold is open, and nothing about them is deleted for its age from their requests or form responses. It stays until somebody lifts it.'
          : 'Passing the review date changes nothing by itself. Set a new date if the hold is still needed.'
      }
      submit={hold === undefined ? 'Place hold' : 'Save hold'}
      fields={['personId', 'reason', 'details', 'reviewOn']}
      record={hold}
      action={async (data, idempotencyKey, opened) => {
        const reviewOn = text(data, 'reviewOn');
        if (reviewOn === '') throw refuse('reviewOn', 'Enter the date to look at this hold again.');
        const body = {
          reason: text(data, 'reason') as LegalHold['reason'],
          details: text(data, 'details'),
          reviewOn,
        };
        if (hold !== undefined) {
          onSaved(
            await opened((options) =>
              call(updateLegalHold, { params: { holdId: hold.id }, body }, options),
            ),
          );
        } else {
          const personId = text(data, 'personId');
          if (personId === '') throw refuse('personId', 'Choose the person to hold.');
          onSaved(
            await call(placeLegalHold, {
              body: { ...body, personId },
              ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
            }),
          );
        }
        onClose();
      }}
    >
      {(errorFor) => (
        <>
          {hold === undefined && <PersonField error={errorFor('personId')} initial={person} />}
          <FormField label="Reason" id="reason" error={errorFor('reason')}>
            <Select name="reason" defaultValue={hold?.reason ?? 'legal_claim'}>
              <Options words={holdReasonWords} />
            </Select>
          </FormField>
          <FormField
            label="What it is about (optional)"
            id="details"
            hint="A line or two for the next person to read, such as a case reference."
            error={errorFor('details')}
          >
            <Textarea name="details" defaultValue={hold?.details ?? ''} />
          </FormField>
          <FormField
            label="Look at it again on"
            id="reviewOn"
            hint="After today. The overview reminds you when the day comes."
            error={errorFor('reviewOn')}
          >
            <Input name="reviewOn" type="date" defaultValue={hold?.reviewOn ?? ''} />
          </FormField>
        </>
      )}
    </ActionDialog>
  );
}
