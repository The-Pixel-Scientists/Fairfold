// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The code staff paste into their own website (ADR 0035): the frame, and the
// script that fits it to the form.

import type { FormEmbed } from '../../contracts/index.ts';

/** The frame's height until the script fits it, and for good where a website takes no scripts. */
export const FRAME_HEIGHT = { initial: 800, min: 300, max: 5000 } as const;

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
};
const inAttribute = (text: string): string =>
  text.replace(/[&"<>]/g, (character) => ESCAPES[character] ?? character);

export interface EmbedCodeOptions {
  /** Read out by a screen reader when it reaches the frame. */
  title: string;
  height: number;
  /** Whether to add the script that fits the frame to the form. */
  fits: boolean;
}

export function embedCode(
  { address, script }: Pick<FormEmbed, 'address' | 'script'>,
  { title, height, fits }: EmbedCodeOptions,
): string {
  const frame =
    `<iframe src="${inAttribute(address)}" title="${inAttribute(title)}" ` +
    `height="${String(height)}" style="width: 100%; border: 0"></iframe>`;
  return fits ? `${frame}\n<script src="${inAttribute(script)}" async></script>` : frame;
}
