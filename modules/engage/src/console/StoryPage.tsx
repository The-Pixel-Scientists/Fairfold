// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { messages } from '@pixel-scientists/domain/platform';
import { ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  FormField,
  Input,
  Notice,
  PageHeader,
  Select,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { PersonField } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addStoryConsent,
  consentEndings,
  consentWays,
  publishStory,
  removeStory,
  removeStoryConsent,
  withdrawStory,
  withdrawStoryConsent,
} from '../contracts/index.ts';
import type { ConsentEnding, ConsentWay, Story, StoryConsent } from '../contracts/index.ts';
import { StoryHistory } from './History.tsx';
import { loadStory } from './loaders.ts';
import { ConfirmDialog, FormDialog, Gate, LinkButton, None, Section, useParam } from './Page.tsx';
import { editStoryPath, ENGAGE_PATH, STORIES_PATH } from './paths.ts';
import { StoryPictures } from './pictures/StoryPictures.tsx';
import { naming, topField } from './problems.ts';
import {
  consentEndingLabels,
  consentWayLabels,
  formatDay,
  formatMoment,
  storyEndingLabels,
  storyStateWords,
} from './words.ts';

/** Stops a save with these problems before it asks the API. */
function refuse(problems: readonly FieldProblem[]): void {
  if (problems.length > 0) throw new ProblemError(400, messages.fixFields, { errors: problems });
}

/** Today in the member's own time zone, as YYYY-MM-DD, for a date box's first value. */
const today = () => new Date().toLocaleDateString('en-CA');

function consentStatus(consent: StoryConsent) {
  if (consent.withdrawnOn !== null) {
    return <Tag tone="warning">Withdrawn {formatDay(consent.withdrawnOn)}</Tag>;
  }
  if (!consent.current) return <Tag tone="warning">No longer on record</Tag>;
  return <Tag tone="success">Agreed</Tag>;
}

function AddConsent({
  story,
  onSaved,
  onClose,
}: {
  story: Story;
  onSaved: (story: Story) => void;
  onClose: () => void;
}) {
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const [givenOn, setGivenOn] = useState(today);
  const [givenHow, setGivenHow] = useState('');
  const [coversPictures, setCoversPictures] = useState(false);
  const form = useSubmit(
    ['personId', 'givenOn', 'givenHow'],
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      if (person === null) {
        problems.push({ field: 'personId', message: 'Choose a person from the search results.' });
      }
      if (givenOn === '')
        problems.push({ field: 'givenOn', message: 'Enter the date consent was given.' });
      const how = consentWays.find((way) => way === givenHow);
      if (how === undefined)
        problems.push({ field: 'givenHow', message: 'Choose how consent was given.' });
      refuse(problems);
      if (person === null || how === undefined) return;
      onSaved(
        await call(addStoryConsent, {
          params: { storyId: story.id },
          body: { personId: person.id, givenOn, givenHow: how, coversPictures },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Record consent"
      description="Record consent only once the person has seen the words and agreed to them being published."
      submit="Record consent"
      form={form}
      onClose={onClose}
    >
      <PersonField person={person} onChange={setPerson} error={form.errorFor('personId')} />
      <FormField id="givenOn" label="Date they agreed" error={form.errorFor('givenOn')}>
        <Input
          type="date"
          value={givenOn}
          onChange={(event) => {
            setGivenOn(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="givenHow" label="How they agreed" error={form.errorFor('givenHow')}>
        <Select
          value={givenHow}
          onChange={(event) => {
            setGivenHow(event.currentTarget.value);
          }}
        >
          <option value="">Choose one</option>
          {consentWays.map((way: ConsentWay) => (
            <option key={way} value={way}>
              {consentWayLabels[way]}
            </option>
          ))}
        </Select>
      </FormField>
      <Checkbox
        label="They also agreed to their picture being used"
        checked={coversPictures}
        onCheckedChange={setCoversPictures}
      />
    </FormDialog>
  );
}

function WithdrawConsent({
  story,
  consent,
  onSaved,
  onClose,
}: {
  story: Story;
  consent: StoryConsent;
  onSaved: (story: Story) => void;
  onClose: () => void;
}) {
  const [withdrawnOn, setWithdrawnOn] = useState(today);
  const [reason, setReason] = useState('');
  const form = useSubmit(
    ['withdrawnOn', 'reason'],
    naming(topField, async () => {
      const ending = consentEndings.find((value) => value === reason);
      refuse(
        ending === undefined ? [{ field: 'reason', message: 'Choose why consent ended.' }] : [],
      );
      if (ending === undefined) return;
      onSaved(
        await call(withdrawStoryConsent, {
          params: { storyId: story.id, consentId: consent.id },
          body: { withdrawnOn, reason: ending },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={`Withdraw ${consent.personName ?? 'this person'}'s consent?`}
      description={
        story.state === 'published'
          ? 'The story comes down as soon as you save this, and stays down. It cannot be published again.'
          : 'The story cannot be published while their consent is withdrawn.'
      }
      submit="Withdraw consent"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      <FormField id="withdrawnOn" label="Date they withdrew" error={form.errorFor('withdrawnOn')}>
        <Input
          type="date"
          value={withdrawnOn}
          onChange={(event) => {
            setWithdrawnOn(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField id="reason" label="Why consent ended" error={form.errorFor('reason')}>
        <Select
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        >
          <option value="">Choose one</option>
          {consentEndings.map((ending: ConsentEnding) => (
            <option key={ending} value={ending}>
              {consentEndingLabels[ending]}
            </option>
          ))}
        </Select>
      </FormField>
    </FormDialog>
  );
}

type Asking =
  | { kind: 'add' }
  | { kind: 'withdraw'; consent: StoryConsent }
  | { kind: 'remove-consent'; consent: StoryConsent }
  | { kind: 'publish' }
  | { kind: 'take-down' }
  | { kind: 'remove' };

function StoryView({ initial }: { initial: Story }) {
  const navigate = useNavigate();
  const manage = useCan('engage.stories.manage');
  const [story, setStory] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => {
    setAsking(null);
  };
  const saved = (next: Story) => {
    setStory(next);
    close();
  };
  const params = { storyId: story.id };
  const draft = story.state === 'draft';
  const agreed = story.people > 0 && story.consenting === story.people;
  const ready = agreed && story.pictures.every((picture) => picture.agreed);

  const columns: readonly Column<StoryConsent>[] = [
    {
      key: 'person',
      header: 'Person',
      rowHeader: true,
      cell: (row) => row.personName ?? <None words="No name on record" />,
    },
    { key: 'status', header: 'Consent', cell: consentStatus },
    {
      key: 'given',
      header: 'Agreed',
      cell: (row) => `${formatDay(row.givenOn)}, ${consentWayLabels[row.givenHow].toLowerCase()}`,
    },
    { key: 'pictures', header: 'Pictures', cell: (row) => (row.coversPictures ? 'Agreed' : 'No') },
    {
      key: 'ended',
      header: 'Why it ended',
      cell: (row) =>
        row.withdrawalReason === null ? (
          <None words="Not ended" />
        ) : (
          consentEndingLabels[row.withdrawalReason]
        ),
    },
    ...(manage && story.state !== 'withdrawn'
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: StoryConsent) =>
              row.withdrawnOn === null ? (
                <span className="flex flex-wrap gap-2">
                  <Button
                    onClick={() => {
                      setAsking({ kind: 'withdraw', consent: row });
                    }}
                  >
                    Withdraw{' '}
                    <span className="sr-only">{row.personName ?? 'this person'}'s consent</span>
                  </Button>
                  {draft && (
                    <Button
                      variant="dangerOutline"
                      onClick={() => {
                        setAsking({ kind: 'remove-consent', consent: row });
                      }}
                    >
                      Remove <span className="sr-only">{row.personName ?? 'this entry'}</span>
                    </Button>
                  )}
                </span>
              ) : (
                <None words="Nothing to do" />
              ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Communications', to: ENGAGE_PATH },
          { label: 'Stories', to: STORIES_PATH },
          { label: story.title },
        ]}
        title={story.title}
        eyebrow={
          <Tag tone={storyStateWords[story.state].tone}>{storyStateWords[story.state].label}</Tag>
        }
        actions={
          manage && (
            <>
              {draft && (
                <>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setAsking({ kind: 'publish' });
                    }}
                  >
                    Publish
                  </Button>
                  <LinkButton to={editStoryPath(story.id)}>Edit</LinkButton>
                  <Button
                    variant="dangerOutline"
                    onClick={() => {
                      setAsking({ kind: 'remove' });
                    }}
                  >
                    Remove draft
                  </Button>
                </>
              )}
              {story.state === 'published' && (
                <Button
                  onClick={() => {
                    setAsking({ kind: 'take-down' });
                  }}
                >
                  Take down
                </Button>
              )}
            </>
          )
        }
      />
      {draft && !ready && (
        <Notice tone="info" title="This story is not ready to publish">
          {story.people === 0
            ? 'Record the consent of each person in it first.'
            : agreed
              ? 'A picture shows someone who has not agreed to it, or no longer does. Change the picture or take it away.'
              : 'Someone in it has withdrawn consent or is no longer on record. Remove their entry, or write a new story without them.'}
        </Notice>
      )}
      {story.state === 'withdrawn' && story.withdrawalReason !== null && (
        <Notice tone="warning" title="This story has been taken down">
          {storyEndingLabels[story.withdrawalReason]}
          {story.withdrawnAt === null ? '.' : `, ${formatMoment(story.withdrawnAt)}.`} It stays
          down. Write a new story to publish again.
        </Notice>
      )}
      <Section title="The story">
        {story.publishedAt !== null && (
          <SummaryList items={[{ term: 'Published', value: formatMoment(story.publishedAt) }]} />
        )}
        {story.body === '' ? (
          <p className="text-body text-muted">Nothing written yet.</p>
        ) : (
          <div className="max-w-3xl whitespace-pre-wrap rounded-md border border-divider p-4 text-body text-ink">
            {story.body}
          </div>
        )}
      </Section>
      <Section title="Consent">
        {story.consents.length === 0 ? (
          <p className="text-body text-muted">No one has been recorded yet.</p>
        ) : (
          <DataTable
            caption="Consent of the people in this story"
            captionHidden
            columns={columns}
            rows={story.consents}
            rowKey={(row) => row.id}
          />
        )}
        {manage && draft && (
          <div>
            <Button
              onClick={() => {
                setAsking({ kind: 'add' });
              }}
            >
              Record consent
            </Button>
          </div>
        )}
      </Section>
      <StoryPictures
        story={story}
        manage={manage && story.state !== 'withdrawn'}
        onSaved={setStory}
      />
      <StoryHistory key={story.updatedAt} storyId={story.id} />
      {asking?.kind === 'add' && <AddConsent story={story} onSaved={saved} onClose={close} />}
      {asking?.kind === 'withdraw' && (
        <WithdrawConsent story={story} consent={asking.consent} onSaved={saved} onClose={close} />
      )}
      {asking?.kind === 'remove-consent' && (
        <ConfirmDialog
          title="Remove this entry?"
          description="Use this only for an entry made in error. If the person changed their mind, withdraw their consent instead, so the record shows it."
          submit="Remove entry"
          tone="danger"
          onClose={close}
          action={async () => {
            saved(
              await call(removeStoryConsent, {
                params: { storyId: story.id, consentId: asking.consent.id },
              }),
            );
          }}
        />
      )}
      {asking?.kind === 'publish' && (
        <ConfirmDialog
          title="Publish this story?"
          description="Once published its words cannot be changed. Anyone can read it on your public page, if that shows stories, and on any website you share stories with, until it is taken down."
          submit="Publish story"
          onClose={close}
          action={async () => {
            saved(await call(publishStory, { params }));
          }}
        />
      )}
      {asking?.kind === 'take-down' && (
        <ConfirmDialog
          title="Take this story down?"
          description="It stops being published at once and cannot be published again."
          submit="Take down"
          tone="danger"
          onClose={close}
          action={async () => {
            saved(await call(withdrawStory, { params }));
          }}
        />
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title="Remove this draft?"
          description="The draft, its words and the consent recorded against it are removed. You cannot undo this."
          submit="Remove draft"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeStory, { params });
            navigate(STORIES_PATH);
          }}
        />
      )}
    </>
  );
}

function LoadedStory({ storyId }: { storyId: string }) {
  const { state, retry } = useLoad(loadStory, storyId);
  return (
    <WhenLoaded state={state} label="Loading the story" retry={retry}>
      {(story) => <StoryView initial={story} />}
    </WhenLoaded>
  );
}

/** One story: its words, and the consent of each person in it. */
export default function StoryPage() {
  return (
    <Gate permission="engage.mailings.read" title="Story">
      <LoadedStory storyId={useParam('storyId')} />
    </Gate>
  );
}
