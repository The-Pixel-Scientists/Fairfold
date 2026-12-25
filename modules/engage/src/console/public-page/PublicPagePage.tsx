// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The public page of what the funder funds, as staff look after it (#400):
// its words and what it shows, publishing and taking down, the awards it
// lists with the ones kept off it, and its history.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber, messages } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  PageHeader,
  Panel,
  Stats,
  Tag,
  Textarea,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  engageMessages,
  engageRefusals,
  publishPublicPage,
  unpublishPublicPage,
  updatePublicPage,
} from '../../contracts/index.ts';
import type { PageSettings, PublicPage } from '../../contracts/index.ts';
import { PublicPageHistory } from '../History.tsx';
import { loadPublicPage } from '../loaders.ts';
import { ConfirmDialog, EngageSections, Gate, Section } from '../Page.tsx';
import { ENGAGE_PATH } from '../paths.ts';
import { naming, topField } from '../problems.ts';
import { Awards } from './Awards.tsx';

function Settings({
  page,
  opened,
  onSaved,
}: {
  page: PublicPage;
  opened: ReturnType<typeof useOpened>;
  onSaved: (page: PublicPage) => void;
}) {
  const [settings, setSettings] = useState<PageSettings>(page.settings);
  const [saved, setSaved] = useState(false);
  const change = (part: Partial<PageSettings>) => {
    setSaved(false);
    setSettings((now) => ({ ...now, ...part }));
  };
  const form = useSubmit(
    ['heading', 'introduction', 'showStories', 'awardsFrom'],
    naming(topField, async () => {
      setSaved(false);
      const problems = [
        ...(settings.heading.trim() === ''
          ? [{ field: 'heading', message: engageMessages.pageHeading }]
          : []),
        ...(!settings.showStories && !settings.showAwards
          ? [{ field: 'showStories', message: engageRefusals.pageShowsNothing }]
          : []),
      ];
      if (problems.length > 0) {
        throw new ProblemError(400, messages.fixFields, { errors: problems });
      }
      onSaved(await opened((options) => call(updatePublicPage, { body: settings }, options)));
      setSaved(true);
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="heading" label="Heading" error={form.errorFor('heading')}>
        <Input
          value={settings.heading}
          autoComplete="off"
          onChange={(event) => {
            change({ heading: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="introduction"
        label="Introduction (optional)"
        hint="A few sentences on what you fund and why."
        error={form.errorFor('introduction')}
      >
        <Textarea
          rows={5}
          value={settings.introduction}
          onChange={(event) => {
            change({ introduction: event.currentTarget.value });
          }}
        />
      </FormField>
      <fieldset className="flex flex-col items-start gap-1">
        <legend className="mb-1 text-body font-medium text-ink">What the page shows</legend>
        <Checkbox
          id="showStories"
          label="Published stories"
          checked={settings.showStories}
          onCheckedChange={(showStories) => {
            change({ showStories });
          }}
        />
        <Checkbox
          label="Awards, once they are released to the applicant"
          checked={settings.showAwards}
          onCheckedChange={(showAwards) => {
            change({ showAwards });
          }}
        />
        {settings.showAwards && (
          <>
            <Checkbox
              label="How much each award was for"
              checked={settings.showAmounts}
              onCheckedChange={(showAmounts) => {
                change({ showAmounts });
              }}
            />
            <Checkbox
              label="Awards to people, listed as “An individual” and never by name"
              checked={settings.includeIndividuals}
              onCheckedChange={(includeIndividuals) => {
                change({ includeIndividuals });
              }}
            />
          </>
        )}
        {form.errorFor('showStories') !== undefined && (
          <p className="text-body font-medium text-danger">{form.errorFor('showStories')}</p>
        )}
      </fieldset>
      {settings.showAwards && (
        <DateInput
          id="awardsFrom"
          legend="Show awards from (optional)"
          hint="Leave this empty to show every award."
          error={form.errorFor('awardsFrom')}
          value={settings.awardsFrom}
          onChange={(awardsFrom) => {
            change({ awardsFrom });
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save
        </Button>
        <p role="status" className="text-body text-muted">
          {saved && (page.published ? 'Saved. The page has changed.' : 'Saved.')}
        </p>
      </div>
    </form>
  );
}

function View({ initial }: { initial: PublicPage }) {
  const [page, setPage] = useState(initial);
  const opened = useOpened(initial);
  /**
   * Shows what publishing or an award kept off it left. The words in the form
   * go on from there, unless somebody has changed the page's own since.
   */
  const follow = async (next: PublicPage) => {
    if (JSON.stringify(next.settings) === JSON.stringify(page.settings)) {
      await opened(() => Promise.resolve(next));
    }
    setPage(next);
  };
  const [asking, setAsking] = useState<'publish' | 'unpublish' | null>(null);
  const close = () => {
    setAsking(null);
  };
  const { figures, settings } = page;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: 'Public page' }]}
        title="Public page"
        eyebrow={
          <Tag tone={page.published ? 'success' : 'neutral'}>
            {page.published ? 'Published' : 'Not published'}
          </Tag>
        }
        description="A page on your portal that tells anyone what you fund. It is made only from awards you have released and stories you have published."
        actions={
          page.published ? (
            <Button
              onClick={() => {
                setAsking('unpublish');
              }}
            >
              Take the page down
            </Button>
          ) : (
            page.id !== null && (
              <Button
                variant="primary"
                onClick={() => {
                  setAsking('publish');
                }}
              >
                Publish the page
              </Button>
            )
          )
        }
      >
        <EngageSections />
      </PageHeader>
      {page.published ? (
        <p className="text-body text-ink">
          Anyone can read it at{' '}
          <a
            href={page.address}
            className="break-words underline decoration-current/45 underline-offset-[0.22em]"
          >
            {page.address}
          </a>
          . A change can take five minutes to reach someone who has just read it.
        </p>
      ) : (
        <Notice tone="info" title="Nobody outside can see this page yet">
          {page.id === null
            ? 'Check the words and what it shows, save them, then publish it.'
            : 'Look through the awards it will list, then publish it.'}
        </Notice>
      )}
      <Stats
        label={page.published ? 'On the page now' : 'What the page would show'}
        items={[
          { label: 'Awards', value: formatNumber(figures.awards) },
          { label: 'Stories', value: formatNumber(figures.stories) },
          { label: 'Awards kept off it', value: formatNumber(figures.heldBack) },
        ]}
      />
      <Panel title="Words and what it shows">
        <Settings page={page} opened={opened} onSaved={setPage} />
      </Panel>
      <Section title="Awards">
        {page.hasGrants ? (
          <Awards
            key={JSON.stringify(settings)}
            shown={settings.showAwards}
            onChanged={() => {
              void loadPublicPage().then(follow, () => undefined);
            }}
          />
        ) : (
          <p className="text-body text-muted">
            Grant-making is not switched on, so there are no awards to list.
          </p>
        )}
      </Section>
      {page.id !== null && <PublicPageHistory />}
      {asking === 'publish' && (
        <ConfirmDialog
          title="Publish this page?"
          description="Anyone can read it, without signing in, and search engines can list it. New awards and stories join it as you release and publish them."
          submit="Publish the page"
          onClose={close}
          action={async () => {
            await follow(await call(publishPublicPage, {}));
            close();
          }}
        />
      )}
      {asking === 'unpublish' && (
        <ConfirmDialog
          title="Take this page down?"
          description="Nobody outside can read it until you publish it again. Its words and the awards you kept off it stay as they are."
          submit="Take the page down"
          tone="danger"
          onClose={close}
          action={async () => {
            await follow(await call(unpublishPublicPage, {}));
            close();
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadPublicPage);
  return (
    <WhenLoaded state={state} label="Loading the public page" retry={retry}>
      {(page) => <View initial={page} />}
    </WhenLoaded>
  );
}

/** How the page of what the funder funds is set up. */
export default function PublicPagePage() {
  return (
    <Gate permission="engage.page.manage" title="Public page">
      <Loaded />
    </Gate>
  );
}
