// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How people reach a form: the link to its page, and the code that shows it
// on the funder's own website (ADR 0035), with how it looks at the widths a
// website gives it.

import { call } from '@pixel-scientists/domain/api';
import { canSee } from '@pixel-scientists/domain/forms';
import type { FormDefinition } from '@pixel-scientists/domain/forms';
import {
  Button,
  Checkbox,
  CopyButton,
  FormField,
  Input,
  Link,
  NotFoundPage,
  Notice,
  PageHeader,
  Panel,
  QrCode,
  qrSquares,
  qrSvg,
  RadioGroup,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { Preview } from '@pixel-scientists/ui/form-builder';
import { useState } from 'react';

import {
  getForm,
  getFormSharing,
  getFormVersion,
  listFormVersions,
} from '../../contracts/index.ts';
import type { Form, FormEmbed, FormSharing } from '../../contracts/index.ts';
import { FormsPage, LinkButton, orMissing, useParam } from '../Page.tsx';
import { FORMS_PATH, formPath, settingsPath } from '../paths.ts';
import { embedCode, FRAME_HEIGHT } from './code.ts';

/** Where an administrator lists the websites. The console has the page, not this tool. */
const WEBSITES_PATH = '/settings/websites';

interface Shared {
  form: Form;
  sharing: FormSharing;
  /** The published form as a person answering sees it, or null before the first version. */
  shown: FormDefinition | null;
}

async function load(formId: string): Promise<Shared | null> {
  const form = await orMissing(call(getForm, { params: { formId } }));
  if (form === null) return null;
  const [sharing, { versions }] = await Promise.all([
    call(getFormSharing, { params: { formId } }),
    call(listFormVersions, { params: { formId } }),
  ]);
  const latest = versions[0];
  if (latest === undefined) return { form, sharing, shown: null };
  const { definition } = await call(getFormVersion, {
    params: { formId, formVersionId: latest.id },
  });
  const sections = definition.sections
    .map((section) => ({
      ...section,
      fields: section.fields.filter((field) => canSee(field, 'respondent')),
    }))
    .filter((section) => section.fields.length > 0);
  return { form, sharing, shown: { sections } };
}

function LinkPanel({ sharing }: { sharing: FormSharing }) {
  return (
    <Panel title="Link to the form">
      <p className="max-w-prose text-body">
        {sharing.anyone
          ? 'Anyone with this link can answer. Put it in an email, a newsletter or a page of your website.'
          : 'People sign in to answer. Someone with no account is asked to make one first.'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 rounded-sm bg-sunken px-2 py-1 text-sm break-all text-ink">
          {sharing.link}
        </code>
        <CopyButton what="link to the form" value={sharing.link} />
      </div>
    </Panel>
  );
}

/** Pixels along each side of the picture, near enough: whole pixels to a square keep every edge sharp. */
const PICTURE_SIDE = 1200;

function save(name: string, file: Blob): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** The code as a PNG, or null where this browser will not draw one. */
function pngOf(value: string): Promise<Blob | null> {
  const { size, dark } = qrSquares(value);
  const scale = Math.floor(PICTURE_SIDE / size);
  const canvas = document.createElement('canvas');
  canvas.width = size * scale;
  canvas.height = size * scale;
  const drawing = canvas.getContext('2d');
  if (drawing === null) return Promise.resolve(null);
  drawing.fillStyle = '#ffffff';
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  drawing.fillStyle = '#000000';
  for (const [x, y] of dark) drawing.fillRect(x * scale, y * scale, scale, scale);
  return new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
}

function QrPanel({ title, link }: { title: string; link: string }) {
  const [problem, setProblem] = useState('');
  // The title as a file name: letters and numbers, in any script, joined by hyphens.
  const name = `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'form'}-QR-code`;

  async function download() {
    setProblem('');
    const file = await pngOf(link);
    if (file === null) setProblem('This browser could not make the picture. Try the SVG instead.');
    else save(`${name}.png`, file);
  }

  return (
    <Panel title="QR code">
      <p className="max-w-prose text-body">
        For a poster, a leaflet or a slide. Someone who points their phone’s camera at it opens the
        form. Print it at least 2 cm wide, keep the white border, and scan it once yourself before
        you print a hundred.
      </p>
      <QrCode
        value={link}
        label="QR code of the link to the form"
        className="h-48 w-48 max-w-full rounded-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void download()}>Download as a picture (PNG)</Button>
        <Button
          onClick={() => {
            setProblem('');
            save(`${name}.svg`, new Blob([qrSvg(link)], { type: 'image/svg+xml' }));
          }}
        >
          Download for print (SVG)
        </Button>
        <p role="status" className="text-body text-danger">
          {problem}
        </p>
      </div>
    </Panel>
  );
}

function Websites({ websites }: { websites: readonly string[] }) {
  const manages = useCan('platform.settings.manage');
  const change = manages ? (
    <Link to={WEBSITES_PATH}>Change the list of websites</Link>
  ) : (
    'An administrator at your organisation can change the list, in Settings.'
  );
  if (websites.length === 0) {
    return (
      <Notice tone="warning" title="No website may show your forms yet">
        <p>
          The code will show an empty box until your website is on the list.{' '}
          {manages ? (
            <Link to={WEBSITES_PATH}>Add your website</Link>
          ) : (
            'Ask an administrator at your organisation to add it, in Settings.'
          )}
        </p>
      </Notice>
    );
  }
  return (
    <div className="flex flex-col gap-2 text-body">
      <p>The code works on these websites only:</p>
      <ul className="list-disc pl-5">
        {websites.map((website) => (
          <li key={website} className="break-all">
            {website}
          </li>
        ))}
      </ul>
      <p className="text-muted">{change}</p>
    </div>
  );
}

function CodePanel({ form, embed }: { form: Form; embed: FormEmbed }) {
  const [title, setTitle] = useState(form.title);
  const [fits, setFits] = useState(true);
  const [height, setHeight] = useState(String(FRAME_HEIGHT.initial));

  const wanted = Number(height);
  const heightProblem =
    fits || (Number.isInteger(wanted) && wanted >= FRAME_HEIGHT.min && wanted <= FRAME_HEIGHT.max)
      ? undefined
      : `Enter a whole number from ${String(FRAME_HEIGHT.min)} to ${String(FRAME_HEIGHT.max)}.`;
  const code = embedCode(embed, {
    title: title.trim() || form.title,
    height: fits || heightProblem !== undefined ? FRAME_HEIGHT.initial : wanted,
    fits,
  });

  return (
    <Panel title="Show the form on your website">
      <Websites websites={embed.websites} />
      <FormField
        label="Name of the form on your page"
        hint="Screen readers say it when someone reaches the form. Nobody else sees it."
        id="share-title"
        className="max-w-xl"
      >
        <Input
          value={title}
          maxLength={200}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
      </FormField>
      <div className="flex max-w-prose flex-col items-start gap-1">
        <Checkbox label="Fit the box to the form" checked={fits} onCheckedChange={setFits} />
        <p className="text-body text-muted">
          Adds a line of script, so nobody has to scroll a box inside your page. Clear this if your
          website does not allow scripts.
        </p>
      </div>
      {!fits && (
        <FormField
          label="Height in pixels"
          hint="A longer form scrolls inside the box."
          id="share-height"
          error={heightProblem}
          className="max-w-xs"
        >
          <Input
            inputMode="numeric"
            value={height}
            onChange={(event) => {
              setHeight(event.target.value);
            }}
          />
        </FormField>
      )}
      <div className="flex flex-col gap-2">
        <h3 id="share-code" className="text-body font-semibold text-ink">
          Code to paste
        </h3>
        <pre
          aria-labelledby="share-code"
          role="group"
          className="rounded-sm bg-sunken p-3 text-sm break-all whitespace-pre-wrap text-ink"
        >
          <code>{code}</code>
        </pre>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton what="code" value={code} />
        </div>
      </div>
      <p className="max-w-prose text-body text-muted">
        In your website’s editor, add an HTML or embed block where the form should go and paste the
        code into it. When you publish a new version of the form, the page shows it without new
        code.
      </p>
    </Panel>
  );
}

const widths = {
  phone: { label: 'A phone', className: 'max-w-[22.5rem]' },
  column: { label: 'A column of text', className: 'max-w-2xl' },
  full: { label: 'The full width of a page', className: 'max-w-full' },
} as const;

type Width = keyof typeof widths;

function PreviewPanel({ definition }: { definition: FormDefinition }) {
  const [width, setWidth] = useState<Width>('column');
  return (
    <Panel title="How it looks">
      <RadioGroup
        legend="Show it as wide as"
        name="share-width"
        value={width}
        onValueChange={(value) => {
          setWidth(value as Width);
        }}
        options={Object.entries(widths).map(([value, { label }]) => ({ value, label }))}
      />
      <div className={`w-full rounded-lg border border-divider p-4 ${widths[width].className}`}>
        <Preview definition={definition} />
      </div>
    </Panel>
  );
}

function OnYourWebsite({ form, sharing }: { form: Form; sharing: FormSharing }) {
  if (!sharing.anyone) {
    return (
      <Panel title="Show the form on your website">
        <p className="max-w-prose text-body">
          Only a form that anyone can answer can go on your website, because people cannot sign in
          from inside another page. Link to the form instead, or change who can answer and publish
          it again.
        </p>
        <div>
          <LinkButton to={settingsPath(form.id)}>Form settings</LinkButton>
        </div>
      </Panel>
    );
  }
  if (sharing.embed === null) {
    return (
      <Panel title="Show the form on your website">
        <p className="max-w-prose text-body">
          This service is not set up to show forms on other websites. Whoever runs it for you can
          turn that on: the self-hosting guide explains how. Until then, link to the form.
        </p>
      </Panel>
    );
  }
  return <CodePanel form={form} embed={sharing.embed} />;
}

function Share({ form, sharing, shown }: Shared) {
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Forms', to: FORMS_PATH },
          { label: form.title, to: formPath(form.id) },
          { label: 'Share' },
        ]}
        title="Share the form"
        description="A link and a QR code to send people, and code that shows the form on your own website."
      />
      {shown === null ? (
        <Notice tone="info" title="Publish the form first">
          <p>
            Nobody can open it until you do. <Link to={formPath(form.id)}>Go back to the form</Link>
          </p>
        </Notice>
      ) : (
        <>
          <LinkPanel sharing={sharing} />
          <QrPanel title={form.title} link={sharing.link} />
          <OnYourWebsite form={form} sharing={sharing} />
          {sharing.anyone && <PreviewPanel definition={shown} />}
        </>
      )}
    </>
  );
}

function Loader({ formId }: { formId: string }) {
  const { state, retry } = useLoad(load, formId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Share the form" />}
      <WhenLoaded state={state} label="Loading the form" retry={retry}>
        {(shared) => (shared === null ? <NotFoundPage /> : <Share {...shared} />)}
      </WhenLoaded>
    </>
  );
}

export default function SharePage() {
  return (
    <FormsPage>
      <Loader formId={useParam('formId')} />
    </FormsPage>
  );
}
