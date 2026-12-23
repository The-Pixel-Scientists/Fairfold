// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The file a funder starts its portal stylesheet from (ADR 0046), and a
// chosen file read as text. The server does the checking, so what it took out
// is what the console shows.

import {
  PORTAL_CSS_MAX_BYTES,
  portalCssAdvice,
  portalCssRemovals,
  portalParts,
} from '@pixel-scientists/domain/platform/settings';
import type { PortalCssReport } from '@pixel-scientists/domain/platform/settings';
import { messages } from '@pixel-scientists/domain/platform';

import { stylesheetMessage } from './stylesheet.ts';

export const portalCssFileName = (slug: string, which: 'portal' | 'portal-draft' = 'portal') =>
  `${slug}-${which}.css`;

/** A comment cannot hold its own end, whatever the funder is called. */
const inComment = (text: string) => text.replaceAll('*/', '* /');

/** A stylesheet that changes nothing until it is edited: what can be named, and an example to start from. */
export function starterPortalCss(tenantName: string): string {
  const parts = Object.entries(portalParts).map(
    ([name, meaning]) => `   ${`[data-part='${name}']`.padEnd(30)}${meaning}`,
  );
  return `/* The portal's own stylesheet for ${inComment(tenantName)}.

   It applies to the pages where people look for grants, apply, answer forms
   and report. It is never on the pages for signing in, keeping an account
   safe, agreeing to something or choosing how to be contacted.

   Name the parts of a page like this. Their names stay from release to
   release. Class names change, so leave them alone.

${parts.join('\n')}

   Use the colours, corners and sizes from your look by name, such as
   var(--color-accent), so both the light and the dark scheme work.

   Not allowed: @import, @font-face, url() and anything else that loads from
   an address. The check takes those out and says so. */

/* An example. Take it out of its comment to try it.

[data-part='header'] {
  border-block-end: 4px solid var(--color-accent);
}

[data-part='intro'] h1 {
  letter-spacing: 0;
}

@media (min-width: 60rem) {
  [data-part='column'] {
    max-width: 48rem;
  }
}

*/
`;
}

export type PortalCssRead = { css: string; problem?: never } | { css?: never; problem: string };

/** Reads a chosen file, or says in words why it cannot be used. */
export async function readPortalCss(file: File): Promise<PortalCssRead> {
  if (!/\.css$/i.test(file.name)) return { problem: stylesheetMessage.notCss };
  // Over the limit, so the file is never read into memory.
  if (file.size > PORTAL_CSS_MAX_BYTES) return { problem: messages.portalCssTooLarge };
  try {
    const css = await file.text();
    return css.trim() === '' ? { problem: messages.portalCssEmpty } : { css };
  } catch {
    return { problem: stylesheetMessage.unreadable };
  }
}

export interface FindingRow {
  readonly line: number;
  readonly text: string;
  readonly words: string;
}

/** What the check took out, and what it only advises on, in the words the console shows. */
export const findingRows = (
  report: PortalCssReport,
): { readonly removed: readonly FindingRow[]; readonly advice: readonly FindingRow[] } => ({
  removed: report.removed.map(({ line, text, reason }) => ({
    line,
    text,
    words: portalCssRemovals[reason],
  })),
  advice: report.advice.map(({ line, text, reason }) => ({
    line,
    text,
    words: portalCssAdvice[reason],
  })),
});
