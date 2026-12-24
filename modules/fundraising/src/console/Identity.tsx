// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who a donor is and where they live, as HMRC needs to know them. The same
// boxes fill in a new declaration and put one right.

import { Checkbox, TextField } from '@pixel-scientists/ui';
import type { UseSubmit } from '@pixel-scientists/ui';

import type { DeclarationChange } from '../contracts/index.ts';

export type Identity = Omit<DeclarationChange, 'confirmedOn'>;

export const IDENTITY_FIELDS = ['title', 'firstName', 'lastName', 'house', 'address', 'postcode'];

export const noIdentity: Identity = {
  title: '',
  firstName: '',
  lastName: '',
  house: '',
  address: '',
  postcode: null,
  overseas: false,
};

/** What the form sends: no postcode for a home abroad, whatever was typed before the box was ticked. */
export const identityOf = (typed: Identity): Identity => ({
  ...typed,
  postcode: typed.overseas ? null : (typed.postcode ?? ''),
});

export function IdentityFields({
  form,
  value,
  onChange,
}: {
  form: Pick<UseSubmit, 'errorFor'>;
  value: Identity;
  onChange: (value: Identity) => void;
}) {
  const set = (change: Partial<Identity>) => {
    onChange({ ...value, ...change });
  };
  return (
    <>
      <TextField
        form={form}
        id="title"
        label="Title"
        optional
        className="max-w-32"
        value={value.title}
        onChange={(title) => {
          set({ title });
        }}
      />
      <TextField
        form={form}
        id="firstName"
        label="First name"
        value={value.firstName}
        onChange={(firstName) => {
          set({ firstName });
        }}
      />
      <TextField
        form={form}
        id="lastName"
        label="Last name"
        value={value.lastName}
        onChange={(lastName) => {
          set({ lastName });
        }}
      />
      <TextField
        form={form}
        id="house"
        label="House name or number"
        hint="Their home, not where they work. HMRC matches a donor by this and the postcode."
        className="max-w-64"
        value={value.house}
        onChange={(house) => {
          set({ house });
        }}
      />
      <TextField
        form={form}
        id="address"
        label="Rest of the address"
        optional
        value={value.address}
        onChange={(address) => {
          set({ address });
        }}
      />
      <div>
        <Checkbox
          id="overseas"
          label="Their home is outside the United Kingdom, or in the Channel Islands or the Isle of Man"
          checked={value.overseas}
          onCheckedChange={(overseas) => {
            set({ overseas });
          }}
        />
      </div>
      {!value.overseas && (
        <TextField
          form={form}
          id="postcode"
          label="Postcode"
          className="max-w-40"
          value={value.postcode ?? ''}
          onChange={(postcode) => {
            set({ postcode });
          }}
        />
      )}
    </>
  );
}
