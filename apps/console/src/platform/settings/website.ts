// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The origin of what someone typed or pasted for their website, such as
 * `https://www.example.org` for `www.example.org/apply?x=1`. Text that is not
 * a web address, and one that says http, comes back as typed, so the
 * contract's check refuses it in its own words.
 */
export function websiteOrigin(typed: string): string {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return text;
  }
  const plain = url.protocol === 'https:' && url.username === '' && url.password === '';
  return plain ? url.origin : text;
}
