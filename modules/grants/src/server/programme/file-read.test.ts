// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { MAX_FILE_LABELS, MAX_FILE_VIEWS } from '../../contracts/index.ts';
import { labelsFileSchema, viewsFileSchema } from '../../contracts/programme/file-parts.ts';
import { labelsThatFit, viewsForFile } from './file-read.ts';

const PROGRAMME = '0190a000-0000-7000-8000-000000000001';
const names = { labels: new Map<string, string>(), teams: new Map<string, string>() };

describe('what a set-up file has room for', () => {
  it('keeps as many saved views as the file may hold, and no more', () => {
    const views = Array.from({ length: MAX_FILE_VIEWS + 1 }, (_, index) => ({
      name: `View ${String(index)}`,
      filter: { programmeId: PROGRAMME },
      sort: { by: 'submittedAt', direction: 'desc' } as const,
      columns: [{ kind: 'column', id: 'organisation' } as const],
    }));
    const kept = viewsForFile(views, PROGRAMME, [], names);
    expect(kept).toHaveLength(MAX_FILE_VIEWS);
    expect(viewsFileSchema.safeParse(kept).success).toBe(true);
  });

  it('keeps the labels its flows and views name before any other', () => {
    const labels = Array.from({ length: MAX_FILE_LABELS + 1 }, (_, index) => ({
      name: `Label ${String(index)}`,
      colour: null,
    }));
    const last = `Label ${String(MAX_FILE_LABELS)}`;
    const kept = labelsThatFit(labels, new Set([last]));
    expect(kept).toHaveLength(MAX_FILE_LABELS);
    expect(kept[0]?.name).toBe(last);
    expect(labelsFileSchema.safeParse(kept).success).toBe(true);
  });

  it('leaves the labels in order where they all fit', () => {
    const labels = [
      { name: 'Arts', colour: null },
      { name: 'Late', colour: null },
    ];
    expect(labelsThatFit(labels, new Set(['Late']))).toBe(labels);
  });
});
