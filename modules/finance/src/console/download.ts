// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Offers text to the browser to save as a file. The text stays in memory and
 * goes nowhere else, so the page needs no new content security policy source.
 */
export function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
