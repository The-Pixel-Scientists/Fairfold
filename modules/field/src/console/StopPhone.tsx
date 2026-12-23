// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Dialog, useSubmit } from '@pixel-scientists/ui';

import type { Device } from '../contracts/index.ts';
import { counted } from './words.ts';

/** Asks before a phone is stopped, and says plainly what that cannot do. */
export function StopPhone({
  device,
  stop,
  onClose,
}: {
  device: Device;
  /** Stops it and reloads the page. */
  stop: () => Promise<void>;
  onClose: () => void;
}) {
  const form = useSubmit([], stop);
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={`Stop ${device.name}?`}
      description="It can take nothing out and send nothing back. Everything on it is deleted, work that was not sent included."
      actions={
        <>
          <Button data-autofocus onClick={onClose}>
            Leave it in use
          </Button>
          <Button
            type="submit"
            form="stop-phone"
            variant="danger"
            aria-disabled={form.pending || undefined}
          >
            Stop this phone
          </Button>
        </>
      }
    >
      <form id="stop-phone" noValidate onSubmit={form.onSubmit} className="flex flex-col gap-3">
        <p className="text-body text-ink">
          <strong className="font-semibold">A phone with no signal cannot be reached.</strong> It
          deletes what it holds the next time it is online with its member signed in. Until then its
          passcode protects it.
          {device.recordsOut > 0 &&
            ` ${counted(device.recordsOut, 'record is', 'records are')} out on it now.`}
        </p>
        {form.errors[0] !== undefined && (
          <p role="alert" className="text-body font-medium text-danger">
            {form.errors[0].message}
          </p>
        )}
      </form>
    </Dialog>
  );
}
