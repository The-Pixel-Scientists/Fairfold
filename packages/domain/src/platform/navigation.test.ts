// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  defaultLayout,
  defaultSections,
  navigationLayoutSchema,
  navigationPageKeys,
  navigationPages,
  placedLayout,
  readNavigation,
  resolveNavigation,
} from './navigation.ts';

const names = (layout = defaultLayout) =>
  resolveNavigation(layout).map(({ name, pages }) => [name, pages]);

describe('the menu layout', () => {
  it('ships five sections by job, with every page in one of them', () => {
    const sections = resolveNavigation();
    expect(sections.map(({ name }) => name)).toEqual(Object.values(defaultSections));
    expect(sections.flatMap(({ pages }) => pages).sort()).toEqual([...navigationPageKeys].sort());
    expect(sections[0]?.pages).toContain('submissions');
    expect(sections.find(({ key }) => key === 'admin')?.pages).toContain('settings');
  });

  it('renames, reorders and adds sections, and moves pages between them', () => {
    const layout = navigationLayoutSchema.parse({
      sections: [
        { key: 'admin', name: 'Ops' },
        { key: 'grant_making', name: null },
        { key: 'section_1', name: 'Money' },
      ],
      pages: [
        { page: 'payments', section: 'section_1' },
        { page: 'commitments', section: 'section_1' },
      ],
    });
    const sections = resolveNavigation(layout);
    expect(sections.map(({ name }) => name)).toEqual(['Ops', 'Grant-making', 'Money']);
    expect(sections[2]?.pages).toEqual(['payments', 'commitments']);
    // Pages whose default section is gone go to the first section left.
    expect(sections[0]?.pages).toContain('crm');
    expect(sections[0]?.pages).toContain('settings');
    expect(sections[1]?.pages).not.toContain('payments');
  });

  it('puts a page the layout does not place in its default section', () => {
    const layout = navigationLayoutSchema.parse({
      sections: Object.keys(defaultSections).map((key) => ({ key, name: null })),
      pages: [{ page: 'crm', section: 'admin' }],
    });
    const sections = resolveNavigation(layout);
    expect(sections.find(({ key }) => key === 'admin')?.pages).toContain('crm');
    expect(sections.find(({ key }) => key === 'insight')?.pages).toEqual(
      navigationPageKeys.filter((page) => navigationPages[page] === 'insight'),
    );
  });

  it('refuses a layout that names a section twice, a page twice, or a section it does not have', () => {
    const sections = [{ key: 'admin', name: null }];
    expect(
      navigationLayoutSchema.safeParse({ sections: [...sections, ...sections], pages: [] }).success,
    ).toBe(false);
    expect(
      navigationLayoutSchema.safeParse({
        sections,
        pages: [
          { page: 'crm', section: 'admin' },
          { page: 'crm', section: 'admin' },
        ],
      }).success,
    ).toBe(false);
    expect(
      navigationLayoutSchema.safeParse({ sections, pages: [{ page: 'crm', section: 'money' }] })
        .success,
    ).toBe(false);
  });

  it('needs a name for a section of the funder’s own, and refuses a long or hidden one', () => {
    const parse = (name: string | null) =>
      navigationLayoutSchema.safeParse({ sections: [{ key: 'section_1', name }], pages: [] })
        .success;
    expect(parse(null)).toBe(false);
    expect(parse('Money')).toBe(true);
    expect(parse('x'.repeat(41))).toBe(false);
    expect(parse('Mo​ney')).toBe(false);
  });

  it('reads anything stored that does not parse as the shipped layout', () => {
    expect(readNavigation({})).toBe(defaultLayout);
    expect(readNavigation(null)).toBe(defaultLayout);
    expect(readNavigation({ sections: 'no' })).toBe(defaultLayout);
    expect(names(readNavigation({ sections: [{ key: 'admin', name: 'Ops' }], pages: [] }))).toEqual(
      [['Ops', navigationPageKeys]],
    );
  });

  it('places every page when the layout is sent back to the settings page', () => {
    const placed = placedLayout(defaultLayout);
    expect(placed.pages).toHaveLength(navigationPageKeys.length);
    expect(placed.pages.find(({ page }) => page === 'governance')?.section).toBe('running');
  });
});
