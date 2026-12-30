// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { EngageOverview } from '../contracts/index.ts';
import { needsDoing } from './Overview.tsx';
import type { Able } from './Overview.tsx';
import { fitWithin } from './pictures/shrink.ts';

const busy: EngageOverview = {
  mailings: { drafts: 1, waiting: 4, toRetry: 2 },
  stories: { drafts: 5, ready: 3, published: 8 },
  events: { upcoming: 2, toRecord: 1 },
  page: 'off',
  mailingService: null,
  months: [],
};
const everything: Able = {
  write: true,
  send: true,
  link: true,
  stories: true,
  events: true,
  page: true,
};
const words = (overview: EngageOverview, can: Able) =>
  needsDoing(overview, can).map((each) => each.words);

describe('what needs doing in Communications', () => {
  it('puts what is waiting on somebody first, and links each to the list it is on', () => {
    expect(needsDoing(busy, everything)).toEqual([
      {
        words: 'Try again: 2 mailings have emails that did not go out',
        to: '/communications?status=sent',
      },
      { words: 'Record who came to 1 event', to: '/communications/events' },
      {
        words: 'Publish 3 stories everyone has agreed to',
        to: '/communications/stories?status=draft',
      },
      { words: 'Finish 1 mailing still in draft', to: '/communications?status=draft' },
      {
        words: 'Set up your public page of what you fund',
        to: '/communications/public-page',
      },
    ]);
  });

  it('asks nobody for what they cannot do', () => {
    const nothing = {
      write: false,
      send: false,
      link: false,
      stories: false,
      events: false,
      page: false,
    };
    expect(words(busy, nothing)).toEqual([]);
    expect(words(busy, { ...nothing, events: true })).toEqual(['Record who came to 1 event']);
  });

  it('says nothing when there is nothing to do', () => {
    const quiet: EngageOverview = {
      ...busy,
      mailings: { drafts: 0, waiting: 4, toRetry: 0 },
      stories: { drafts: 5, ready: 0, published: 8 },
      events: { upcoming: 2, toRecord: 0 },
      page: 'published',
    };
    expect(words(quiet, everything)).toEqual([]);
  });
});

describe('making a picture smaller', () => {
  it('keeps its shape and never makes it larger', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(20_000, 3)).toEqual({ width: 1600, height: 1 });
  });
});
