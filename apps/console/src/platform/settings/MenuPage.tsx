// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the funder groups its console menu. Fairfold ships five sections by
// the job a member is doing; an admin can rename them, put them in another
// order, add sections of their own and move any page to another section.
// The page sends the layout whole. A section left with no pages is kept but
// does not show in the menu.

import {
  defaultSections,
  MAX_SECTION_NAME,
  MAX_SECTIONS,
  navigationPageKeys,
  navigationPages,
  type NavigationLayout,
  type NavigationPage,
  type NavigationSettings,
} from '@pixel-scientists/domain/platform';
import { getNavigation, updateNavigation } from '@pixel-scientists/domain/platform/settings';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Select,
  asProblem,
  useAnnounce,
  useLeaveGuard,
  useSession,
  useSubmit,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { navigationItems } from '../../shell/navigation.ts';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

interface Section {
  readonly key: string;
  /** What the box holds; empty keeps a shipped section's default name. */
  readonly name: string;
}

interface Draft {
  readonly sections: readonly Section[];
  readonly pages: Readonly<Record<NavigationPage, string>>;
}

const shippedName = (key: string): string | undefined =>
  (defaultSections as Readonly<Record<string, string>>)[key];

const sectionName = (section: Section) =>
  section.name.trim() || shippedName(section.key) || 'New section';

/** What each page is called in the menu. */
const pageLabels: Readonly<Partial<Record<NavigationPage, string>>> = Object.fromEntries(
  navigationItems.flatMap((item) => (item.page ? [[item.page, item.label]] : [])),
);

const pageLabel = (page: NavigationPage) => pageLabels[page] ?? page;

function draftOf(layout: NavigationLayout): Draft {
  const pages = Object.fromEntries(
    layout.pages.map(({ page, section }) => [page, section]),
  ) as Record<NavigationPage, string>;
  return {
    sections: layout.sections.map(({ key, name }) => ({ key, name: name ?? '' })),
    pages,
  };
}

function layoutOf(draft: Draft): NavigationLayout {
  return {
    sections: draft.sections.map(({ key, name }) => ({
      key,
      name: name.trim() === '' && shippedName(key) !== undefined ? null : name.trim(),
    })),
    pages: navigationPageKeys.map((page) => ({
      page,
      section: draft.pages[page],
    })),
  };
}

const loadNavigation = () => callApi(getNavigation, {});

/**
 * The menu is one thing: a page moved into a section a colleague has just
 * removed would have nowhere to go. Their other settings are kept.
 */
const saveMenu = keepingOthers<NavigationSettings, { layout: string }>({
  load: loadNavigation,
  input: (settings) => ({ layout: JSON.stringify(layoutOf(draftOf(settings))) }),
  send: ({ layout }, options) =>
    callApi(updateNavigation, { body: JSON.parse(layout) as NavigationLayout }, options),
});

/** A key for a new section that no section has yet. */
function newKey(sections: readonly Section[]): string {
  const taken = new Set(sections.map(({ key }) => key));
  let index = 1;
  while (taken.has(`section_${String(index)}`)) index += 1;
  return `section_${String(index)}`;
}

const sectionBox = (index: number) => `section-${String(index)}`;
const pageBox = (page: NavigationPage) => `page-${page}`;

const FIELDS = [
  ...Array.from({ length: MAX_SECTIONS }, (_, index) => sectionBox(index)),
  ...navigationPageKeys.map(pageBox),
  'sections',
  'pages',
] as const;

/** Where the server's problem belongs on this page. */
function fieldFor(field: string): string {
  const section = /^body\.sections\.(\d+)/.exec(field);
  if (section) return sectionBox(Number(section[1]));
  const page = /^body\.pages\.(\d+)/.exec(field);
  const key = page ? navigationPageKeys[Number(page[1])] : undefined;
  if (key) return pageBox(key);
  return field.startsWith('body.pages') ? 'pages' : 'sections';
}

function remap(error: unknown): unknown {
  const problem = asProblem(error);
  if (problem === null) return error;
  return {
    ...problem,
    errors: problem.errors.map(({ field, message }) => ({ field: fieldFor(field), message })),
  };
}

function MenuForm({ initial }: { initial: NavigationSettings }) {
  const { refresh } = useSession();
  const [opened, setOpened] = useState(initial);
  const saved = JSON.stringify(layoutOf(draftOf(opened)));
  const [draft, setDraft] = useState(() => draftOf(initial));
  const [done, setDone] = useState(false);
  const announce = useAnnounce();
  useLeaveGuard(JSON.stringify(layoutOf(draft)) !== saved);

  const change = (next: (current: Draft) => Draft) => {
    setDone(false);
    setDraft(next);
  };

  const move = (index: number, by: -1 | 1) => {
    const moving = draft.sections[index];
    if (moving) {
      announce(
        `${sectionName(moving)} is now section ${String(index + by + 1)} of ${String(draft.sections.length)}.`,
      );
    }
    change((current) => {
      const sections = [...current.sections];
      const [section] = sections.splice(index, 1);
      if (section === undefined) return current;
      sections.splice(index + by, 0, section);
      return { ...current, sections };
    });
  };

  const remove = (index: number) => {
    change((current) => {
      const gone = current.sections[index];
      const sections = current.sections.filter((_, at) => at !== index);
      const first = sections[0]?.key;
      if (gone === undefined || first === undefined) return current;
      // Its pages go to the first section left, where the admin can move them on.
      const pages = Object.fromEntries(
        navigationPageKeys.map((page) => [
          page,
          current.pages[page] === gone.key ? first : current.pages[page],
        ]),
      ) as Record<NavigationPage, string>;
      return { sections, pages };
    });
  };

  const form = useSubmit(FIELDS, async () => {
    let result: NavigationSettings;
    try {
      result = await saveMenu(opened, { layout: JSON.stringify(layoutOf(draft)) });
    } catch (error) {
      throw remap(error);
    }
    setDraft(draftOf(result));
    setOpened(result);
    setDone(true);
    // The menu reads the layout from the session; if it cannot be read now, the next load shows it.
    await refresh().catch(() => undefined);
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p className="text-body text-muted">
        The menu groups pages into sections by the job your team is doing. Rename a section, change
        their order, add your own and move any page to the section where your team expects it.
        Everyone at your organisation sees the same menu, showing only the pages they can use.
      </p>
      <SettingsCard title="Sections">
        <ol className="flex flex-col gap-4">
          {draft.sections.map((section, index) => {
            const shipped = shippedName(section.key);
            const count = navigationPageKeys.filter(
              (page) => draft.pages[page] === section.key,
            ).length;
            return (
              <li
                key={section.key}
                className="flex flex-col gap-3 rounded-md border border-divider p-4 sm:flex-row sm:items-end"
              >
                <div className="min-w-0 flex-1">
                  <FormField
                    id={sectionBox(index)}
                    label={`Section ${String(index + 1)} name`}
                    hint={`${String(count)} ${count === 1 ? 'page' : 'pages'}${
                      shipped === undefined ? '' : `. Leave empty to use “${shipped}”.`
                    }`}
                    error={form.errorFor(sectionBox(index))}
                  >
                    <Input
                      name={sectionBox(index)}
                      value={section.name}
                      maxLength={MAX_SECTION_NAME}
                      placeholder={shipped ?? ''}
                      autoComplete="off"
                      onChange={(event) => {
                        const name = event.target.value;
                        change((current) => ({
                          ...current,
                          sections: current.sections.map((item, at) =>
                            at === index ? { ...item, name } : item,
                          ),
                        }));
                      }}
                    />
                  </FormField>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    aria-disabled={index === 0 || undefined}
                    onClick={() => {
                      if (index > 0) move(index, -1);
                    }}
                  >
                    Move up <span className="sr-only">{sectionName(section)}</span>
                  </Button>
                  <Button
                    type="button"
                    aria-disabled={index === draft.sections.length - 1 || undefined}
                    onClick={() => {
                      if (index < draft.sections.length - 1) move(index, 1);
                    }}
                  >
                    Move down <span className="sr-only">{sectionName(section)}</span>
                  </Button>
                  <Button
                    type="button"
                    aria-disabled={draft.sections.length === 1 || undefined}
                    onClick={() => {
                      if (draft.sections.length > 1) remove(index);
                    }}
                  >
                    Remove <span className="sr-only">{sectionName(section)}</span>
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
        {draft.sections.length < MAX_SECTIONS && (
          <div>
            <Button
              type="button"
              onClick={() => {
                change((current) => ({
                  ...current,
                  sections: [...current.sections, { key: newKey(current.sections), name: '' }],
                }));
              }}
            >
              Add a section
            </Button>
          </div>
        )}
      </SettingsCard>
      <SettingsCard title="Where each page sits">
        <p className="text-body text-muted">
          Pages for tools you have switched off keep their place for when you switch them on.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {navigationPageKeys.map((page) => (
            <FormField
              key={page}
              id={pageBox(page)}
              label={pageLabel(page)}
              error={form.errorFor(pageBox(page))}
            >
              <Select
                name={pageBox(page)}
                value={draft.pages[page]}
                onChange={(event) => {
                  const section = event.target.value;
                  change((current) => ({
                    ...current,
                    pages: { ...current.pages, [page]: section },
                  }));
                }}
              >
                {draft.sections.map((section) => (
                  <option key={section.key} value={section.key}>
                    {sectionName(section)}
                  </option>
                ))}
              </Select>
            </FormField>
          ))}
        </div>
      </SettingsCard>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save menu
        </Button>
        <Button
          type="button"
          onClick={() => {
            change(() =>
              draftOf({
                sections: Object.keys(defaultSections).map((key) => ({ key, name: null })),
                pages: navigationPageKeys.map((page) => ({
                  page,
                  section: navigationPages[page],
                })),
              }),
            );
          }}
        >
          Go back to the shipped menu
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done && 'Menu saved.'}
        </p>
      </div>
    </form>
  );
}

function Menu() {
  const { state, retry } = useLoad(loadNavigation);
  return (
    <WhenLoaded state={state} label="Loading the menu" retry={retry}>
      {(layout) => <MenuForm initial={layout} />}
    </WhenLoaded>
  );
}

/** How the funder's console menu is grouped. */
export default function MenuPage() {
  return (
    <SettingsFrame title="Menu">
      <Menu />
    </SettingsFrame>
  );
}
