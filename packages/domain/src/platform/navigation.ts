// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the console's menu is grouped. Fairfold ships five sections by the job
// a member is doing: grant-making, relationships, insight, running the
// organisation and administration. A funder's admin may rename any section,
// put the sections in another order, add sections of its own (up to
// MAX_SECTIONS) and move any page from one section to another. The funder
// stores only its own layout (`app.tenant.navigation`, migration 0240); with
// none, or with a page its layout does not place, the shipped default holds,
// so a page added in a later release lands in its default section.
//
// Section and page keys are stable ids, never shown. A section's name is
// configuration shown to the funder's staff: it must not name a person.

import { z } from 'zod';

import { messages } from './messages.ts';

/** The sections Fairfold ships, in their default order, with their default names. */
export const defaultSections = {
  grant_making: 'Grant-making',
  relationships: 'Relationships',
  insight: 'Insight',
  running: 'Running the organisation',
  admin: 'Administration',
} as const;

export type DefaultSection = keyof typeof defaultSections;

/**
 * Every page the console menu can link to, in the order it lists them
 * inside a section, with the section it sits in until a funder moves it.
 */
export const navigationPages = {
  programmes: 'grant_making',
  submissions: 'grant_making',
  grants: 'grant_making',
  grant_progress: 'grant_making',
  scorecard: 'grant_making',
  fellowships: 'grant_making',
  votes: 'grant_making',
  my_reviews: 'grant_making',
  review_workload: 'grant_making',
  progress_reports: 'grant_making',
  payments: 'grant_making',
  commitments: 'grant_making',
  risks: 'grant_making',
  audits: 'grant_making',
  question_bank: 'grant_making',
  crm: 'relationships',
  cases: 'relationships',
  assure: 'relationships',
  engage: 'relationships',
  fundraising: 'relationships',
  forms: 'relationships',
  volunteers: 'relationships',
  membership: 'relationships',
  passport: 'relationships',
  finder: 'relationships',
  insight: 'insight',
  impact: 'insight',
  atlas: 'insight',
  governance: 'running',
  activities: 'running',
  funds: 'running',
  people: 'running',
  my_tasks: 'running',
  approvals: 'running',
  field: 'running',
  privacy: 'running',
  team: 'admin',
  settings: 'admin',
  connect: 'admin',
  data: 'admin',
  imports: 'admin',
  documents: 'admin',
  history: 'admin',
  audit_log: 'admin',
} as const satisfies Record<string, DefaultSection>;

export type NavigationPage = keyof typeof navigationPages;

export const navigationPageKeys = Object.keys(navigationPages) as NavigationPage[];

export const MAX_SECTIONS = 8;
export const MAX_SECTION_NAME = 40;

export const sectionKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, { error: messages.sectionKey });

const sectionNameSchema = z
  .string()
  .trim()
  .min(1, { error: messages.sectionName })
  .max(MAX_SECTION_NAME, { error: messages.sectionNameLength })
  .regex(/^[^\p{Cc}\p{Cf}]*$/u, { error: messages.sectionNameHidden });

/** A funder's layout as it is sent and stored: its sections in order, then where each page sits. */
export const navigationLayoutSchema = z
  .strictObject({
    sections: z
      .array(
        z.strictObject({
          key: sectionKeySchema,
          /** Null keeps a shipped section's default name. A section of the funder's own needs one. */
          name: sectionNameSchema.nullable(),
        }),
      )
      .min(1)
      .max(MAX_SECTIONS),
    pages: z
      .array(z.strictObject({ page: z.enum(navigationPageKeys), section: sectionKeySchema }))
      .max(navigationPageKeys.length),
  })
  .superRefine((layout, ctx) => {
    const keys = layout.sections.map((section) => section.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: 'custom', path: ['sections'], message: messages.sectionOnce });
    }
    layout.sections.forEach((section, index) => {
      if (section.name === null && !(section.key in defaultSections)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sections', index, 'name'],
          message: messages.sectionName,
        });
      }
    });
    const pages = layout.pages.map((entry) => entry.page);
    if (new Set(pages).size !== pages.length) {
      ctx.addIssue({ code: 'custom', path: ['pages'], message: messages.pageOnce });
    }
    layout.pages.forEach((entry, index) => {
      if (!keys.includes(entry.section)) {
        ctx.addIssue({
          code: 'custom',
          path: ['pages', index, 'section'],
          message: messages.chooseSection,
        });
      }
    });
  });

export type NavigationLayout = z.infer<typeof navigationLayoutSchema>;

/** A section as the menu shows it: its name, and its pages in menu order. */
export interface NavigationSection {
  readonly key: string;
  readonly name: string;
  /** Whether the name is the shipped default. */
  readonly defaultName: boolean;
  readonly pages: readonly NavigationPage[];
}

/** The shipped layout. */
export const defaultLayout: NavigationLayout = {
  sections: (Object.keys(defaultSections) as DefaultSection[]).map((key) => ({ key, name: null })),
  pages: [],
};

/** A stored layout read safely: anything that does not parse is the default. */
export function readNavigation(stored: unknown): NavigationLayout {
  if (
    stored === null ||
    typeof stored !== 'object' ||
    Array.isArray(stored) ||
    Object.keys(stored).length === 0
  ) {
    return defaultLayout;
  }
  const parsed = navigationLayoutSchema.safeParse(stored);
  return parsed.success ? parsed.data : defaultLayout;
}

/**
 * The menu's sections for a layout, in its order, each with its pages. A page
 * the layout does not place sits in its default section, or in the first
 * section when the funder has removed that one. Sections with no pages are
 * kept, so the settings page can show them; the menu leaves them out.
 */
export function resolveNavigation(layout: NavigationLayout = defaultLayout): NavigationSection[] {
  const placed = new Map(layout.pages.map((entry) => [entry.page, entry.section]));
  const keys = layout.sections.map((section) => section.key);
  const first = keys[0] ?? 'grant_making';
  return layout.sections.map((section) => {
    const fallback = defaultSections[section.key as DefaultSection] as string | undefined;
    return {
      key: section.key,
      name: section.name ?? fallback ?? section.key,
      defaultName: section.name === null,
      pages: navigationPageKeys.filter((page) => {
        const chosen = placed.get(page);
        const home =
          chosen !== undefined && keys.includes(chosen)
            ? chosen
            : keys.includes(navigationPages[page])
              ? navigationPages[page]
              : first;
        return home === section.key;
      }),
    };
  });
}

/** What the API answers: the funder's layout, or the shipped one, with every page placed. */
export const navigationSettingsResponseSchema = z.object({
  sections: z.array(z.object({ key: z.string(), name: z.string().nullable() })),
  pages: z.array(z.object({ page: z.enum(navigationPageKeys), section: z.string() })),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type NavigationSettings = z.infer<typeof navigationSettingsResponseSchema>;

/** A layout with every page placed where resolveNavigation() puts it, for the settings page. */
export function placedLayout(layout: NavigationLayout): NavigationLayout {
  return {
    sections: layout.sections.map(({ key, name }) => ({ key, name })),
    pages: resolveNavigation(layout).flatMap((section) =>
      section.pages.map((page) => ({ page, section: section.key })),
    ),
  };
}
