// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DateField,
  FormDialog,
  useNavigate,
  useStepUp,
  useSubmit,
  useTenantToday,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { startClaim } from '../loaders.ts';
import { claimPath } from '../paths.ts';
import {} from '../words.ts';

/** Starts a claim with every gift that is ready, and opens it. */
export function StartDialog({ onClose }: { onClose: () => void }) {
  const today = useTenantToday();
  const navigate = useNavigate();
  const step = useStepUp();
  const [toOn, setToOn] = useState<string | null>(today);
  const form = useSubmit(['toOn'], async () => {
    const claim = await step.run(() => startClaim(toOn ?? ''));
    if (claim !== null) navigate(claimPath(claim.id));
  });
  return (
    <>
      <FormDialog
        title="Start a claim"
        description="It gathers every gift that is ready, for you to check. Nothing goes to HMRC from here."
        submit="Start claim"
        form={form}
        onClose={onClose}
        paused={step.asking}
      >
        <DateField
          form={form}
          id="toOn"
          label="Claim on gifts up to"
          value={toOn}
          onChange={setToOn}
        />
      </FormDialog>
      {step.dialog}
    </>
  );
}
