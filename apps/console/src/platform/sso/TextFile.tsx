// SPDX-License-Identifier: AGPL-3.0-or-later

import { Input } from '@pixel-scientists/ui';
import { useState } from 'react';

/** Reads a chosen file as text in the browser. Nothing is uploaded. */
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(new Error('The file could not be read.'));
    };
    reader.readAsText(file);
  });
}

/**
 * A file to choose instead of pasting its text into the field above. It has
 * its own id, label and description, so it stands outside that field.
 */
export function TextFile({
  id,
  what,
  accept,
  kilobytes,
  onText,
}: {
  id: string;
  /** What the file holds, as the label says it: `certificate`. */
  what: string;
  accept: readonly string[];
  /** The largest file taken. */
  kilobytes: number;
  onText: (text: string) => void;
}) {
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const kinds = `${accept.slice(0, -1).join(', ')}${accept.length > 1 ? ' or ' : ''}${accept.at(-1) ?? ''}`;
  return (
    <div className="flex flex-col gap-field-gap">
      <label htmlFor={id} className="text-body font-medium text-ink">
        Or choose a {what} file
      </label>
      <p id={`${id}-hint`} className="text-body text-muted">
        A {kinds} file under {kilobytes} KB. It is read in your browser and not uploaded.
      </p>
      {problem !== undefined && (
        <p id={`${id}-error`} role="alert" className="text-body font-medium text-danger">
          <span className="sr-only">Error:</span> {problem}
        </p>
      )}
      <Input
        type="file"
        id={id}
        aria-describedby={problem === undefined ? `${id}-hint` : `${id}-hint ${id}-error`}
        aria-invalid={problem === undefined ? undefined : true}
        accept={accept.join(',')}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          setProblem(undefined);
          if (file === undefined) return;
          if (file.size > kilobytes * 1024) {
            setProblem(`Choose a ${what} file under ${String(kilobytes)} KB.`);
            return;
          }
          readText(file).then(onText, () => {
            setProblem(`The file could not be read. Paste the ${what} instead.`);
          });
        }}
      />
    </div>
  );
}
