// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Button } from '../Button.tsx';
import { ErrorSummary } from '../ErrorSummary.tsx';
import { Combobox } from './Combobox.tsx';
import { PickerFrame } from './PickerFrame.tsx';

function Example({ error, chosen = false }: { error?: string; chosen?: boolean }) {
  return (
    <>
      {error !== undefined && (
        <ErrorSummary errors={[{ fieldId: 'personId', message: 'Fix the person' }]} />
      )}
      <PickerFrame id="personId" error={error}>
        {chosen ? (
          <Button>Choose someone else</Button>
        ) : (
          <Combobox
            label="Person"
            hint="Search by name."
            value=""
            onValueChange={() => undefined}
            groups={[]}
            onSelect={() => undefined}
          />
        )}
      </PickerFrame>
    </>
  );
}

const box = () => screen.getByRole('combobox', { name: 'Person' });
const described = () =>
  box()
    .getAttribute('aria-describedby')
    ?.split(' ')
    .map((id) => document.getElementById(id)?.textContent);

describe('PickerFrame', () => {
  it('describes the box by its hint alone while nothing is wrong', () => {
    render(<Example />);
    expect(box().getAttribute('aria-invalid')).toBeNull();
    expect(described()).toEqual(['Search by name.']);
  });

  it('marks the box invalid and reads the error with it', () => {
    render(<Example error="Choose the person." />);
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(described()).toEqual(['Search by name.', 'Choose the person.']);
  });

  it('lands on the search box from the error summary', async () => {
    render(<Example error="Choose the person." />);
    await userEvent.click(screen.getByRole('link', { name: 'Fix the person' }));
    expect(document.activeElement).toBe(box());
  });

  it('lands on the way to choose again once something is chosen', async () => {
    render(<Example error="That is the fellow." chosen />);
    await userEvent.click(screen.getByRole('link', { name: 'Fix the person' }));
    expect(document.activeElement).toBe(screen.getByRole('button'));
    expect(screen.getByText('That is the fellow.')).toBeTruthy();
  });
});
