// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { Button, Link, useNavigate } from '@pixel-scientists/ui';
import { useState } from 'react';

import { listLegalHolds } from '../../contracts/index.ts';
import { useRead } from '../hooks.ts';
import { viewPath } from '../paths.ts';
import { holdReasonWords } from '../words.ts';
import { HoldDialog } from './HoldDialog.tsx';

const loadHolds = (personId: string) =>
  call(listLegalHolds, { query: { personId, state: 'open' } }).then(({ holds }) => holds);

/** Whether a request's person is on hold, for a member who may manage holds: the open holds, or a way to place one. */
export function PersonHold({ personId, name }: { personId: string; name: string | null }) {
  const { state } = useRead(loadHolds, personId);
  const navigate = useNavigate();
  const [placing, setPlacing] = useState(false);
  if (state.status === 'loading') return 'Checking';
  if (state.status !== 'ready') return 'Could not be read';
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {state.value.length === 0 && <span>None</span>}
      {state.value.map((hold) => (
        <Link key={hold.id} to={viewPath('hold', hold.id)} className="underline">
          {holdReasonWords[hold.reason]}
        </Link>
      ))}
      <Button
        onClick={() => {
          setPlacing(true);
        }}
      >
        Place hold
      </Button>
      <HoldDialog
        open={placing}
        onClose={() => {
          setPlacing(false);
        }}
        person={{ id: personId, label: name ?? 'Name not on record' }}
        onSaved={(hold) => {
          navigate(viewPath('hold', hold.id));
        }}
      />
    </span>
  );
}
