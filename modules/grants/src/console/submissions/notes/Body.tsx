// SPDX-License-Identifier: AGPL-3.0-or-later

import { LongText } from '@pixel-scientists/ui';

/**
 * A body as written: text only, never HTML or Markdown, wrapped at any width,
 * with no links made. A long one shows its first lines, with "Show all".
 */
export function Body({ text, label }: { text: string; label?: string }) {
  return (
    <LongText lines={8} label={label} className="text-body text-ink">
      {text}
    </LongText>
  );
}
