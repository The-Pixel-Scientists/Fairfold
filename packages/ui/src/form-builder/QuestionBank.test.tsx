// SPDX-License-Identifier: AGPL-3.0-or-later

import { parseDefinition, definitionProblems } from '@pixel-scientists/domain/forms';
import type { FormDefinition } from '@pixel-scientists/domain/forms';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FormEditor } from './FormEditor.tsx';
import type { Selection } from './problems.ts';

const BANKED = '0b6f3c1e-58a2-4d1b-9c47-2e8d5f1a7b30';

const venue = {
  id: 'f_venue',
  type: 'single_choice',
  label: 'Where do you meet?',
  required: true,
  identity: false,
  audiences: ['applicant', 'staff', 'reviewer'],
  conditions: [],
  options: [
    { value: 'hall', label: 'A village hall' },
    { value: 'outdoors', label: 'Outdoors' },
  ],
};

const bankQuestion = {
  id: BANKED,
  question: venue,
  topic: 'About your group',
  version: 1,
  retired: false,
  updatedAt: '2026-12-14T10:00:00.000Z',
  uses: { applicationForms: 2, reportForms: 0, surveys: 1 },
};

function start(): FormDefinition {
  const parsed = parseDefinition({
    sections: [
      { id: 's_one', title: 'One', fields: [{ id: 'f_name', type: 'short_text', label: 'Name' }] },
    ],
  });
  if (!parsed.success) throw new Error('The test form is not valid.');
  return parsed.data;
}

function Harness({ onChange }: { onChange: (definition: FormDefinition) => void }) {
  const [definition, setDefinition] = useState(start);
  const [selection, setSelection] = useState<Selection>({ sectionId: 's_one', fieldId: 'f_name' });
  return (
    <FormEditor
      definition={definition}
      onChange={(next) => {
        setDefinition(next);
        onChange(next);
      }}
      selection={selection}
      onSelect={setSelection}
      problems={definitionProblems(definition)}
      showAll={false}
      onImport={vi.fn()}
      questionBank
    />
  );
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the question bank in the form builder', () => {
  it('adds a banked question as a linked copy with its own id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        json({
          questions: [bankQuestion],
          topics: ['About your group'],
          figures: { saved: 1, inUse: 1, retired: 0, forms: 3 },
        }),
      ),
    );
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Add from question bank' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add from the question bank' });
    await user.click(await within(dialog).findByRole('button', { name: 'Add Where do you meet?' }));

    const last = onChange.mock.lastCall?.[0] as FormDefinition;
    const added = last.sections[0]?.fields[1];
    expect(added).toMatchObject({ label: 'Where do you meet?', bankQuestion: BANKED });
    expect(added?.id).not.toBe('f_venue');
    expect(screen.getByText(/From the question bank/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add from question bank' }));
    const again = await screen.findByRole('dialog', { name: 'Add from the question bank' });
    expect(await within(again).findByText('Already in this form')).toBeTruthy();
  });

  it('finds a question whichever apostrophe it was saved with, and with or without accents (#725)', async () => {
    const curly = {
      ...bankQuestion,
      id: '00000000-0000-4000-8000-0000000000b2',
      question: { ...venue, id: 'f_cafe', label: 'Does the women’s café open daily?' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        json({
          questions: [bankQuestion, curly],
          topics: ['About your group'],
          figures: { saved: 2, inUse: 2, retired: 0, forms: 3 },
        }),
      ),
    );
    const user = userEvent.setup();
    render(<Harness onChange={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Add from question bank' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add from the question bank' });
    await within(dialog).findByRole('button', { name: 'Add Where do you meet?' });

    await user.type(within(dialog).getByRole('searchbox'), "women's cafe");
    expect(
      within(dialog).getByRole('button', { name: 'Add Does the women’s café open daily?' }),
    ).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Add Where do you meet?' })).toBeNull();
  });

  it('saves the selected question to the bank and links it', async () => {
    const fetch = vi.fn((_url: string, init: { body: string }) =>
      json(
        {
          ...bankQuestion,
          question: (JSON.parse(init.body) as { question: unknown }).question,
          uses: { applicationForms: 0, reportForms: 0, surveys: 0 },
        },
        201,
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);

    await user.type(screen.getByRole('textbox', { name: /^Topic/ }), 'About you');
    await user.click(screen.getByRole('button', { name: 'Save to question bank' }));

    expect(await screen.findByText(/Saved to the question bank/)).toBeTruthy();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/console/question-bank');
    expect(JSON.parse(init?.body ?? '{}')).toMatchObject({
      question: { id: 'f_name', label: 'Name' },
      topic: 'About you',
    });
    const last = onChange.mock.lastCall?.[0] as FormDefinition;
    expect(last.sections[0]?.fields[0]).toMatchObject({ bankQuestion: BANKED });
  });
});
