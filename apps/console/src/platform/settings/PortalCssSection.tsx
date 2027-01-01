// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own CSS for its portal (ADR 0046): start from a commented
// file, upload it as a draft, read what the check took out, look at it on the
// portal through a preview link, then publish it and take on the portal's
// accessibility. The live stylesheet stays in use until a draft is published.

import { messages, momentWords } from '@pixel-scientists/domain/platform';
import {
  getPortalCss,
  publishPortalCss,
  removePortalCss,
  removePortalCssDraft,
  savePortalCssDraft,
} from '@pixel-scientists/domain/platform/settings';
import type {
  PortalCssReport,
  PortalCssSettings,
} from '@pixel-scientists/domain/platform/settings';
import {
  Button,
  Checkbox,
  CopyButton,
  DataTable,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  asProblem,
  buttonClassName,
  useLeaveGuard,
  useSubmit,
  useTenantTimeZone,
  SaidNotice,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useId, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { callApi } from '../../api.ts';
import { useTenantSlug } from '../../tenant.ts';
import { useTenantLook } from './look.tsx';
import { findingRows, portalCssFileName, readPortalCss, starterPortalCss } from './portalCss.ts';
import type { FindingRow } from './portalCss.ts';
import { SettingsCard, WhenLoaded } from './SettingsFrame.tsx';
import { downloadText } from './stylesheet.ts';
import { useLoad } from './useLoad.ts';

const TITLE = "Your portal's own stylesheet";
const NO_FILE = 'Choose a stylesheet to upload.';

/** The words for something refused: the API's own. */
const refusal = (error: unknown) => asProblem(error)?.detail ?? messages.serviceFailed;

/** "22 December 2026 at 4:15 pm by Priya Shah", as far as each is known. */
function useWhen(): (sheet: { at: string; by: string | null }) => string {
  const zone = useTenantTimeZone();
  return ({ at, by }) => {
    const { day, time } = momentWords(new Date(at), zone);
    return `${day} at ${time}${by === null ? '' : ` by ${by}`}`;
  };
}

function Findings({
  caption,
  rows,
  count,
}: {
  caption: string;
  rows: readonly FindingRow[];
  count: number;
}) {
  if (count === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <DataTable
        caption={`${caption} (${String(count)})`}
        rows={rows}
        rowKey={({ line, text, words }) => `${String(line)} ${words} ${text}`}
        columns={[
          { key: 'line', header: 'Line', rowHeader: true, cell: ({ line }) => line },
          {
            key: 'text',
            header: 'Written',
            cell: ({ text }) => (
              <code className="block min-w-32 font-mono text-sm break-all whitespace-normal">
                {text}
              </code>
            ),
          },
          {
            key: 'why',
            header: 'Why',
            cell: ({ words }) => <span className="block min-w-48 whitespace-normal">{words}</span>,
          },
        ]}
        empty={null}
      />
      {count > rows.length && (
        <p className="text-body text-muted">
          These are the first {rows.length}. Put them right and upload the file again to see the
          rest.
        </p>
      )}
    </div>
  );
}

function Report({ report }: { report: PortalCssReport }) {
  const { removed, advice } = findingRows(report);
  return (
    <>
      {report.removedCount === 0 && report.adviceCount === 0 && (
        <p className="text-body text-success">The check found nothing to take out or change.</p>
      )}
      <Findings caption="Taken out" rows={removed} count={report.removedCount} />
      <Findings caption="Worth another look" rows={advice} count={report.adviceCount} />
    </>
  );
}

type Change = (work: () => Promise<PortalCssSettings>, done: string) => Promise<boolean>;

/** The draft: what the check found, where to look at it, and the decision to publish it. */
function Draft({
  draft,
  allowed,
  name,
  slug,
  pending,
  change,
}: {
  draft: NonNullable<PortalCssSettings['draft']>;
  allowed: boolean;
  name: string;
  slug: string;
  pending: boolean;
  change: Change;
}) {
  const when = useWhen();
  const titleId = useId();
  const [agreed, setAgreed] = useState(false);
  const [asked, setAsked] = useState(0);

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-divider p-gutter"
    >
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-body font-semibold text-ink">
          Draft
        </h3>
        <p className="text-body text-muted">
          Uploaded {when(draft)}. Only its preview link shows it.
        </p>
      </div>
      <Report report={draft.report} />
      {allowed && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={draft.preview}
              target="_blank"
              rel="noreferrer"
              className={buttonClassName('secondary')}
            >
              Look at the draft on your portal
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <CopyButton what="preview link" value={draft.preview} />
          </div>
          <div className="flex flex-col gap-3">
            <p className="max-w-prose text-body text-ink">
              Before you publish, look at your portal in the light and dark schemes, on a phone, at
              200% zoom and with the keyboard alone. We check the standard look for accessibility.
              We cannot check yours.
            </p>
            {asked > 0 && !agreed && (
              <ErrorSummary
                key={asked}
                errors={[{ fieldId: 'portal-css-agree', message: messages.portalCssAccessibility }]}
              />
            )}
            <Checkbox
              id="portal-css-agree"
              label={`${name} answers for its portal's accessibility from now on.`}
              checked={agreed}
              onCheckedChange={setAgreed}
            />
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {allowed && (
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (!agreed) {
                setAsked((count) => count + 1);
                return;
              }
              void change(
                () => callApi(publishPortalCss, { body: { draft: draft.id, accessibility: true } }),
                'Published. People see it as they open or reload a page, within five minutes.',
              );
            }}
          >
            Publish to your portal
          </Button>
        )}
        <Button
          onClick={() => {
            downloadText(portalCssFileName(slug, 'portal-draft'), draft.css);
          }}
        >
          Download the draft
        </Button>
        <Button
          aria-disabled={pending || undefined}
          onClick={() => {
            void change(() => callApi(removePortalCssDraft, {}), 'Draft discarded.');
          }}
        >
          Discard the draft
        </Button>
      </div>
    </section>
  );
}

/** The stylesheet the portal uses now, or would if the service let it. */
function Live({
  live,
  allowed,
  slug,
  pending,
  change,
}: {
  live: NonNullable<PortalCssSettings['live']>;
  allowed: boolean;
  slug: string;
  pending: boolean;
  change: Change;
}) {
  const when = useWhen();
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-divider p-gutter"
    >
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-body font-semibold text-ink">
          {allowed ? 'In use on your portal' : 'Published, but not in use'}
        </h3>
        <p className="text-body text-muted">Published {when(live)}.</p>
      </div>
      <Report report={live.report} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={() => {
            downloadText(portalCssFileName(slug), live.css);
          }}
        >
          Download it
        </Button>
        <Button
          onClick={() => {
            setAsking(true);
          }}
        >
          Stop using it
        </Button>
      </div>
      <Dialog
        open={asking}
        onOpenChange={(open) => {
          if (!pending) setAsking(open);
        }}
        title="Stop using your portal's stylesheet?"
        description="Your portal goes back to the look on this page, and the stylesheet is removed. Download it first if you want to keep a copy."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setAsking(false);
              }}
            >
              Keep using it
            </Button>
            <Button
              variant="primary"
              aria-disabled={pending || undefined}
              onClick={() => {
                void change(
                  () => callApi(removePortalCss, {}),
                  'Your portal is back to the look on this page.',
                ).finally(() => {
                  setAsking(false);
                });
              }}
            >
              Stop using it
            </Button>
          </>
        }
      />
    </section>
  );
}

function Editor({ initial }: { initial: PortalCssSettings }) {
  const slug = useTenantSlug();
  const { tenant } = useTenantLook();
  const name = tenant?.name ?? slug;
  const picker = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLElement>(null);
  const [saved, setSaved] = useState(initial);
  // Everything done here answers with both stylesheets, which the page then shows.
  const opened = useOpened({ updatedAt: initial.updatedAt ?? null });
  const [chosen, setChosen] = useState<{ name: string; css: string } | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState('');
  const [pending, setPending] = useState(false);
  const { allowed, live, draft } = saved;

  useLeaveGuard(
    chosen !== null,
    'You chose a stylesheet but have not uploaded it. If you leave this page, you will lose it.',
  );

  function refuse(message: string) {
    setFileProblem(message);
    setAttempt((count) => count + 1);
  }

  const form = useSubmit(['css'], async () => {
    setDone('');
    setFailed(null);
    if (chosen === null) {
      refuse(NO_FILE);
      return;
    }
    setSaved(
      await opened((options) =>
        callApi(savePortalCssDraft, { body: { css: chosen.css } }, options),
      ),
    );
    setChosen(null);
    if (picker.current) picker.current.value = '';
    setDone('Uploaded as a draft. Look at it on your portal before you publish it.');
  });

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setDone('');
    setChosen(null);
    setFileProblem(null);
    if (file === undefined) return;
    const read = await readPortalCss(file);
    if (read.problem === undefined) setChosen({ name: file.name, css: read.css });
    else refuse(read.problem);
  }

  const change: Change = async (work, words) => {
    if (pending) return false;
    setPending(true);
    setDone('');
    setFailed(null);
    try {
      setSaved(await opened(() => work()));
      setDone(words);
      // The button pressed has gone with what it was on, so the keyboard carries on from the words.
      setTimeout(() => status.current?.focus(), 0);
      return true;
    } catch (error) {
      setFailed(refusal(error));
      return false;
    } finally {
      setPending(false);
    }
  };

  // Nothing to offer and nothing to clear up.
  if (!allowed && live === null && draft === null) return null;

  const errors = [
    ...(fileProblem === null ? [] : [{ fieldId: 'css', message: fileProblem }]),
    ...form.errors,
  ];
  return (
    <SettingsCard title={TITLE}>
      {allowed ? (
        <p className="max-w-prose text-body text-muted">
          For a designer who knows CSS, and only when the settings above cannot do it. It changes
          the pages where people look for grants, apply, answer forms and report. It is never on
          this console, or on the portal&apos;s pages for signing in, account safety, agreements and
          consent.
        </p>
      ) : (
        <Notice tone="info" title="This service does not let funders use their own CSS">
          <p>
            Whoever runs it for you has switched it off, so your portal has the look above. You can
            download or remove what you saved.
          </p>
        </Notice>
      )}
      {live !== null && (
        <Live live={live} allowed={allowed} slug={slug} pending={pending} change={change} />
      )}
      {draft !== null && (
        <Draft
          key={draft.id}
          draft={draft}
          allowed={allowed}
          name={name}
          slug={slug}
          pending={pending}
          change={change}
        />
      )}
      {failed !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {failed}
        </p>
      )}
      <SaidNotice ref={status}>{done}</SaidNotice>
      {allowed && (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={`${String(attempt)}-${String(form.attempt)}`} errors={errors} />
          <div>
            <Button
              onClick={() => {
                downloadText(portalCssFileName(slug), starterPortalCss(name));
              }}
            >
              Download a starting file
            </Button>
          </div>
          <FormField
            id="css"
            label="Upload portal stylesheet"
            hint={`A .css file of 64 KB or less. It is saved as a draft${draft === null ? '' : ', in place of the one above'}, and your portal does not change until you publish it.`}
            error={fileProblem ?? form.errorFor('css')}
          >
            <Input
              ref={picker}
              name="css"
              type="file"
              accept=".css,text/css"
              onChange={(event) => {
                void choose(event);
              }}
            />
          </FormField>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Upload as a draft
            </Button>
            {chosen !== null && (
              <p className="text-body text-ink">Ready to upload: {chosen.name}</p>
            )}
          </div>
        </form>
      )}
    </SettingsCard>
  );
}

const load = () => callApi(getPortalCss, {});

export function PortalCssSection() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading your portal's stylesheet" retry={retry}>
      {(settings) => <Editor initial={settings} />}
    </WhenLoaded>
  );
}
