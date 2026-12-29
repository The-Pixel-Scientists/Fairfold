// SPDX-License-Identifier: AGPL-3.0-or-later

import { Checkbox, FormField, Input } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';

import { paymentServiceKeys } from '../../contracts/index.ts';
import type { PaymentService, PaymentSourceKey } from '../../contracts/index.ts';

/** The key a service gives out. It is typed once and never shown again. */
export function KeyFields({
  kind,
  value,
  onChange,
  form,
  asksPractice,
}: {
  kind: PaymentService;
  value: PaymentSourceKey;
  onChange: (value: PaymentSourceKey) => void;
  form: Pick<UseSubmit, 'errorFor'>;
  /** Whether to ask if it is for practice, where the key does not say. */
  asksPractice: boolean;
}) {
  const words = paymentServiceKeys[kind];
  return (
    <>
      <p className="max-w-prose text-body text-ink">{words.help}</p>
      {words.accountName !== null && (
        <FormField id="accountName" label={words.accountName} error={form.errorFor('accountName')}>
          <Input
            value={value.accountName ?? ''}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              onChange({ ...value, accountName: event.currentTarget.value });
            }}
          />
        </FormField>
      )}
      <FormField
        id="secret"
        label={words.secret}
        hint="It is kept encrypted and never shown again."
        error={form.errorFor('secret')}
      >
        <Input
          type="password"
          value={value.secret}
          autoComplete="off"
          onChange={(event) => {
            onChange({ ...value, secret: event.currentTarget.value });
          }}
        />
      </FormField>
      {asksPractice && words.practice === null && (
        <div>
          <Checkbox
            id="practice"
            label="This is a sandbox account, for practice"
            checked={value.practice}
            onCheckedChange={(practice) => {
              onChange({ ...value, practice });
            }}
          />
        </div>
      )}
    </>
  );
}
