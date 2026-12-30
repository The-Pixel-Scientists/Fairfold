// SPDX-License-Identifier: AGPL-3.0-or-later

import { splitName } from '@pixel-scientists/domain/platform';
import {
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  Link,
  Notice,
  PageHeader,
  Panel,
  PartyField,
  RadioGroup,
  refuse,
  TextField,
  useCan,
  useLoad,
  useLocation,
  useNavigate,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { FoundParty } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  declarationWayLabels,
  declarationWays,
  fundraisingMessages,
  giftAidWording,
} from '../contracts/index.ts';
import type { DeclarationWay } from '../contracts/index.ts';
import { IDENTITY_FIELDS, IdentityFields, identityOf, noIdentity } from './Identity.tsx';
import { idFrom, loadDeclarationForm, loadUndeclared, saveDeclaration } from './loaders.ts';
import { FundraisingScreen, ReadOnly } from './parts.tsx';
import { FUNDRAISING_PATH, GIFT_AID_PATH, settingsForDeclaration, supporterPath } from './paths.ts';
import { formatDate, money } from './words.ts';

const TITLE = 'Record a declaration';

/** Four years before a day, the furthest back a declaration reaches. */
const fourYearsBefore = (day: string): string => {
  const [year = '', month = '', on = ''] = day.split('-');
  // A leap day four years before one is one, except across 2100, which has none.
  return `${String(Number(year) - 4)}-${month}-${month === '02' && on === '29' ? '28' : on}`;
};

/** The one gift a declaration covers, from the donor's own that have none. */
function GiftField({
  donorId,
  ...field
}: {
  form: Parameters<typeof ChoiceField>[0]['form'];
  donorId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { state } = useLoad(loadUndeclared, donorId);
  const gifts = state.status === 'ready' ? state.value : [];
  return (
    <ChoiceField
      {...field}
      id="giftId"
      label="Gift"
      hint={
        donorId === ''
          ? 'Choose the donor first.'
          : 'Their gifts that have no declaration, latest first.'
      }
      options={gifts.map((gift) => ({
        value: gift.id,
        label: `${money(gift.amountMinor, gift.currency)} on ${formatDate(gift.receivedOn)}`,
      }))}
      none="Choose a gift"
    />
  );
}

function DeclarationForm({
  loaded,
  startGiftId,
}: {
  loaded: Awaited<ReturnType<typeof loadDeclarationForm>>;
  /** The gift the form was opened from, or nothing. */
  startGiftId: string;
}) {
  const today = useTenantToday();
  const [donor, setDonor] = useState<FoundParty | null>(loaded.donor);
  const { charityName, wordingOne, wordingAll } = loaded.settings.giftAid;
  const navigate = useNavigate();
  const [way, setWay] = useState<DeclarationWay>('paper');
  const [givenOn, setGivenOn] = useState<string | null>(today);
  const [covers, setCovers] = useState<'all' | 'one'>(startGiftId === '' ? 'all' : 'one');
  const [fromOn, setFromOn] = useState<string | null>(fourYearsBefore(today));
  const [giftId, setGiftId] = useState(startGiftId);
  const [identity, setIdentity] = useState({
    ...noIdentity,
    ...(donor === null ? {} : splitName(donor.name)),
  });
  const [confirmedOn, setConfirmedOn] = useState<string | null>(null);
  const shipped = giftAidWording(covers === 'one' ? wordingOne : wordingAll, charityName);
  const [ownWording, setOwnWording] = useState<string | null>(null);

  const form = useSubmit(
    ['donorId', 'way', 'givenOn', 'confirmedOn', 'fromOn', 'giftId', ...IDENTITY_FIELDS, 'wording'],
    async () => {
      if (donor === null) return refuse('donorId', fundraisingMessages.donor);
      if (covers === 'one' && giftId === '') refuse('giftId', fundraisingMessages.coveredGift);
      await saveDeclaration({
        donorId: donor.id,
        way,
        givenOn: givenOn ?? '',
        giftId: covers === 'one' ? giftId : null,
        fromOn: covers === 'one' ? null : (fromOn ?? ''),
        wording: ownWording ?? shipped,
        ...identityOf(identity),
        confirmedOn: way === 'spoken' ? confirmedOn : null,
      });
      navigate(supporterPath(donor.id));
    },
  );

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Who gave it, and when">
        <div className="flex flex-col gap-5">
          <PartyField
            id="donorId"
            label="Donor"
            hint="Only a person can make one, about their own money."
            kinds={['party.person']}
            party={donor}
            onChange={(party) => {
              setDonor(party);
              setGiftId('');
              // Another donor has another name and home.
              setIdentity({ ...noIdentity, ...(party === null ? {} : splitName(party.name)) });
            }}
            error={form.errorFor('donorId')}
          />
          <ChoiceField
            form={form}
            id="way"
            label="How it was given"
            value={way}
            onChange={(value) => {
              setWay(value as DeclarationWay);
            }}
            options={declarationWays.map((each) => ({
              value: each,
              label: declarationWayLabels[each],
            }))}
          />
          <DateField
            form={form}
            id="givenOn"
            label="Given on"
            value={givenOn}
            onChange={(value) => {
              // The first day moves with it until someone sets their own.
              if (givenOn !== null && fromOn === fourYearsBefore(givenOn) && value !== null) {
                setFromOn(fourYearsBefore(value));
              }
              setGivenOn(value);
            }}
          />
          {way === 'spoken' && (
            <DateField
              form={form}
              id="confirmedOn"
              label="Confirmed to them in writing on"
              optional
              hint="It does not count until you have. They then have 30 days to change their mind."
              value={confirmedOn}
              onChange={setConfirmedOn}
            />
          )}
        </div>
      </Panel>
      <Panel title="What it covers">
        <div className="flex flex-col gap-5">
          <RadioGroup
            legend="Gifts it covers"
            name="covers"
            value={covers}
            onValueChange={(value) => {
              setCovers(value as 'all' | 'one');
            }}
            options={[
              { value: 'all', label: 'Every gift from a day on' },
              { value: 'one', label: 'One gift' },
            ]}
          />
          {covers === 'all' ? (
            <DateField
              form={form}
              id="fromOn"
              label="From"
              hint="It can reach back four years from the day it was given."
              value={fromOn}
              onChange={setFromOn}
            />
          ) : (
            <GiftField form={form} donorId={donor?.id ?? ''} value={giftId} onChange={setGiftId} />
          )}
        </div>
      </Panel>
      <Panel title="Their name and home address">
        <div className="flex flex-col gap-5">
          <p className="text-body text-muted">
            As they wrote them on the declaration. HMRC uses these to find them.
          </p>
          <IdentityFields form={form} value={identity} onChange={setIdentity} />
        </div>
      </Panel>
      <Panel title="What they agreed to">
        <div className="flex flex-col gap-5">
          <TextField
            form={form}
            id="wording"
            label="Wording"
            hint="Kept with the declaration. Change it if your form said something else."
            rows={8}
            value={ownWording ?? shipped}
            onChange={setOwnWording}
          />
        </div>
      </Panel>
      <FormButtons
        submit="Record declaration"
        form={form}
        cancel={donor === null ? GIFT_AID_PATH : supporterPath(donor.id)}
      />
    </form>
  );
}

/** Records what a donor agreed to, so tax can be claimed on their gifts. */
export default function DeclarationFormPage() {
  const { search } = useLocation();
  const { state, retry } = useLoad(loadDeclarationForm, idFrom(search, 'donor'));
  const canGive = useCan('fundraising.gifts.manage');
  const canSet = useCan('fundraising.settings.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Gift Aid', to: GIFT_AID_PATH },
          { label: TITLE },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) =>
            loaded.settings.giftAid.charityName === '' ? (
              <Notice tone="warning" title="Say what HMRC knows your charity as">
                A declaration has to name the charity.{' '}
                {canSet ? (
                  <>
                    <Link to={settingsForDeclaration(search)}>Enter it in settings</Link> first. You
                    can come straight back to this declaration.
                  </>
                ) : (
                  'Ask someone who can change the Fundraising settings to enter it first.'
                )}
              </Notice>
            ) : (
              <DeclarationForm loaded={loaded} startGiftId={idFrom(search, 'gift')} />
            )
          }
        </WhenLoaded>
      ) : (
        <ReadOnly what="declarations" />
      )}
    </FundraisingScreen>
  );
}
