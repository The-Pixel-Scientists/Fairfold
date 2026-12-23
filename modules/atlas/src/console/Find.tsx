// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, FormField, Input } from '@pixel-scientists/ui';
import { useState } from 'react';

/** A search that runs when it is sent, as every one reads the server. */
export function Find({
  label,
  hint,
  onFind,
}: {
  label: string;
  hint?: string;
  onFind: (words: string) => void;
}) {
  const [words, setWords] = useState('');
  return (
    <form
      role="search"
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onFind(words.trim());
      }}
    >
      <FormField id="find" label={label} hint={hint} className="min-w-0 basis-72">
        <Input
          type="search"
          value={words}
          maxLength={100}
          autoComplete="off"
          onChange={(event) => {
            const { value } = event.currentTarget;
            setWords(value);
            if (value === '') onFind('');
          }}
        />
      </FormField>
      <Button type="submit">Search</Button>
    </form>
  );
}
