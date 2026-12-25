// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { FormField, Input, Textarea, wholeOf } from '@pixel-scientists/ui';

import {
  createBreach,
  dataCategories,
  privacyMessages,
  updateBreach,
} from '../../contracts/index.ts';
import type { Breach } from '../../contracts/index.ts';
import { useNow, useRegulator, useZone } from '../hooks.ts';
import { ActionDialog, ChoiceGroup, refuse, text, texts } from '../parts.tsx';
import { categoryLabel, instantFrom, localInput } from '../words.ts';

const FIELDS = [
  'becameAwareAt',
  'discoveredAt',
  'description',
  'dataCategories',
  'approximateSubjects',
  'approximateRecords',
  'likelyConsequences',
  'measuresTaken',
];

const FOUND = 'Enter when the breach was found.';

const options = dataCategories.map((category) => ({
  value: category,
  label: categoryLabel(category),
}));

/** A count that may be left blank when it is not known. */
const count = (data: FormData, name: string) =>
  wholeOf(name, text(data, name), privacyMessages.count);

interface Props {
  open: boolean;
  onClose: () => void;
  /** The breach to change; left out for a new one. */
  breach?: Breach;
  onSaved: (breach: Breach) => void;
}

/**
 * Records a breach, which starts its 72-hour clock from when the organisation
 * became aware, or changes one as more is known. The clock's start stays as it
 * was recorded.
 */
export function BreachDialog({ open, onClose, breach, onSaved }: Props) {
  const regulator = useRegulator();
  const zone = useZone();
  const now = localInput(useNow(), zone);
  const found = breach === undefined ? now : localInput(breach.discoveredAt, zone);
  return (
    <ActionDialog
      open={open}
      onClose={onClose}
      wide
      title={breach === undefined ? 'Record breach' : 'Change details'}
      description={
        breach === undefined
          ? `Nothing is sent to the ${regulator}. Your colleagues who manage breaches get an email to say one has been recorded, and not what happened.`
          : 'For what you have learned since. When you became aware cannot be changed, because it starts the 72-hour clock.'
      }
      submit={breach === undefined ? 'Record breach' : 'Save details'}
      fields={FIELDS}
      record={breach}
      action={async (data, idempotencyKey, opened) => {
        const written = text(data, 'discoveredAt');
        // The field holds minutes, so a time left alone goes back as it came.
        const discoveredAt =
          breach !== undefined && written === found
            ? breach.discoveredAt
            : instantFrom(written, zone);
        const details = {
          description: text(data, 'description'),
          dataCategories: texts(data, 'dataCategories'),
          approximateSubjects: count(data, 'approximateSubjects'),
          approximateRecords: count(data, 'approximateRecords'),
          likelyConsequences: text(data, 'likelyConsequences'),
          measuresTaken: text(data, 'measuresTaken'),
        };
        if (breach === undefined) {
          const becameAwareAt = instantFrom(text(data, 'becameAwareAt'), zone);
          if (becameAwareAt === null) {
            throw refuse('becameAwareAt', 'Enter when you became aware of the breach.');
          }
          if (discoveredAt === null) throw refuse('discoveredAt', FOUND);
          onSaved(
            await call(createBreach, {
              body: { becameAwareAt, discoveredAt, ...details },
              ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
            }),
          );
        } else {
          if (discoveredAt === null) throw refuse('discoveredAt', FOUND);
          onSaved(
            await opened((options) =>
              call(
                updateBreach,
                { params: { breachId: breach.id }, body: { discoveredAt, ...details } },
                options,
              ),
            ),
          );
        }
        onClose();
      }}
    >
      {(errorFor) => (
        <>
          {breach === undefined && (
            <FormField
              label="When you became aware"
              id="becameAwareAt"
              hint="This starts the 72-hour clock."
              error={errorFor('becameAwareAt')}
            >
              <Input name="becameAwareAt" type="datetime-local" defaultValue={now} max={now} />
            </FormField>
          )}
          <FormField
            label="When the breach was found"
            id="discoveredAt"
            error={errorFor('discoveredAt')}
          >
            <Input name="discoveredAt" type="datetime-local" defaultValue={found} max={now} />
          </FormField>
          <FormField label="What happened" id="description" error={errorFor('description')}>
            <Textarea name="description" defaultValue={breach?.description} />
          </FormField>
          <ChoiceGroup
            legend="Kinds of data involved"
            name="dataCategories"
            hint="Special category data needs extra care. The choices that are special category say so."
            options={options}
            initial={breach?.dataCategories ?? []}
            error={errorFor('dataCategories')}
          />
          <FormField
            label="People affected, roughly"
            id="approximateSubjects"
            optional
            hint="Leave it blank if you do not know."
            error={errorFor('approximateSubjects')}
          >
            <Input
              name="approximateSubjects"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={breach?.approximateSubjects ?? undefined}
            />
          </FormField>
          <FormField
            label="Records affected, roughly"
            id="approximateRecords"
            optional
            error={errorFor('approximateRecords')}
          >
            <Input
              name="approximateRecords"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={breach?.approximateRecords ?? undefined}
            />
          </FormField>
          <FormField
            label="Likely consequences"
            id="likelyConsequences"
            optional
            error={errorFor('likelyConsequences')}
          >
            <Textarea name="likelyConsequences" defaultValue={breach?.likelyConsequences} />
          </FormField>
          <FormField
            label="What you have done about it"
            id="measuresTaken"
            optional
            error={errorFor('measuresTaken')}
          >
            <Textarea name="measuresTaken" defaultValue={breach?.measuresTaken} />
          </FormField>
        </>
      )}
    </ActionDialog>
  );
}
