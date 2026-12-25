// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's progress report form asking for the funder's indicators: offered
// only while Impact is on, and the question sent with the indicator it
// answers.

import { defaultReportForm } from '@pixel-scientists/grants/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { heading, ids, manager, ok, reads } from './fixtures.ts';
import type { Handlers } from './fixtures.ts';

setUpConsoleTests();

const FORM = `/console/rounds/${ids.round}/report-form`;
const FRAMEWORK = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
const PEOPLE = 'd4e5f6a7-b8c9-4d0e-9f1a-2b3c4d5e6f7a';

const people = {
  frameworkId: FRAMEWORK,
  framework: 'Community outcomes',
  indicatorId: PEOPLE,
  name: 'People taking part',
  unit: 'people',
  unitLabel: '',
  currency: null,
};

const open = async (more: Handlers = {}) => {
  const sent = stubApi({
    ...manager(),
    ...reads,
    [`GET ${FORM}`]: ok({ definition: null, defaultDefinition: defaultReportForm }),
    ...more,
  });
  openConsole(`/northfield/rounds/${ids.round}/report-form`);
  await heading('Progress report form');
  return sent;
};

describe('an indicator in a progress report form', () => {
  it('is added as a question whose answer goes to Impact', async () => {
    const user = userEvent.setup();
    const sent = await open({
      'GET /auth/session': ok(consoleSession({ modules: ['grants', 'impact'] })),
      'GET /console/outcome-indicators': ok({ indicators: [people] }),
      [`PUT ${FORM}`]: ok({ definition: defaultReportForm, defaultDefinition: defaultReportForm }),
    });
    await user.click(await screen.findByRole('button', { name: 'Add an indicator' }));
    await user.selectOptions(
      screen.getByLabelText('Which indicator should this form ask for?'),
      PEOPLE,
    );
    await user.click(screen.getByRole('button', { name: 'Add this indicator' }));
    expect(screen.getByRole('button', { name: 'Stop sending answers to Impact' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Save report form' }));
    const body = sent.find(({ key }) => key === `PUT ${FORM}`)?.body as {
      definition: { sections: { fields: object[] }[] };
    };
    expect(body.definition.sections.flatMap(({ fields }) => fields)).toContainEqual(
      expect.objectContaining({
        type: 'number',
        label: 'People taking part',
        measures: { frameworkId: FRAMEWORK, indicatorId: PEOPLE },
      }),
    );
  });

  it('is not offered while Impact is off', async () => {
    await open();
    expect(await screen.findByRole('button', { name: 'Save report form' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add an indicator' })).toBeNull();
  });
});
