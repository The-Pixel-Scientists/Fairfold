// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helper: a stand-in for the XMLHttpRequest a file upload goes through,
// which is answered at once. Not part of the app.

import { vi } from 'vitest';

import type { Reply } from './api.ts';

/** Answers each upload with what `reply` gives for its URL. Returns the uploads sent. */
export function stubUploads(reply: (url: string) => Reply) {
  const sent: { url: string; file: File }[] = [];
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      status = 0;
      responseText = '';
      responseURL = '';
      url = '';
      readonly upload = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open(_method: string, url: string) {
        this.url = url;
      }
      setRequestHeader() {
        return undefined;
      }
      abort() {
        this.onabort?.();
      }
      send(file: File) {
        sent.push({ url: this.url, file });
        const { status, body } = reply(this.url);
        this.status = status;
        this.responseText = JSON.stringify(body);
        this.responseURL = `${window.location.origin}${this.url}`;
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  return sent;
}
