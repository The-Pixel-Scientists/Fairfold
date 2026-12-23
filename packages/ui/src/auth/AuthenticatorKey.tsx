// SPDX-License-Identifier: AGPL-3.0-or-later

import { QrCode } from '../QrCode.tsx';

export interface AuthenticatorKeyProps {
  /** The key to type into an authenticator app. */
  secret: string;
  /** The `otpauth://` address that carries the key, for the QR code and the link. */
  uri: string;
}

/** Only an authenticator address becomes a link or a QR code, whatever the API sent. */
const AUTHENTICATOR_URI = /^otpauth:\/\/totp\/[^\s]+$/;

/**
 * The set-up key for an authenticator app: a QR code to scan from another
 * device, the key as text to type, and a link that opens the app on this
 * device.
 */
export function AuthenticatorKey({ secret, uri }: AuthenticatorKeyProps) {
  const grouped = secret.replace(/(.{4})(?=.)/g, '$1 ');
  const valid = AUTHENTICATOR_URI.test(uri);

  return (
    <div className="flex flex-col gap-2 rounded-md border border-divider bg-sunken p-3">
      {valid && (
        <>
          <p className="text-body text-ink">
            Scan this with your authenticator app, or type the key below.
          </p>
          <QrCode
            value={uri}
            label="QR code of the set-up key, to scan with your authenticator app"
            className="h-48 w-48 max-w-full"
          />
        </>
      )}
      <p className="text-body font-medium text-ink">Set-up key</p>
      <p className="font-mono text-lg break-all text-ink select-all">{grouped}</p>
      {valid && (
        <p className="text-body">
          <a href={uri}>Open in your authenticator app</a> if it is on this device.
        </p>
      )}
    </div>
  );
}
