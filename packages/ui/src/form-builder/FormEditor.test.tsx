// SPDX-License-Identifier: AGPL-3.0-or-later

import { definitionProblems, parseDefinition } from '@pixel-scientists/domain/forms';
import type { FormDefinition } from '@pixel-scientists/domain/forms';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AskableIndicator } from '@pixel-scientists/domain/forms';

import { DateEntryProvider } from '../forms/DateInput.tsx';
import { SessionProvider } from '../session/index.ts';
import type { FormPurpose } from './FieldEditor.tsx';
import { FormEditor } from './FormEditor.tsx';
import { loweredProblems, placeOf } from './problems.ts';
import type { Problem, Selection } from './problems.ts';

function definitionOf(...fields: Record<string, unknown>[]): FormDefinition {
  const parsed = parseDefinition({
    sections: [{ id: 's_one', title: 'One', fields }],
  });
  if (!parsed.success) throw new Error('The test form is not valid.');
  return parsed.data;
}

const text = { id: 'f_text', type: 'short_text', label: 'Name of the project' };
const file = { id: 'f_file', type: 'file', label: 'Accounts', maxFiles: 1 };

/** The editor with only props, as a screen of any module gives them; it keeps the draft in state. */
function Harness({
  start,
  selected,
  onChange,
  purpose,
  indicators,
}: {
  start: FormDefinition;
  selected: string;
  onChange?: (definition: FormDefinition) => void;
  purpose?: FormPurpose;
  indicators?: readonly AskableIndicator[];
}) {
  const [definition, setDefinition] = useState(start);
  const [selection, setSelection] = useState<Selection>({ sectionId: 's_one', fieldId: selected });
  const problems: Problem[] = definitionProblems(definition);
  return (
    <FormEditor
      definition={definition}
      onChange={(next) => {
        setDefinition(next);
        onChange?.(next);
      }}
      selection={selection}
      onSelect={setSelection}
      problems={problems}
      showAll={false}
      {...(indicators === undefined ? {} : { indicators })}
      onImport={vi.fn()}
      {...(purpose === undefined ? {} : { purpose })}
    />
  );
}

describe('the classification control', () => {
  it('shows the level the engine reads for a question stored without one, and writes nothing', () => {
    const onChange = vi.fn();
    render(<Harness start={definitionOf(text)} selected="f_text" onChange={onChange} />);

    const select = screen.getByLabelText('How sensitive is this answer?');
    expect((select as HTMLSelectElement).value).toBe('personal');
    expect(screen.getByText('Personal: about a named person.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('offers the four levels in the engine order, in plain words', () => {
    render(<Harness start={definitionOf(text)} selected="f_text" />);

    const options = within(screen.getByLabelText('How sensitive is this answer?')).getAllByRole(
      'option',
    );
    expect(options.map((option) => option.textContent)).toEqual([
      'Public',
      'Internal',
      'Personal',
      'Special category',
    ]);
  });

  it('writes the level when the manager chooses it, and explains special category without changing who sees it', async () => {
    const onChange = vi.fn();
    render(<Harness start={definitionOf(text)} selected="f_text" onChange={onChange} />);

    await userEvent.selectOptions(
      screen.getByLabelText('How sensitive is this answer?'),
      'special_category',
    );

    const written = onChange.mock.calls.at(-1)?.[0] as FormDefinition;
    expect(written.sections[0]?.fields[0]).toMatchObject({
      classification: 'special_category',
      audiences: ['applicant', 'staff', 'reviewer'],
    });
    expect(screen.getByText(/see these only in totals/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Who sees the answer').value).toBe('everyone');
  });

  it('shows the engine problem beside the question as soon as the choice causes it', async () => {
    render(<Harness start={definitionOf(text)} selected="f_text" />);

    await userEvent.selectOptions(
      screen.getByLabelText('How sensitive is this answer?'),
      'special_category',
    );

    expect(
      screen.getByText('Show answers to special category questions only in totals.'),
    ).toBeTruthy();
  });

  it('is not on a text block', () => {
    render(
      <Harness
        start={definitionOf({ id: 'f_note', type: 'content', body: 'Read this first.' })}
        selected="f_note"
      />,
    );

    expect(screen.queryByLabelText('How sensitive is this answer?')).toBeNull();
  });

  it('keeps the level when the type changes', async () => {
    const onChange = vi.fn();
    render(
      <Harness
        start={definitionOf({ ...text, classification: 'internal' })}
        selected="f_text"
        onChange={onChange}
      />,
    );

    await userEvent.selectOptions(screen.getByLabelText('Type'), 'email');

    expect(
      (onChange.mock.calls.at(-1)?.[0] as FormDefinition).sections[0]?.fields[0],
    ).toMatchObject({
      type: 'email',
      classification: 'internal',
    });
  });
});

describe('a progress report form', () => {
  const choice = {
    id: 'f_track',
    type: 'single_choice',
    label: 'Is the work on track?',
    options: [
      { value: 'yes', label: 'Yes' },
      { value: 'no', label: 'No' },
    ],
  };

  it('offers no eligibility rule and no blind review, and speaks of the grantee', () => {
    render(<Harness start={definitionOf(choice)} selected="f_track" purpose="report" />);

    expect(screen.queryByText('Eligibility')).toBeNull();
    expect(screen.queryByText('Blind review')).toBeNull();
    expect(screen.getByLabelText('Grantees must answer this question')).toBeTruthy();
    expect(screen.getByText(/The grantee always sees their own answer/)).toBeTruthy();
  });

  it('on a stand-alone form, offers neither and speaks of the people answering', () => {
    render(<Harness start={definitionOf(choice)} selected="f_track" purpose="form" />);

    expect(screen.queryByText('Eligibility')).toBeNull();
    expect(screen.queryByText('Blind review')).toBeNull();
    expect(screen.getByLabelText('People must answer this question')).toBeTruthy();
    expect(screen.getByText('People always see this question.')).toBeTruthy();
    expect(screen.queryByText(/applicant/i)).toBeNull();
  });

  it('is an application form by default, with both', () => {
    render(<Harness start={definitionOf(choice)} selected="f_track" />);

    expect(screen.getByText('Eligibility')).toBeTruthy();
    expect(screen.getByText('Blind review')).toBeTruthy();
  });
});

describe('the file question editor', () => {
  it('lists the file types by plain name and limits the size and number of files', () => {
    render(<Harness start={definitionOf(file)} selected="f_file" />);

    const types = screen.getByRole('group', { name: 'File types' });
    expect(within(types).getByLabelText<HTMLInputElement>('PDF').checked).toBe(true);
    expect(within(types).getByLabelText<HTMLInputElement>('Word document').checked).toBe(true);
    expect(screen.getByLabelText('Largest file')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Most files').value).toBe('1');
  });

  it('does not offer to show a file only in totals', () => {
    render(<Harness start={definitionOf(file)} selected="f_file" />);

    const options = within(screen.getByLabelText('Who sees the answer')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).not.toContain('Only in totals');
  });

  it('is not offered an eligibility rule', () => {
    render(<Harness start={definitionOf(file, text)} selected="f_file" />);

    expect(screen.queryByText('Eligibility')).toBeNull();
  });

  it('writes the types that stay ticked', async () => {
    const onChange = vi.fn();
    render(<Harness start={definitionOf(file)} selected="f_file" onChange={onChange} />);

    await userEvent.click(
      within(screen.getByRole('group', { name: 'File types' })).getByLabelText('PDF'),
    );

    const written = onChange.mock.calls.at(-1)?.[0] as FormDefinition;
    expect(written.sections[0]?.fields[0]).toMatchObject({ type: 'file' });
    expect(JSON.stringify(written)).not.toContain('application/pdf');
  });
});

describe('earlier versions', () => {
  it('flags a question classified lower than an earlier version did, beside the field', () => {
    const earlier = definitionOf({ ...text, classification: 'personal' });
    const draft = definitionOf({ ...text, classification: 'internal' });

    const problems = loweredProblems([earlier], draft);

    expect(problems).toHaveLength(1);
    expect(placeOf(problems[0]?.path ?? [])).toEqual({
      section: 0,
      field: 0,
      key: 'classification',
    });
    expect(loweredProblems([earlier], earlier)).toEqual([]);
  });

  it('treats a question stored without a level as the level the engine reads', () => {
    const earlier = definitionOf(text);
    const draft = definitionOf({ ...text, classification: 'internal' });

    expect(loweredProblems([earlier], draft)).toHaveLength(1);
  });
});

describe('indicators', () => {
  const visits: AskableIndicator = {
    frameworkId: '11111111-1111-4111-8111-111111111111',
    framework: 'Stronger places',
    indicatorId: '22222222-2222-4222-8222-222222222222',
    name: 'Home visits made',
    unit: 'count',
    unitLabel: 'home visits',
    currency: null,
  };

  it('adds a question made from an indicator, once, and can unlink it', async () => {
    const user = userEvent.setup();
    const changed = vi.fn<(definition: FormDefinition) => void>();
    render(
      <Harness
        start={definitionOf(text)}
        selected="f_text"
        onChange={changed}
        purpose="report"
        indicators={[visits]}
      />,
    );
    const button = screen.getByRole('button', { name: 'Add an indicator' });
    await user.click(button);
    await user.selectOptions(
      screen.getByLabelText('Which indicator should this form ask for?'),
      'Home visits made',
    );
    await user.click(screen.getByRole('button', { name: 'Add this indicator' }));
    const added = () => changed.mock.lastCall?.[0].sections[0]?.fields[1];
    expect(added()).toMatchObject({
      type: 'number',
      label: 'Home visits made',
      hint: 'Enter the number of home visits, as a whole number.',
      measures: { frameworkId: visits.frameworkId, indicatorId: visits.indicatorId },
    });
    expect(screen.getByText(/This question asks for the indicator/).textContent).toContain(
      'Home visits made in Stronger places',
    );

    await user.click(screen.getByRole('button', { name: 'Add an indicator' }));
    const option = screen.getByRole('option', { name: 'Home visits made, already asked' });
    expect((option as HTMLOptionElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Stop sending answers to Impact' }));
    expect(added()).not.toHaveProperty('measures');
    expect(screen.queryByText(/This question asks for the indicator/)).toBeNull();
  });

  it("says a form's answers are added up on its responses page", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        start={definitionOf({ id: 'f_name', type: 'short_text', label: 'Name' })}
        selected="f_name"
        purpose="form"
        indicators={[visits]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Add an indicator' }));
    expect(screen.getByText(/responses page adds the answers up/)).toBeTruthy();
    await user.selectOptions(
      screen.getByLabelText('Which indicator should this form ask for?'),
      visits.name,
    );
    await user.click(screen.getByRole('button', { name: 'Add this indicator' }));
    expect(screen.getByText(/for someone to record in Impact/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop counting answers for Impact' })).toBeTruthy();
  });

  it('says when the indicator is gone, and offers none on a form without them', () => {
    const { measures } = {
      measures: { frameworkId: visits.frameworkId, indicatorId: visits.indicatorId },
    };
    render(
      <Harness
        start={definitionOf({ id: 'f_visits', type: 'number', label: 'Visits', measures })}
        selected="f_visits"
        indicators={[]}
      />,
    );
    expect(screen.getByText(/its answers stay in the report alone/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add an indicator' })).toBeNull();
  });
});

describe('an amount of money', () => {
  const changed = vi.fn<(definition: FormDefinition) => void>();
  const asked = () => changed.mock.lastCall?.[0].sections[0]?.fields[0];
  const show = (field: Record<string, unknown>, currency?: 'EUR') => {
    const editor = <Harness start={definitionOf(field)} selected="f_cost" onChange={changed} />;
    render(
      currency === undefined ? (
        editor
      ) : (
        <SessionProvider
          quiet
          signOut={() => Promise.resolve()}
          load={() =>
            Promise.resolve({
              mfa: 'complete',
              expiresAt: '2099-01-01T00:00:00.000Z',
              user: { email: 'ada@example.org' },
              permissions: [],
              activeMembership: null,
              memberships: [],
              baseCurrency: currency,
            })
          }
        >
          {editor}
        </SessionProvider>
      ),
    );
  };

  it("starts in the organisation's own currency, and takes another", async () => {
    show({ id: 'f_cost', type: 'number', label: 'Cost' }, 'EUR');
    await userEvent.selectOptions(await screen.findByLabelText('Type'), 'Amount of money');
    expect(asked()).toMatchObject({ type: 'currency', currency: 'EUR' });
    await userEvent.selectOptions(screen.getByLabelText('Currency people answer in'), 'USD');
    expect(asked()).toMatchObject({ currency: 'USD', minMinor: 0 });
  });

  it('is chosen for a column of a table too', async () => {
    show({
      id: 'f_cost',
      type: 'table',
      label: 'Costs',
      rowNoun: 'cost',
      columns: [{ id: 'c_cost', type: 'currency', label: 'Cost', minMinor: 100 }],
    });
    await userEvent.selectOptions(screen.getByLabelText('Currency of column 1'), 'JPY');
    expect(asked()).toMatchObject({ columns: [{ currency: 'JPY', minMinor: 0 }] });
  });

  it('is fixed where the answer goes to an indicator, or to a field in the base currency', () => {
    const amount = { id: 'f_cost', type: 'currency', label: 'Cost' };
    const measures = {
      frameworkId: '11111111-1111-4111-8111-111111111111',
      indicatorId: '22222222-2222-4222-8222-222222222222',
      currency: 'EUR',
    };
    show({ ...amount, currency: 'EUR', measures });
    expect(screen.getByText(/The indicator this question asks for/)).toBeTruthy();
    cleanup();
    const savesTo = { record: 'grant', key: 'match' };
    show({ ...amount, savesTo });
    expect(screen.getByText(/^GBP, British Pound\. Your own money fields/)).toBeTruthy();
    cleanup();
    show({ ...amount, currency: 'EUR', savesTo });
    expect(screen.getByLabelText('Currency people answer in')).toBeTruthy();
    expect(screen.getByText(/Until then no answer is saved/)).toBeTruthy();
  });
});

describe('a scale and date limits', () => {
  it('makes a question a scale with choices the manager can change', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(definition: FormDefinition) => void>();
    render(<Harness start={definitionOf(text)} selected="f_text" onChange={onChange} />);

    await user.selectOptions(screen.getByLabelText('Type'), 'Agree to disagree');
    expect(screen.getByLabelText<HTMLSelectElement>('Type').value).toBe('scale');
    expect(screen.getByLabelText<HTMLInputElement>('Choice 1').value).toBe('Strongly agree');
    expect(onChange.mock.lastCall?.[0].sections[0]?.fields[0]).toMatchObject({
      type: 'single_choice',
      scale: true,
    });

    await user.selectOptions(screen.getByLabelText('Type'), 'Choose one');
    expect(screen.getByLabelText<HTMLSelectElement>('Type').value).toBe('single_choice');
    expect(onChange.mock.lastCall?.[0].sections[0]?.fields[0]).not.toHaveProperty('scale');
  });

  it('takes the first and last date, and lets either go', () => {
    const onChange = vi.fn<(definition: FormDefinition) => void>();
    const date = { id: 'f_when', type: 'date', label: 'When does it start?' };
    render(
      <DateEntryProvider entry="picker">
        <Harness start={definitionOf(date)} selected="f_when" onChange={onChange} />
      </DateEntryProvider>,
    );
    const last = () => onChange.mock.lastCall?.[0].sections[0]?.fields[0];

    fireEvent.change(screen.getByLabelText(/Earliest date/), { target: { value: '2027-04-01' } });
    fireEvent.change(screen.getByLabelText(/Latest date/), { target: { value: '2028-03-31' } });
    expect(last()).toMatchObject({ earliest: '2027-04-01', latest: '2028-03-31' });
    fireEvent.change(screen.getByLabelText(/Earliest date/), { target: { value: '' } });
    expect(last()).toMatchObject({ latest: '2028-03-31', earliest: undefined });
  });
});

describe('a total that must equal another answer', () => {
  const costs = {
    id: 'f_costs',
    type: 'table',
    label: 'Costs',
    rowNoun: 'cost',
    columns: [{ id: 'c_cost', type: 'currency', label: 'Cost', total: true }],
  };
  const NAME = /^The total must equal the answer to/;

  it('is chosen from the amounts in the same currency, and goes with the total', async () => {
    const changed = vi.fn<(definition: FormDefinition) => void>();
    const start = definitionOf(
      costs,
      { id: 'f_asked', type: 'currency', label: 'How much do you ask for?' },
      { id: 'f_euros', type: 'currency', label: 'How much in euros?', currency: 'EUR' },
      { id: 'f_people', type: 'number', label: 'How many people?' },
    );
    render(<Harness start={start} selected="f_costs" onChange={changed} />);
    const column = () => changed.mock.lastCall?.[0].sections[0]?.fields[0];
    const choice = screen.getByRole('combobox', { name: NAME });
    expect(
      within(choice)
        .getAllByRole('option')
        .map(({ textContent }) => textContent),
    ).toEqual(['Nothing, any total will do', 'How much do you ask for?']);
    await userEvent.selectOptions(choice, 'How much do you ask for?');
    expect(column()).toMatchObject({ columns: [{ mustEqual: 'f_asked' }] });

    await userEvent.click(screen.getByLabelText('Add up this column under the table'));
    expect(screen.queryByRole('combobox', { name: NAME })).toBeNull();
    expect(JSON.stringify(column())).not.toContain('mustEqual');
  });

  it('is not offered where there is nothing to compare it with', () => {
    render(<Harness start={definitionOf(costs, text)} selected="f_costs" />);
    expect(screen.queryByRole('combobox', { name: NAME })).toBeNull();
  });
});
