// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';

import { Button } from './Button.tsx';

export interface CopyButtonProps {
  /** What it copies, as the end of "Copy …": `embed code`. */
  what: string;
  value: string;
}

/** A button that copies a value shown beside it, says so, and says what to do if the browser refuses. */
export function CopyButton({ what, value }: CopyButtonProps) {
  const [message, setMessage] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copied');
    } catch {
      setMessage('Could not copy. Select the text and copy it.');
    }
  }

  return (
    <>
      <Button
        aria-label={`Copy ${what}`}
        onClick={() => {
          void copy();
        }}
      >
        Copy
      </Button>
      <span role="status" className="text-body font-medium text-success">
        {message}
      </span>
    </>
  );
}
