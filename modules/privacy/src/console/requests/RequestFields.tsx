// SPDX-License-Identifier: AGPL-3.0-or-later

import { FormField, Select, Textarea } from '@pixel-scientists/ui';

import { loggedChannels } from '../../contracts/index.ts';
import type { RightsRequestUpdate } from '../../contracts/index.ts';
import { Options } from '../parts.tsx';
import { channelWords, identityWords, kindWords } from '../words.ts';

export const REQUEST_FIELDS = ['kind', 'channel', 'identityCheck', 'summary'] as const;

/** Only the person can send a request from the portal, so nobody logs one as from there. */
const loggedWords = Object.fromEntries(
  loggedChannels.map((channel) => [channel, channelWords[channel]]),
);

interface Props {
  errorFor: (field: string) => string | undefined;
  initial?: RightsRequestUpdate;
}

/** The fields a request keeps once it is logged. No identity evidence is asked for: only where the check is. */
export function RequestFields({ errorFor, initial }: Props) {
  return (
    <>
      <FormField label="Kind of request" id="kind" error={errorFor('kind')}>
        <Select name="kind" defaultValue={initial?.kind ?? 'access'}>
          <Options words={kindWords} />
        </Select>
      </FormField>
      {initial?.channel === 'portal' ? (
        <input type="hidden" name="channel" value="portal" />
      ) : (
        <FormField label="How it arrived" id="channel" error={errorFor('channel')}>
          <Select name="channel" defaultValue={initial?.channel ?? 'email'}>
            <Options words={loggedWords} />
          </Select>
        </FormField>
      )}
      <FormField
        label="Identity check"
        id="identityCheck"
        hint="Say where the check is. Do not record the proof itself."
        error={errorFor('identityCheck')}
      >
        <Select name="identityCheck" defaultValue={initial?.identityCheck ?? 'not_started'}>
          <Options words={identityWords} />
        </Select>
      </FormField>
      {initial?.channel === 'portal' ? (
        <p className="text-body text-muted">
          What they wrote stays as they wrote it. If you change the kind of request, they get a
          message that says so.
        </p>
      ) : (
        <FormField
          label="Summary"
          id="summary"
          hint="What the person asked for, in a few lines."
          error={errorFor('summary')}
        >
          <Textarea name="summary" defaultValue={initial?.summary ?? ''} />
        </FormField>
      )}
    </>
  );
}
