// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pressing the button again after an answer was lost sends the same request,
// so nothing is recorded twice. A change to what is sent makes it a new one.

import { useRef } from 'react';

/** Answers with one key for as long as what is sent stays the same. */
export function useRequestKey(): (body: unknown) => { readonly idempotencyKey: string } {
  const last = useRef({ sent: '', key: '' });
  return (body) => {
    const sent = JSON.stringify(body);
    if (last.current.sent !== sent) last.current = { sent, key: crypto.randomUUID() };
    return { idempotencyKey: last.current.key };
  };
}
