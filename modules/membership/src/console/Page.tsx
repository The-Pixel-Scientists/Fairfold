// SPDX-License-Identifier: AGPL-3.0-or-later

import { gateFor } from '@pixel-scientists/ui/tool';

export const Gate = gateFor({
  'membership.records.read': {
    title: 'You cannot see members',
    advice: 'Ask an administrator at your organisation to give you access to Membership.',
  },
  'membership.records.manage': {
    title: 'You cannot add or change members',
    advice: 'Ask an administrator at your organisation to let you look after members.',
  },
  'membership.events.manage': {
    title: 'You cannot change events for members',
    advice: 'Ask an administrator at your organisation to let you run events for members.',
  },
  'membership.money.manage': {
    title: 'You cannot record what members paid',
    advice: 'Ask an administrator at your organisation to let you record payments.',
  },
  'membership.development.read': {
    title: 'You cannot see professional development',
    advice: 'Ask an administrator at your organisation to let you read what members log.',
  },
  'membership.development.manage': {
    title: 'You cannot review professional development',
    advice: 'Ask an administrator at your organisation to let you run reviews.',
  },
  'membership.settings.manage': {
    title: 'You cannot change how membership is set up',
    advice: 'Ask an administrator at your organisation to let you change it.',
  },
});
