// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { defaultCaseLists } from '../contracts/index.ts';
import { ageOn, dueWords, formatMoment, labelOf, offered } from './words.ts';

describe('the words on a case', () => {
  it('says how a due date stands', () => {
    expect(dueWords('2027-03-01', '2027-03-04')).toEqual({ text: '3 days late', late: true });
    expect(dueWords('2027-03-04', '2027-03-04')).toEqual({ text: 'Due today', late: false });
    expect(dueWords('2027-03-05', '2027-03-04')).toEqual({ text: 'Due tomorrow', late: false });
    expect(dueWords('2027-03-09', '2027-03-04')).toEqual({ text: 'Due 9 Mar 2027', late: false });
  });

  it('counts an age by the birthday', () => {
    expect(ageOn('2010-06-15', '2027-06-14')).toBe(16);
    expect(ageOn('2010-06-15', '2027-06-15')).toBe(17);
  });

  it('names a moment in the organisation time', () => {
    expect(formatMoment('2027-07-01T08:30:00Z', 'Europe/London')).toBe('Thu 1 Jul 2027 at 9:30am');
  });

  it('keeps an item that was put away only where it is already chosen', () => {
    const lists = {
      ...defaultCaseLists,
      sources: defaultCaseLists.sources.map((item) =>
        item.code === 'police' ? { ...item, inUse: false } : item,
      ),
    };
    const codes = (chosen?: string) => offered(lists, 'sources', chosen).map(({ code }) => code);
    expect(codes()).not.toContain('police');
    expect(codes('police')).toContain('police');
    expect(labelOf(lists, 'sources', 'police')).toBe('Police or probation');
    expect(labelOf(lists, 'sources', 'gone')).toBe('gone');
  });
});
