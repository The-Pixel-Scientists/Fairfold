// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own CSS for its portal (ADR 0046, option 5): the limits, the
// parts of a page its rules can name, the console's routes and the two
// public ones the portal reads. The server takes out what a funder's
// stylesheet may not do and says what it took. What is taken out is worked
// out afresh on each answer, and the stylesheet stays as the funder wrote it.

import { z } from 'zod';

import { defineRoute } from '../../api/route.ts';
import { idSchema } from '../../id.ts';
import { messages } from '../messages.ts';
import { slugSchema } from '../tenant.ts';
import { utf8Length } from './token-stylesheet.ts';

/** 64 KB, as UTF-8. */
export const PORTAL_CSS_MAX_BYTES = 65_536;

/**
 * The parts of a portal page a rule can name, as `[data-part='button']`.
 * These names stay from release to release; class names do not. A page's own
 * elements, such as `h1` and `a`, can be named as well.
 */
export const portalParts = {
  page: 'The whole page, from the header to the footer',
  header: 'The bar at the top',
  logo: "The funder's logo, or its name when it has none",
  main: 'Everything between the header and the footer',
  footer: 'The bar at the bottom, with the light and dark switch',
  column: "The column that holds a page's content",
  intro: 'The heading and the first sentences of a page',
  breadcrumbs: 'The links above the heading that lead back',
  panel: 'A box around one subject',
  notice: 'A message on the page. data-tone says its kind, such as warning',
  tag: 'A short status, such as Submitted. data-tone says its kind',
  button:
    'A button, or a link that looks like one. data-variant is primary, secondary, danger or quiet',
  field: 'A question: its label, hint, any error and the answer',
  'field-label': "A question's label",
  'field-hint': 'The help under a label',
  'field-error': 'What to put right in an answer',
  control: 'The box or list a person answers in',
  choices: 'A question answered by choosing: its options with their buttons or boxes',
  tasks: 'A list of things to do, each with its status',
  summary: 'A list of facts or answers, each with its name',
  progress: 'How far through the sections a person is',
  meter: 'A bar that shows a share, such as money spent',
  figures: 'A row of headline figures',
  table: 'A table',
  empty: 'What a list says when there is nothing in it',
  errors: 'The box that lists every problem on a form',
  dialog: 'A box that opens over the page',
} as const;

export type PortalPart = keyof typeof portalParts;

/** Why something was taken out of a stylesheet, in the words the console shows. */
export const portalCssRemovals = {
  import: 'A stylesheet here cannot load another one.',
  font: 'A stylesheet here cannot load a font.',
  address: 'Nothing here can load from an address, including pictures.',
  at_rule: 'Only @media, @supports, @container, @layer and @keyframes rules are kept.',
  function: 'This function is not one that portal stylesheets can use.',
  script: 'This once let a stylesheet run code.',
  unreadable: 'This could not be read as CSS.',
} as const;

export type PortalCssRemoval = keyof typeof portalCssRemovals;

/** What still works but may not last or may not suit everyone. Nothing is taken out for these. */
export const portalCssAdvice = {
  class:
    'Class names change from release to release, so this rule may stop working. Name a part of the page instead.',
  part: 'No page has a part of this name, so this rule does nothing.',
  focus:
    'This may hide where someone using a keyboard is on the page. Give the focused element another clear outline.',
} as const;

export type PortalCssAdvice = keyof typeof portalCssAdvice;

const finding = <const T extends readonly [string, ...string[]]>(reasons: T) =>
  z.strictObject({
    line: z.int().min(1),
    /** The start of the text it is about. */
    text: z.string().max(120),
    reason: z.enum(reasons),
  });

type Names<T> = [keyof T & string, ...(keyof T & string)[]];

/** The most findings of each kind one answer lists. The counts are of all of them. */
export const MAX_PORTAL_CSS_FINDINGS = 50;

/** What the check of one stylesheet found. */
export const portalCssReportSchema = z.strictObject({
  removed: z
    .array(finding(Object.keys(portalCssRemovals) as Names<typeof portalCssRemovals>))
    .max(MAX_PORTAL_CSS_FINDINGS),
  removedCount: z.int().min(0),
  advice: z
    .array(finding(Object.keys(portalCssAdvice) as Names<typeof portalCssAdvice>))
    .max(MAX_PORTAL_CSS_FINDINGS),
  adviceCount: z.int().min(0),
});

export type PortalCssReport = z.infer<typeof portalCssReportSchema>;

const sheet = {
  /** As the funder uploaded it, comments and all. */
  css: z.string(),
  report: portalCssReportSchema,
  at: z.iso.datetime(),
  /** The name of the member who did it, or null once it is not known. */
  by: z.string().nullable(),
};

export const portalCssSettingsSchema = z.strictObject({
  /** Whether this install lets funders use their own CSS, which its operator decides. */
  allowed: z.boolean(),
  /** What the portal uses now, or null. */
  live: z.strictObject(sheet).nullable(),
  /** What only the preview link shows, or null. */
  draft: z
    .strictObject({
      ...sheet,
      /** Part of the preview link, and new with each draft. */
      id: idSchema,
      /** The portal's address with the draft on it. Anyone who has the link can look. */
      preview: z.url(),
    })
    .nullable(),
  /** When either last changed (ADR 0089), null until one is saved. Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().nullable().optional(),
});

/** What a preview link carries: the draft's id, which nothing but the link gives away. */
export const PORTAL_CSS_DRAFT_PARAMETER = 'draft-look';

/** The preview link of one draft. */
export const portalCssPreviewLink = (portalOrigin: string, slug: string, draftId: string): string =>
  `${portalOrigin}/${encodeURIComponent(slug)}/?${PORTAL_CSS_DRAFT_PARAMETER}=${encodeURIComponent(draftId)}`;

export type PortalCssSettings = z.infer<typeof portalCssSettingsSchema>;

export const portalCssDraftSchema = z.strictObject({
  css: z
    .string()
    .max(PORTAL_CSS_MAX_BYTES, { error: messages.portalCssTooLarge })
    .refine((css) => utf8Length(css, PORTAL_CSS_MAX_BYTES) <= PORTAL_CSS_MAX_BYTES, {
      error: messages.portalCssTooLarge,
    })
    .refine((css) => css.trim() !== '' && !css.includes('\0'), {
      error: messages.portalCssEmpty,
    }),
});

export const portalCssPublicationSchema = z.strictObject({
  /** The draft the person looked at, so a newer one is never published unseen. */
  draft: idSchema,
  /** The funder answers for its portal's accessibility from now on. */
  accessibility: z.literal(true, { error: messages.portalCssAccessibility }),
});

const manage = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.settings.manage',
  scope: 'tenant',
} as const;

export const getPortalCss = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/settings/portal-css',
  summary: "Read the tenant's own CSS for its portal, the draft and what each check found",
  responses: { 200: portalCssSettingsSchema },
});

export const savePortalCssDraft = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/settings/portal-css/draft',
  summary: 'Save CSS for the portal as a draft that only its preview link shows',
  body: portalCssDraftSchema,
  responses: { 200: portalCssSettingsSchema },
});

export const removePortalCssDraft = defineRoute({
  ...manage,
  method: 'DELETE',
  path: '/console/settings/portal-css/draft',
  summary: 'Remove the draft CSS for the portal',
  responses: { 200: portalCssSettingsSchema },
});

export const publishPortalCss = defineRoute({
  ...manage,
  method: 'PUT',
  path: '/console/settings/portal-css',
  summary: "Use the draft CSS on the portal, taking on the portal's accessibility",
  body: portalCssPublicationSchema,
  responses: { 200: portalCssSettingsSchema },
});

export const removePortalCss = defineRoute({
  ...manage,
  method: 'DELETE',
  path: '/console/settings/portal-css',
  summary: "Stop using the tenant's own CSS on its portal",
  responses: { 200: portalCssSettingsSchema },
});

const publicCss = {
  audience: 'public',
  module: 'platform',
  permission: null,
  scope: null,
  method: 'GET',
} as const;

export const getPublicPortalCss = defineRoute({
  ...publicCss,
  path: '/public/tenants/:slug/portal.css',
  summary: "Read an active tenant's own CSS for its portal",
  params: z.strictObject({ slug: slugSchema }),
  responses: { 200: { raw: ['text/css'] } },
});

export const getPublicPortalCssDraft = defineRoute({
  ...publicCss,
  path: '/public/tenants/:slug/portal-css-drafts/:draftId',
  summary: "Read a draft of an active tenant's CSS for its portal, by its preview link",
  params: z.strictObject({ slug: slugSchema, draftId: idSchema }),
  responses: { 200: { raw: ['text/css'] } },
});

export const portalCssRoutes = {
  getPortalCss,
  savePortalCssDraft,
  removePortalCssDraft,
  publishPortalCss,
  removePortalCss,
} as const;

/** The routes with no permission here, for the API's checks and review. */
export const publicPortalCssRoutes = { getPublicPortalCss, getPublicPortalCssDraft } as const;
