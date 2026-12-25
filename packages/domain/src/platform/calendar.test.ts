// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { calendarFile } from './calendar.ts';
import type { CalendarEntry } from './calendar.ts';

const now = new Date('2026-12-25T08:30:00Z');
const file = (entry: Partial<CalendarEntry> & Pick<CalendarEntry, 'when'>) =>
  calendarFile([{ id: 'shift-1', title: 'Digital buddy', ...entry }], {
    host: 'portal.example.org',
    now,
  });
/** The file's lines with folded ones joined again, as a calendar reads them. */
const lines = (text: string) => text.replaceAll('\r\n ', '').split('\r\n');

const instants = { startsAt: '2027-07-05T17:00:00.000Z', endsAt: '2027-07-05T19:00:00.000Z' };

describe('a calendar file', () => {
  it('holds one entry with its id, its time and where it is', () => {
    expect(
      file({ when: instants, place: 'Harbour Street', url: 'https://portal.example.org/a' }),
    ).toBe(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//The Pixel Scientists//Fairfold//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        'UID:shift-1@portal.example.org',
        'DTSTAMP:20261225T083000Z',
        'SEQUENCE:35070',
        'DTSTART:20270705T170000Z',
        'DTEND:20270705T190000Z',
        'SUMMARY:Digital buddy',
        'LOCATION:Harbour Street',
        'URL:https://portal.example.org/a',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    );
  });

  it('takes whole days, ending the day after the last, and blocks nobody’s time', () => {
    expect(lines(file({ when: { startsOn: '2026-12-31' } }))).toEqual(
      expect.arrayContaining([
        'DTSTART;VALUE=DATE:20261231',
        'DTEND;VALUE=DATE:20270101',
        'TRANSP:TRANSPARENT',
      ]),
    );
    expect(
      lines(file({ when: { startsOn: '2027-02-27', endsOn: '2027-02-28', startsTime: null } })),
    ).toContain('DTEND;VALUE=DATE:20270301');
  });

  it('keeps a time on the wall clock with no zone, and leaves out an end nobody gave', () => {
    const day = { startsOn: '2027-01-16', endsOn: null, startsTime: '09:30' };
    const timed = lines(file({ when: { ...day, endsTime: '16:00' } }));
    expect(timed).toContain('DTSTART:20270116T093000');
    expect(timed).toContain('DTEND:20270116T160000');
    const open = lines(file({ when: { ...day, endsTime: null } }));
    expect(open).toContain('DTSTART:20270116T093000');
    expect(open.filter((line) => line.startsWith('DTEND'))).toEqual([]);
  });

  it('escapes what people wrote, so their words cannot end a line or start another', () => {
    const text = file({
      when: instants,
      title: 'Tea; cake, and C:\\ talk',
      notes: 'Bring:\r\ncups\nEND:VEVENT\u0007',
    });
    expect(lines(text)).toContain('SUMMARY:Tea\\; cake\\, and C:\\\\ talk');
    expect(lines(text)).toContain('DESCRIPTION:Bring:\\ncups\\nEND:VEVENT');
    expect(lines(text).filter((line) => line === 'END:VEVENT')).toHaveLength(1);
  });

  it('folds a long line at 75 octets without cutting a character', () => {
    const title = 'Llŷn ☕ '.repeat(30).trim();
    const text = file({ when: instants, title });
    for (const line of text.split('\r\n')) {
      expect(encodeURIComponent(line).replace(/%../gu, 'x').length).toBeLessThanOrEqual(75);
    }
    expect(text).not.toContain('\uFFFD');
    expect(lines(text)).toContain(`SUMMARY:${title}`);
  });

  it('holds several entries, each with its own id', () => {
    const text = calendarFile(
      [1, 2].map((n) => ({ id: `shift-${String(n)}`, title: 'Shift', when: instants })),
      { host: 'portal.example.org', now },
    );
    expect(lines(text).filter((line) => line.startsWith('UID:'))).toEqual([
      'UID:shift-1@portal.example.org',
      'UID:shift-2@portal.example.org',
    ]);
  });

  it('says its name and how often to look again when a calendar reads it by itself', () => {
    const feed = lines(
      calendarFile([], {
        host: 'portal.example.org',
        now,
        feed: { name: 'The Example Trust, London', everyHours: 1 },
      }),
    );
    expect(feed).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//The Pixel Scientists//Fairfold//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'NAME:The Example Trust\\, London',
      'X-WR-CALNAME:The Example Trust\\, London',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'X-PUBLISHED-TTL:PT1H',
      'END:VCALENDAR',
      '',
    ]);
  });
});
