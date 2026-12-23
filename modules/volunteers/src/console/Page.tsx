// SPDX-License-Identifier: AGPL-3.0-or-later

import { gateFor } from '@pixel-scientists/ui/tool';

export const Gate = gateFor({
  'volunteers.records.read': {
    title: 'You cannot see volunteers',
    advice: 'Ask an administrator at your organisation to give you access to Volunteers.',
  },
  'volunteers.records.manage': {
    title: 'You cannot change volunteers’ records',
    advice: 'Ask an administrator at your organisation to let you work with volunteers.',
  },
  'volunteers.roles.manage': {
    title: 'You cannot change volunteering roles',
    advice: 'Ask an administrator at your organisation to let you set up roles.',
  },
  'volunteers.expenses.check': {
    title: 'You cannot make expense claims for volunteers',
    advice: 'Ask an administrator at your organisation to let you check expenses.',
  },
  'volunteers.settings.manage': {
    title: 'You cannot change how volunteering is set up',
    advice: 'Ask an administrator at your organisation to let you change it.',
  },
});
