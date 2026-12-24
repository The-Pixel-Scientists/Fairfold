// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A letter to each donor chosen, written from one of the organisation's own
// and read by a person before any of them goes.

import {
  Button,
  ChoiceField,
  ErrorSummary,
  Notice,
  Panel,
  TextField,
  useSubmit,
} from '@pixel-scientists/ui';
import { useRef, useState } from 'react';

import type { LetterTemplate, ToThank } from '../../contracts/index.ts';
import { thankDonors } from '../loaders.ts';
import { count } from '../words.ts';
import { giftsThanked, givenIn, writeLetter } from './letter.ts';
import type { Draft } from './letter.ts';

/** A letter that has been recorded, to print. */
export interface Written extends Draft {
  readonly donorId: string;
  readonly to: string;
}

interface Letter extends Draft {
  readonly donor: ToThank;
  readonly personId: string | null;
}

const write = (
  donors: readonly ToThank[],
  template: LetterTemplate,
  organisation: string,
): Letter[] =>
  donors.map((donor) => ({
    donor,
    personId: donor.people[0]?.id ?? null,
    ...writeLetter(template, donor, organisation),
  }));

const field = (index: number, name: 'personId' | 'subject' | 'body') =>
  `letters.${String(index)}.${name}`;

export function Write({
  way,
  chosen,
  templates,
  organisation,
  onCancel,
  onDone,
}: {
  way: 'email' | 'print';
  chosen: readonly ToThank[];
  templates: readonly LetterTemplate[];
  organisation: string;
  onCancel: () => void;
  onDone: (written: readonly Written[]) => void;
}) {
  const donors = way === 'email' ? chosen.filter(({ people }) => people.length > 0) : chosen;
  const left = chosen.length - donors.length;
  const [first] = templates;
  const [templateKey, setTemplateKey] = useState(first?.key ?? '');
  const [letters, setLetters] = useState<readonly Letter[]>(() =>
    first === undefined ? [] : write(donors, first, organisation),
  );
  const key = useRef(crypto.randomUUID());
  const change = (index: number, to: Partial<Letter>) => {
    key.current = crypto.randomUUID();
    setLetters((now) => now.map((letter, at) => (at === index ? { ...letter, ...to } : letter)));
  };
  const form = useSubmit(
    letters.flatMap((_, index) => [
      field(index, 'personId'),
      field(index, 'subject'),
      field(index, 'body'),
    ]),
    async () => {
      await thankDonors(
        {
          way,
          templateKey,
          letters: letters.map(({ donor, personId, subject, body }) => ({
            donorId: donor.donor.id,
            giftIds: giftsThanked(donor).map(({ id }) => id),
            personId: way === 'email' ? personId : null,
            subject,
            body,
          })),
        },
        key.current,
      );
      onDone(
        letters.map(({ donor, subject, body }) => ({
          donorId: donor.donor.id,
          to: donor.donor.name,
          subject,
          body,
        })),
      );
    },
  );
  const noun = way === 'email' ? 'email' : 'letter';
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {left > 0 && (
        <Notice tone="info" title={`${count(left, 'person', 'people')} cannot be emailed`}>
          They have no address we can write to, so they stay on the list. Print a letter for them
          instead.
        </Notice>
      )}
      {letters.length > 0 && (
        <>
          <Panel title="Which letter">
            <ChoiceField
              form={form}
              id="template"
              label="Start from"
              hint="Choosing another writes them all again, so choose before you change any."
              value={templateKey}
              onChange={(value) => {
                const template = templates.find((each) => each.key === value);
                if (template === undefined) return;
                key.current = crypto.randomUUID();
                setTemplateKey(value);
                setLetters(write(donors, template, organisation));
              }}
              options={templates.map((each) => ({ value: each.key, label: each.name }))}
            />
          </Panel>
          {letters.map(({ donor, personId, subject, body }, index) => (
            <Panel key={donor.donor.id} title={donor.donor.name}>
              <div className="flex flex-col gap-4">
                <p className="text-body text-muted">
                  {givenIn(giftsThanked(donor))} in {count(giftsThanked(donor).length, 'gift')}
                  {donor.first && ', their first'}
                </p>
                {way === 'email' && donor.people.length > 1 && (
                  <ChoiceField
                    form={form}
                    id={field(index, 'personId')}
                    label="Send it to"
                    value={personId ?? ''}
                    onChange={(value) => {
                      change(index, { personId: value });
                    }}
                    options={donor.people.map((person) => ({
                      value: person.id,
                      label: person.name,
                    }))}
                  />
                )}
                <TextField
                  form={form}
                  id={field(index, 'subject')}
                  label="Subject"
                  value={subject}
                  onChange={(value) => {
                    change(index, { subject: value });
                  }}
                />
                <TextField
                  form={form}
                  id={field(index, 'body')}
                  label="Letter"
                  rows={12}
                  value={body}
                  onChange={(value) => {
                    change(index, { body: value });
                  }}
                />
              </div>
            </Panel>
          ))}
        </>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {letters.length > 0 && (
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            {way === 'email'
              ? `Send ${count(letters.length, noun)}`
              : `Record and print ${count(letters.length, noun)}`}
          </Button>
        )}
        <Button onClick={onCancel}>Back to the list</Button>
      </div>
    </form>
  );
}
