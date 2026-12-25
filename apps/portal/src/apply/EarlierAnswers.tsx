// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The offer to copy answers from an earlier application, on the page of one
// being written. It is only a shorter way to answer, so it is left out where
// there is nothing to copy from, or the list cannot be read.

import { listApplications } from '@pixel-scientists/grants/contracts';
import type { Application } from '@pixel-scientists/grants/contracts';
import { Link, buttonLook } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { copyAnswersPath } from '../paths.ts';
import { earlierOf, takesAnswers } from './earlier.ts';
import { Block } from './parts.tsx';

export function EarlierAnswers({ application }: { application: Application }) {
  const offered = takesAnswers(application);
  const load = useCallback(async () => {
    if (!offered) return [];
    try {
      return (await callApi(listApplications, {})).applications;
    } catch {
      return [];
    }
  }, [offered]);
  const { read } = useRead(load);
  if (read.status !== 'ready' || earlierOf(application, read.data).length === 0) return null;
  return (
    <Block title="Answers you have given before">
      <p className="max-w-prose text-body text-ink">
        You can copy answers from another of your applications, where this one asks the same
        questions. We never replace an answer you have given here.
      </p>
      <div>
        <Link to={copyAnswersPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Copy answers from another application
        </Link>
      </div>
    </Block>
  );
}
