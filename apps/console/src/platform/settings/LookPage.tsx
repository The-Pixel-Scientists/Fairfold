// SPDX-License-Identifier: AGPL-3.0-or-later

import { presetLabels, presets } from '@pixel-scientists/domain/platform';
import type { Preset } from '@pixel-scientists/domain/platform';
import { getTheme, updateTheme } from '@pixel-scientists/domain/platform/settings';
import type { ThemeSettings } from '@pixel-scientists/domain/platform/settings';
import {
  Button,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  RadioGroup,
  useLeaveGuard,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { OpenedAt } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';

import { callApi } from '../../api.ts';
import { useTenantSlug } from '../../tenant.ts';
import { colourProblem, isHexColour } from './colour.ts';
import { LogoSection } from './LogoSection.tsx';
import { LookPreview } from './LookPreview.tsx';
import { useTenantLook } from './look.tsx';
import { PortalCssSection } from './PortalCssSection.tsx';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { StylesheetSection } from './StylesheetSection.tsx';
import { useLoad } from './useLoad.ts';

const FIELDS = ['brandColour', 'preset'] as const;

const presetHints: Record<Preset, string> = {
  standard: 'Small rounded corners on a soft paper page.',
  rounded: 'Larger rounded corners on a warmer page.',
  square: 'Square corners on a neutral grey page.',
};

const presetOptions = presets.map((value) => ({
  value,
  label: presetLabels[value],
  hint: presetHints[value],
}));

function isPreset(value: string): value is Preset {
  return presets.some((preset) => preset === value);
}

/**
 * Sends a change to the look with when the one on the page last changed, so
 * that one from an older page is refused (ADR 0089). The whole look is one
 * record: its colour, preset, stylesheet and logo.
 */
export type SaveLook = (
  send: (options: OpenedAt) => Promise<ThemeSettings>,
) => Promise<ThemeSettings>;

interface LookFormProps {
  /** The look as it is saved. */
  theme: ThemeSettings;
  name: string;
  save: SaveLook;
  onSaved: (theme: ThemeSettings) => void;
}

function LookForm({ theme, name, save, onSaved }: LookFormProps) {
  const slug = useTenantSlug();
  const { refresh } = useTenantLook();
  const input = useRef<HTMLInputElement>(null);
  const formElement = useRef<HTMLFormElement>(null);
  // Set once the person has agreed to replace their stylesheet, for the submit that follows.
  const replaceAgreed = useRef(false);
  const [asking, setAsking] = useState(false);
  const [colour, setColour] = useState(theme.brandColour);
  const [preset, setPreset] = useState<Preset>(theme.preset);
  const [done, setDone] = useState(false);
  // The colour the API or the browser refused on the last attempt, so its words go once the colour changes.
  const [refused, setRefused] = useState<string | null>(null);

  const replacesStylesheet = Boolean(theme.tokens);
  const dirty = colour.toLowerCase() !== theme.brandColour || preset !== theme.preset;
  useLeaveGuard(dirty);

  const form = useSubmit(FIELDS, async () => {
    try {
      const saved = await save((options) =>
        callApi(updateTheme, { body: { brandColour: colour, preset } }, options),
      );
      onSaved(saved);
      setColour(saved.brandColour);
      setDone(true);
      setRefused(null);
      // The page takes the new look as soon as the funder's stylesheet is read again.
      await refresh().catch(() => undefined);
    } catch (error) {
      setRefused(colour);
      throw error;
    }
  });

  const refusal = refused === colour ? form.errorFor('brandColour') : undefined;
  const problem = colourProblem(colour, refusal);
  const passes = isHexColour(colour) && problem === null;
  const message = problem?.message ?? refusal;

  function edit(change: () => void) {
    setDone(false);
    change();
  }

  return (
    <SettingsCard title="Brand colour and preset">
      <form
        ref={formElement}
        noValidate
        onSubmit={(event) => {
          if (replacesStylesheet && !replaceAgreed.current) {
            event.preventDefault();
            setAsking(true);
            return;
          }
          replaceAgreed.current = false;
          form.onSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <FormField
          id="brandColour"
          label="Brand colour"
          hint="A hex code, like #1f4bb8. It colours buttons, links and the current page."
          error={message}
        >
          <div className="flex items-center gap-2">
            <Input
              ref={input}
              name="brandColour"
              value={colour}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="max-w-40 font-mono"
              onChange={(event) => {
                edit(() => {
                  setColour(event.target.value.trim());
                });
              }}
            />
            <input
              type="color"
              aria-label="Choose a colour"
              value={isHexColour(colour) ? colour.toLowerCase() : theme.brandColour}
              onChange={(event) => {
                edit(() => {
                  setColour(event.target.value);
                });
              }}
              className="h-control w-12 shrink-0 cursor-pointer rounded-md border border-edge bg-surface p-1"
            />
          </div>
          <div role="status" className="flex flex-col items-start gap-2 text-body text-ink">
            {problem !== null && (
              <>
                <span className="sr-only">{problem.message}</span>
                <span>{problem.contrast}</span>
                {problem.suggestion !== null && (
                  <Button
                    onClick={() => {
                      edit(() => {
                        setColour(problem.suggestion ?? colour);
                      });
                      input.current?.focus();
                    }}
                  >
                    Use {problem.suggestion}
                  </Button>
                )}
              </>
            )}
            {passes && <span className="text-success">This colour passes the contrast check.</span>}
          </div>
        </FormField>
        <RadioGroup
          legend="Preset"
          name="preset"
          value={preset}
          options={presetOptions}
          error={form.errorFor('preset')}
          onValueChange={(value) => {
            if (isPreset(value)) {
              edit(() => {
                setPreset(value);
              });
            }
          }}
        />
        <div className="flex flex-col gap-2">
          <h3 className="text-body font-medium text-ink">Preview</h3>
          <LookPreview
            look={{ brandColour: passes ? colour.toLowerCase() : theme.brandColour, preset }}
            slug={slug}
            name={name}
            hasLogo={theme.hasLogo}
          />
          {!passes && (
            <p className="text-body text-muted">
              The preview keeps your saved colour until this one passes.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save look
          </Button>
          <p role="status" className="text-body font-medium text-success">
            {done && 'Look saved.'}
          </p>
        </div>
      </form>
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Replace your stylesheet?"
        description="Your look comes from the stylesheet you saved. Saving this preset and brand colour removes the stylesheet. Download it first if you want to keep a copy."
        actions={
          <>
            <Button
              data-autofocus
              onClick={() => {
                setAsking(false);
              }}
            >
              Keep stylesheet
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setAsking(false);
                replaceAgreed.current = true;
                formElement.current?.requestSubmit();
              }}
            >
              Replace stylesheet
            </Button>
          </>
        }
      />
    </SettingsCard>
  );
}

function LookEditor({ initial }: { initial: ThemeSettings }) {
  const slug = useTenantSlug();
  const { tenant } = useTenantLook();
  const [theme, setTheme] = useState(initial);
  const save = useOpened({ updatedAt: initial.updatedAt ?? null });

  /**
   * Taking something away is never refused, so its answer can bring in a
   * colour or preset a colleague has saved, which the form does not show. The
   * next save is then still refused, and says so.
   */
  const takeAway: SaveLook = (send) =>
    save(async (options) => {
      const answer = await send(options);
      const seen = answer.brandColour === theme.brandColour && answer.preset === theme.preset;
      return seen ? answer : { ...answer, updatedAt: theme.updatedAt };
    });

  return (
    <>
      {theme.tokens && (
        <p className="rounded-lg border border-info bg-info-soft p-4 text-body text-ink">
          Your look comes from a stylesheet you saved. The preset and brand colour below are not in
          use until you go back to a preset.
        </p>
      )}
      <LookForm theme={theme} name={tenant?.name ?? slug} save={save} onSaved={setTheme} />
      <StylesheetSection
        theme={theme}
        name={tenant?.name ?? slug}
        save={save}
        takeAway={takeAway}
        onChanged={setTheme}
      />
      <LogoSection
        theme={theme}
        name={tenant?.name ?? slug}
        save={save}
        takeAway={takeAway}
        onChanged={setTheme}
      />
      <PortalCssSection />
    </>
  );
}

const loadTheme = () => callApi(getTheme, {});

function Look() {
  const { state, retry } = useLoad(loadTheme);
  return (
    <WhenLoaded state={state} label="Loading the look" retry={retry}>
      {(theme) => <LookEditor initial={theme} />}
    </WhenLoaded>
  );
}

/** The funder's brand colour, preset and logo, with a preview. */
export default function LookPage() {
  return (
    <SettingsFrame title="Look and logo">
      <Look />
    </SettingsFrame>
  );
}
