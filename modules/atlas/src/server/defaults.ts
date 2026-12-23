// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The themes and stages a workspace starts from (ADR 0086). They are the
// causes and steps most funders would recognise, there to be renamed, added
// to and archived. A word marks a theme in any of its endings, so "school"
// finds "schools", and a phrase has to appear word for word.

import type { StageInput, ThemeInput } from '../contracts/index.ts';

export const usualThemes: readonly ThemeInput[] = [
  {
    name: 'Children and young people',
    description: 'Youth work, play, early years and support outside school.',
    words: ['children', 'young people', 'youth', 'early years', 'play scheme', 'teenagers'],
  },
  {
    name: 'Education and skills',
    description: 'Learning at any age, training and getting ready for work.',
    words: ['education', 'school', 'training', 'skills', 'literacy', 'numeracy', 'apprenticeship'],
  },
  {
    name: 'Digital inclusion',
    description: 'Getting online, devices, and confidence with technology.',
    words: ['digital', 'internet', 'online skills', 'laptops', 'computers', 'coding'],
  },
  {
    name: 'Health and wellbeing',
    description: 'Physical and mental health, and care.',
    words: ['health', 'mental health', 'wellbeing', 'counselling', 'dementia', 'hospice'],
  },
  {
    name: 'Poverty and cost of living',
    description: 'Food, fuel, debt and money advice.',
    words: ['poverty', 'food bank', 'hardship', 'debt', 'fuel', 'cost of living', 'pantry'],
  },
  {
    name: 'Housing and homelessness',
    description: 'Somewhere safe to live, and help for people without it.',
    words: ['housing', 'homeless', 'homelessness', 'rough sleeping', 'refuge', 'tenancy'],
  },
  {
    name: 'Older people',
    description: 'Later life, and company for people on their own.',
    words: ['older people', 'elderly', 'later life', 'loneliness', 'befriending', 'lunch club'],
  },
  {
    name: 'Disabled people',
    description: 'Access, independence and equal chances.',
    words: ['disabled', 'disability', 'accessible', 'learning disabilities', 'autism', 'deaf'],
  },
  {
    name: 'Arts, culture and heritage',
    description: 'Making, performing, collecting and looking after the past.',
    words: ['arts', 'music', 'theatre', 'heritage', 'museum', 'culture', 'festival'],
  },
  {
    name: 'Sport and physical activity',
    description: 'Clubs, coaching, pitches and getting moving.',
    words: ['sport', 'football', 'swimming', 'cricket', 'physical activity', 'coaching'],
  },
  {
    name: 'Environment and climate',
    description: 'Nature, energy and living within our means.',
    words: [
      'environment',
      'climate',
      'biodiversity',
      'woodland',
      'recycling',
      'energy',
      'wildlife',
    ],
  },
  {
    name: 'Community places and groups',
    description: 'Halls, hubs and the groups that use them.',
    words: ['community centre', 'village hall', 'community hub', 'neighbourhood', 'volunteers'],
  },
];

export const usualStages: readonly StageInput[] = [
  { name: 'Noted', closes: false },
  { name: 'Looking into it', closes: false },
  { name: 'Planning to act', closes: false },
  { name: 'Acted on', closes: true },
  { name: 'Not for us', closes: true },
];
