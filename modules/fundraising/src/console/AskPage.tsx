// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChoiceField,
  FormDialog,
  Button,
  Link,
  LinkButton,
  LongText,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  RecordTasksPanel,
  Stats,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import { fundraisingRoutes, likelyOf } from '../contracts/index.ts';
import type { Ask } from '../contracts/index.ts';
import { loadAskHistory, loadAskPage, moveAsk } from './loaders.ts';
import { FundraisingScreen, linked, SupporterLink, useParam } from './parts.tsx';
import {
  ASKS_PATH,
  campaignPath,
  changeAskPath,
  FUNDRAISING_PATH,
  NEW_PROMISE_PATH,
  promisePath,
  withQuery,
} from './paths.ts';
import { SourceGifts } from './SourceGifts.tsx';
import { askTones, count, formatDate, money, personName } from './words.ts';

type Loaded = Awaited<ReturnType<typeof loadAskPage>>;

function MoveDialog({
  ask,
  words,
  onClose,
  onMoved,
}: {
  ask: Ask;
  words: Loaded['words'];
  onClose: () => void;
  onMoved: (ask: Ask) => void;
}) {
  const [stageKey, setStageKey] = useState(ask.stage.key);
  const opened = useOpened(ask);
  const form = useSubmit(['stageKey'], async () => {
    onMoved(await opened((options) => moveAsk(ask.id, stageKey, options)));
  });
  return (
    <FormDialog
      title="Move this ask"
      description="How likely it is changes to what is usual for the new stage. Change the ask if you know better."
      submit="Move ask"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="stageKey"
        label="Stage"
        value={stageKey}
        onChange={setStageKey}
        options={wordChoices(words.askStages, ask.stage)}
      />
    </FormDialog>
  );
}

function AskRecord({ loaded }: { loaded: Loaded }) {
  const [ask, setAsk] = useState(loaded.ask);
  const [moving, setMoving] = useState(false);
  const action = useAction();
  const canPlan = useCan('fundraising.campaigns.manage');
  const canGive = useCan('fundraising.gifts.manage');
  useRecordTitle(ask.name);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadAskHistory(ask.id, query),
    [ask.id],
  );
  const { currency, amountMinor, stage } = ask;
  const open = stage.outcome === 'open';
  return (
    <>
      <PageHeader
        title={ask.name}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <SupporterLink supporter={ask.party} />
            <Tag tone={askTones[stage.outcome]}>{stage.label}</Tag>
          </span>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Pipeline', to: ASKS_PATH },
          { label: ask.name },
        ]}
        actions={
          canPlan && (
            <>
              <Button
                onClick={() => {
                  setMoving(true);
                }}
              >
                Move to another stage
              </Button>
              <LinkButton to={changeAskPath(ask.id)} variant="primary">
                Change ask
              </LinkButton>
            </>
          )
        }
      />
      {action.said}
      {ask.late && (
        <Notice tone="warning" title="Something here is late">
          Its next step or its decision is past its day. Do it, or give it a new day.
        </Notice>
      )}
      {stage.outcome === 'won' && ask.receivedMinor === 0 && ask.promises.length === 0 && (
        <Notice tone="info" title="They said yes, and nothing is recorded yet">
          Record the gift when it comes in, or what they promised if it is to come in parts.
        </Notice>
      )}
      <Stats
        label="Where this ask stands"
        items={[
          {
            label: 'Asked for',
            value: amountMinor === null ? 'Not decided' : money(amountMinor, currency),
          },
          ...(open
            ? [
                {
                  label: 'How likely',
                  value: `${String(ask.likelihood)}%`,
                  detail:
                    amountMinor === null
                      ? undefined
                      : `${money(likelyOf(amountMinor, ask.likelihood), currency)} to plan on`,
                },
                {
                  label: 'They decide',
                  value: ask.decisionOn === null ? 'Not known' : formatDate(ask.decisionOn),
                },
              ]
            : [
                {
                  label: 'Decided',
                  value: ask.closedOn === null ? 'Not known' : formatDate(ask.closedOn),
                },
              ]),
          {
            label: 'In so far',
            value: money(ask.receivedMinor, currency),
            detail: count(ask.gifts, 'gift'),
          },
        ]}
      />
      <Panel title="About this ask">
        <SummaryList
          items={[
            { term: 'Looked after by', value: personName(ask.owner) },
            {
              term: 'Next step',
              value: ask.nextStep === '' ? 'None set' : ask.nextStep,
            },
            ...(ask.nextOn === null
              ? []
              : [{ term: 'Next step by', value: formatDate(ask.nextOn) }]),
            { term: 'At this stage since', value: formatDate(ask.stageSince) },
            { term: 'Kind of supporter', value: ask.kind.label },
            { term: 'Campaign', value: linked(ask.campaign, campaignPath, 'None') },
            ...(ask.fund === null ? [] : [{ term: 'Fund', value: ask.fund.name }]),
            ...(ask.note === ''
              ? []
              : [{ term: 'Note', value: <LongText label="the note">{ask.note}</LongText> }]),
            { term: 'Added by', value: personName(ask.createdBy) },
          ]}
        />
      </Panel>
      <RecordTasksPanel
        routes={{ list: fundraisingRoutes.listAskTasks, add: fundraisingRoutes.addAskTask }}
        params={{ askId: ask.id }}
        record="this ask"
      />
      {stage.outcome !== 'lost' && (
        <Panel
          title="What they promised"
          actions={
            canGive &&
            stage.outcome === 'won' && (
              <LinkButton to={withQuery(NEW_PROMISE_PATH, { ask: ask.id })}>
                Record a promise
              </LinkButton>
            )
          }
        >
          {ask.promises.length === 0 ? (
            <Nothing>Nothing yet. A gift paid in parts is a pledge, with a day for each.</Nothing>
          ) : (
            <ul className="flex flex-col gap-1 text-body">
              {ask.promises.map((promise) => (
                <li key={promise.id}>
                  <Link to={promisePath(promise.id)}>{promise.name}</Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
      <SourceGifts
        from="ask"
        id={ask.id}
        what="this ask"
        {...(stage.outcome === 'won' ? { record: { ask: ask.id } } : {})}
      />
      <RecordHistory load={loadHistory} what="this ask" currency={currency} />
      {moving && (
        <MoveDialog
          ask={ask}
          words={loaded.words}
          onClose={() => {
            setMoving(false);
          }}
          onMoved={(moved) => {
            setMoving(false);
            setAsk(moved);
            action.say(`Moved to ${moved.stage.label}.`);
          }}
        />
      )}
    </>
  );
}

/** One ask: what is asked for, where it stands, and what to do next. */
export default function AskPage() {
  const askId = useParam('askId');
  const { state, retry } = useLoad(loadAskPage, askId);
  return (
    <FundraisingScreen title="Ask">
      <WhenLoaded state={state} label="Loading this ask" retry={retry}>
        {(loaded) => <AskRecord key={loaded.ask.id} loaded={loaded} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
