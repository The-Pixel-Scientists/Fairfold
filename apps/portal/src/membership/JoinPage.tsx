// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Joining in one grade, or moving to it: who for, then the grade's questions
// if it has a form, or a message. The questions are asked first and the
// application follows by itself once they are sent.

import {
  MAX_MESSAGE,
  applyForMembership,
  getGradeState,
  getJoinState,
} from '@pixel-scientists/membership/contracts';
import type { GradeState, JoinState } from '@pixel-scientists/membership/contracts';
import {
  Button,
  EmptyState,
  ErrorSummary,
  FormField,
  Link,
  RadioGroup,
  Textarea,
  buttonLook,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { Paragraphs } from '../apply/parts.tsx';
import { SubmitButton } from '../auth/fields.tsx';
import { QuestionsFirst } from '../own/QuestionsFirst.tsx';
import { OwnScreen, naming, refuseFields } from '../own/parts.tsx';
import { PageColumn } from '../PageColumn.tsx';
import { savedPath } from '../party/Saved.tsx';
import { useDraft } from '../party/drafts.ts';
import { useRead } from '../party/useRead.ts';
import { MEMBERSHIP_PATH, MY_MEMBERSHIP_PATH, addOrganisationPath } from '../paths.ts';
import { PortalBreadcrumbs } from '../PortalBreadcrumbs.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { MemberPage, priceWords } from './parts.tsx';

const SENT = savedPath(MY_MEMBERSHIP_PATH, 'membership-applied');

type Party = JoinState['parties'][number];

interface Joining {
  grade: GradeState['grade'];
  formId: string | null;
  answered: boolean;
  currency: string;
  /** Who this grade is for, whether or not they can apply for it now. */
  parties: readonly Party[];
}

/** The value a radio button carries: an organisation's id, or this for the person themselves. */
const MYSELF = 'myself';
const keyOf = ({ organisationId }: Party): string => organisationId ?? MYSELF;
const nameOf = ({ kind, name }: Party): string =>
  kind === 'person' ? `Myself${name === null ? '' : ` (${name})`}` : (name ?? 'Your organisation');

/** Who could take this grade up now: nobody waiting for an answer, or in it already. */
const canJoin = ({ grade, parties }: Joining): Party[] =>
  parties.filter(({ state, gradeId }) => state !== 'waiting' && gradeId !== grade.id);

function WhoFor({
  who,
  chosen,
  error,
  onChoose,
}: {
  who: readonly Party[];
  chosen: string;
  error?: string | undefined;
  onChoose: (key: string) => void;
}) {
  return (
    <RadioGroup
      id="who"
      legend="Who is this membership for?"
      name="who"
      value={chosen}
      onValueChange={onChoose}
      options={who.map((party) => ({
        value: keyOf(party),
        label: nameOf(party),
        ...(party.state === 'member' ? { hint: 'A member now. This asks to change grade.' } : {}),
      }))}
      error={error}
    />
  );
}

const WHO_ERROR = { field: 'who', message: 'Choose who this membership is for.' };

/** A grade with no form: who for, a few words, and apply. */
function MessageForm({ joining, who }: { joining: Joining; who: readonly Party[] }) {
  const { grade } = joining;
  const navigate = useNavigate();
  const draft = useDraft(`membership-join:${grade.id}`, {
    who: who.length === 1 && who[0] !== undefined ? keyOf(who[0]) : '',
    message: '',
  });
  const { values } = draft;
  const form = useSubmit(
    ['who', 'message'],
    naming(
      (field) => (field.endsWith('organisationId') || field.endsWith('gradeId') ? 'who' : field),
      async () => {
        refuseFields(values.who === '' ? [WHO_ERROR] : []);
        await callApi(applyForMembership, {
          body: {
            gradeId: grade.id,
            organisationId: values.who === MYSELF ? null : values.who,
            message: values.message,
          },
        });
        draft.discard();
        navigate(SENT);
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {who.length > 1 && (
        <WhoFor
          who={who}
          chosen={values.who}
          error={form.errorFor('who')}
          onChoose={(key) => {
            draft.change({ ...values, who: key });
          }}
        />
      )}
      <FormField
        id="message"
        label="Anything you would like us to know? (optional)"
        hint={
          grade.criteria === ''
            ? 'Such as how you heard about us.'
            : 'Such as how you meet what this grade asks for.'
        }
        error={form.errorFor('message')}
      >
        <Textarea
          rows={6}
          maxLength={MAX_MESSAGE}
          value={values.message}
          onChange={(event) => {
            draft.change({ ...values, message: event.currentTarget.value });
          }}
        />
      </FormField>
      <SubmitButton pending={form.pending} label="Send application" pendingLabel="Sending…" />
    </form>
  );
}

/** Someone who could join for more than one says who first, and the questions follow. */
function ChooseWho({ who, onChoose }: { who: readonly Party[]; onChoose: (key: string) => void }) {
  const [key, setKey] = useState('');
  const form = useSubmit(['who'], () => {
    refuseFields(key === '' ? [WHO_ERROR] : []);
    onChoose(key);
    return Promise.resolve();
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <WhoFor who={who} chosen={key} error={form.errorFor('who')} onChoose={setKey} />
      <div>
        <Button type="submit" variant="primary" className="w-full sm:w-auto">
          Continue to the questions
        </Button>
      </div>
    </form>
  );
}

/** Nobody they could join for now: why, and what they can do instead. */
function Nobody({ joining }: { joining: Joining }) {
  const { grade, parties } = joining;
  if (parties.length === 0) {
    return (
      <EmptyState
        title="This grade is for organisations"
        action={
          <Link to={addOrganisationPath()} {...buttonLook('primary', 'w-full sm:w-auto')}>
            Add your organisation
          </Link>
        }
      >
        <p>Add the organisation you work or volunteer for, then come back to this page to join.</p>
      </EmptyState>
    );
  }
  const held = parties.some(({ gradeId }) => gradeId === grade.id);
  return (
    <>
      <p className="max-w-prose text-lg text-ink">
        {held
          ? `You already hold ${grade.name}.`
          : 'You have applied already, and we have not answered yet.'}
      </p>
      <div>
        <Link to={MY_MEMBERSHIP_PATH} {...buttonLook('primary', 'w-full sm:w-auto')}>
          See your membership
        </Link>
      </div>
    </>
  );
}

function Join() {
  const navigate = useNavigate();
  const { gradeId = '' } = useParams();
  const [chosen, setChosen] = useState<string | null>(null);
  const readJoining = useCallback(async (): Promise<Joining> => {
    const [state, { parties, currency }] = await Promise.all([
      callApi(getGradeState, { params: { gradeId } }),
      callApi(getJoinState, {}),
    ]);
    const { who } = state.grade;
    return {
      ...state,
      currency,
      parties: parties.filter(({ kind }) => who === 'either' || who === kind),
    };
  }, [gradeId]);
  const { read, retry } = useRead(readJoining);
  const joining = read.status === 'ready' ? read.data : null;
  const who = joining === null ? [] : canJoin(joining);
  const only = who.length === 1 && who[0] !== undefined ? keyOf(who[0]) : null;
  const key = chosen ?? only;
  const moving = who.length > 0 && who.every(({ state }) => state === 'member');
  const title =
    joining === null ? 'Join' : `${moving ? 'Change grade' : 'Join'}: ${joining.grade.name}`;

  // A form brings its own heading, so the page's own is left out while it shows.
  if (joining !== null && joining.formId !== null && key !== null) {
    return (
      <PageColumn>
        <PortalBreadcrumbs
          items={[homeCrumb, { label: 'Membership', to: MEMBERSHIP_PATH }, { label: title }]}
        />
        <QuestionsFirst
          about={joining.grade.name}
          formId={joining.formId}
          answered={joining.answered}
          apply={async () => {
            await callApi(applyForMembership, {
              body: {
                gradeId: joining.grade.id,
                organisationId: key === MYSELF ? null : key,
                message: '',
              },
            });
            navigate(SENT);
          }}
        />
      </PageColumn>
    );
  }
  return (
    <MemberPage
      title={title}
      intro={
        joining !== null && (
          <>
            <p>{priceWords(joining.grade, joining.currency)}</p>
            {moving && <p>Your membership carries on as it is until we have answered.</p>}
          </>
        )
      }
      read={read}
      retry={retry}
      missing={{
        text: 'Nobody can join in this grade online now.',
        to: MEMBERSHIP_PATH,
        link: 'See the other ways to join',
      }}
    >
      {(state) => {
        if (who.length === 0) return <Nobody joining={state} />;
        return (
          <>
            {state.grade.criteria !== '' && <Paragraphs text={state.grade.criteria} />}
            {state.formId === null ? (
              <MessageForm joining={state} who={who} />
            ) : (
              <ChooseWho who={who} onChoose={setChosen} />
            )}
          </>
        );
      }}
    </MemberPage>
  );
}

export default function JoinPage() {
  return (
    <OwnScreen>
      <Join />
    </OwnScreen>
  );
}
