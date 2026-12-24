// SPDX-License-Identifier: AGPL-3.0-or-later

/** The longest label a search result may have. */
export const SEARCH_LABEL_MAX_CHARACTERS = 200;

/** A label cut to the contract's limit, ending in an ellipsis and never half a character. */
export function clipLabel(label: string, max: number = SEARCH_LABEL_MAX_CHARACTERS): string {
  if (label.length <= max) return label;
  const cut = label.slice(0, max - 1);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}
