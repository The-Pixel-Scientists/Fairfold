// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { question, SectionHarness } from '../../test/forms.tsx';
import { DateEntryProvider, DateInput } from './DateInput.tsx';

const field = (value: unknown, onChange = vi.fn()) => (
  <DateInput legend="Paid on" id="paidOn" value={value} onChange={onChange} error="Enter a date" />
);

describe('DateInput', () => {
  it('asks in three boxes unless the app chose the picker', () => {
    render(field('2027-03-31'));
    expect(screen.getByRole('group', { name: /Paid on/ })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Day').value).toBe('31');
  });

  it('is one labelled date picker where the app chose it, with its error and the same id', () => {
    const onChange = vi.fn();
    render(<DateEntryProvider entry="picker">{field('2027-03-31', onChange)}</DateEntryProvider>);
    const input = screen.getByLabelText<HTMLInputElement>('Paid on');
    expect([input.type, input.id, input.value]).toEqual(['date', 'paidOn', '2027-03-31']);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText(/For example/)).toBeNull();
    // An input is as wide as its field unless told a limit: a width class loses to its own.
    expect(input.className).toContain('max-w-44');

    fireEvent.change(input, { target: { value: '2027-04-01' } });
    expect(onChange).toHaveBeenLastCalledWith('2027-04-01');
    fireEvent.change(input, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('leaves the picker empty for text that is not a date', () => {
    render(<DateEntryProvider entry="picker">{field('2027--')}</DateEntryProvider>);
    expect(screen.getByLabelText<HTMLInputElement>('Paid on').value).toBe('');
  });

  it('keeps the boxes in an applicant’s form, even where the app chose the picker', () => {
    render(
      <DateEntryProvider entry="picker">
        <SectionHarness fields={[question({ id: 'f_start', type: 'date', label: 'Start' })]} />
      </DateEntryProvider>,
    );
    expect(screen.getByRole('group', { name: /Start/ })).toBeTruthy();
    expect(screen.getByLabelText('Year')).toBeTruthy();
  });
});
