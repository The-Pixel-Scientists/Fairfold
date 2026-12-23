// SPDX-License-Identifier: AGPL-3.0-or-later

import { gateFor } from '@pixel-scientists/ui/tool';

export const Gate = gateFor({
  'people.vacancies.read': {
    title: 'You cannot see recruitment',
    advice: 'Ask an administrator at your organisation to give you access to Recruitment.',
  },
  'people.vacancies.manage': {
    title: 'You cannot change vacancies',
    advice: 'Ask an administrator at your organisation to let you run vacancies.',
  },
  'people.candidates.read': {
    title: 'You cannot see candidates',
    advice: 'Ask an administrator at your organisation to let you see who has applied.',
  },
  'people.candidates.manage': {
    title: 'You cannot add candidates',
    advice: 'Ask an administrator at your organisation to let you work with candidates.',
  },
  'people.panel.score': {
    title: 'You cannot score candidates',
    advice: 'Ask an administrator at your organisation to let you sit on a panel.',
  },
  'people.settings.manage': {
    title: 'You cannot change how recruitment is set up',
    advice: 'Ask an administrator at your organisation to let you change it.',
  },
});
