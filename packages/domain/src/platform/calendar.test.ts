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

  it('writes a time as the moment it is in the organisation’s zone when a calendar reads a link', () => {
    const read = (when: CalendarEntry['when'], timeZone = 'Europe/London') =>
      lines(
        calendarFile([{ id: 'event-1', title: 'Summer fair', when }], {
          host: 'portal.example.org',
          now,
          feed: { name: 'The Example Trust', everyHours: 1, timeZone },
        }),
      ).filter((line) => line.startsWith('DT') && !line.startsWith('DTSTAMP'));
    // Ten in the morning in July is nine by UTC, and ten again once the clocks go back.
    expect(read({ startsOn: '2027-07-14', startsTime: '10:00', endsTime: '12:30' })).toEqual([
      'DTSTART:20270714T090000Z',
      'DTEND:20270714T113000Z',
    ]);
    expect(read({ startsOn: '2027-01-14', startsTime: '10:00', endsTime: null })).toEqual([
      'DTSTART:20270114T100000Z',
    ]);
    // Either side of the last Sundays of March and October.
    expect(read({ startsOn: '2027-03-27', startsTime: '10:00' })).toEqual([
      'DTSTART:20270327T100000Z',
    ]);
    expect(read({ startsOn: '2027-03-28', startsTime: '10:00' })).toEqual([
      'DTSTART:20270328T090000Z',
    ]);
    expect(read({ startsOn: '2027-10-30', startsTime: '10:00' })).toEqual([
      'DTSTART:20271030T090000Z',
    ]);
    expect(read({ startsOn: '2027-10-31', startsTime: '10:00' })).toEqual([
      'DTSTART:20271031T100000Z',
    ]);
    // Over the night the clocks change, each end by its own day.
    expect(
      read({
        startsOn: '2027-03-27',
        endsOn: '2027-03-28',
        startsTime: '22:00',
        endsTime: '08:00',
      }),
    ).toEqual(['DTSTART:20270327T220000Z', 'DTEND:20270328T070000Z']);
    expect(read({ startsOn: '2027-07-14', startsTime: '10:00' }, 'America/New_York')).toEqual([
      'DTSTART:20270714T140000Z',
    ]);
    // Whole days stay days, and a zone nobody knows reads as UK time, as it does on screen.
    expect(read({ startsOn: '2027-07-14' })).toEqual([
      'DTSTART;VALUE=DATE:20270714',
      'DTEND;VALUE=DATE:20270715',
    ]);
    expect(read({ startsOn: '2027-07-14', startsTime: '10:00' }, 'Nowhere/Much')).toEqual([
      'DTSTART:20270714T090000Z',
    ]);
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
