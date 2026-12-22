// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, buttonClassName, cx, FormField, Input } from '@pixel-scientists/ui';
import { useEffect, useId, useRef, useState } from 'react';

import { MAX_CAPTION } from '../../contracts/index.ts';
import type { HeldPhoto } from './held.ts';
import { withPhotos } from './held.ts';
import type { Phone } from './phone.ts';
import { drawOn, redrawn } from './photos.ts';
import { counted } from '../words.ts';

const SMALL = 480;

/** The photo itself, unsealed only to be drawn here. */
function Picture({ phone, photo }: { phone: Phone; photo: HeldPhoto }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let current = true;
    const draw = async () => {
      const bytes = await phone.photo(photo.id);
      if (!current || canvas.current === null) return;
      if (bytes === null) throw new Error('The photo is not on this phone.');
      await drawOn(canvas.current, new Blob([bytes], { type: 'image/jpeg' }), SMALL);
    };
    draw().catch(() => {
      if (current) setLost(true);
    });
    return () => {
      current = false;
    };
  }, [phone, photo.id]);
  if (lost) {
    return <p className="text-body font-medium text-danger">This photo could not be shown.</p>;
  }
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={photo.caption === '' ? 'Photo with no description' : photo.caption}
      className="max-h-60 max-w-full self-start rounded-md border border-divider"
    />
  );
}

/** The photos for one question, or for the record where `fieldId` is null. */
export function Photos({
  phone,
  packetId,
  fieldId,
  label,
  help,
  photos,
  room,
  disabled,
}: {
  phone: Phone;
  packetId: string;
  fieldId: string | null;
  label: string;
  help: string;
  /** This question's photos. */
  photos: readonly HeldPhoto[];
  /** How many more the record takes. */
  room: number;
  disabled: boolean;
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const add = async (files: readonly File[]) => {
    setAdding(true);
    setProblem(null);
    try {
      for (const [index, file] of files.slice(0, room).entries()) {
        let bytes;
        try {
          bytes = await redrawn(file);
        } catch {
          setProblem('One of those files is not a picture this phone can open.');
          continue;
        }
        const caption =
          fieldId === null
            ? `Photo ${String(photos.length + index + 1)}`
            : label.slice(0, MAX_CAPTION);
        await phone.addPhoto(packetId, fieldId, caption, bytes);
      }
      if (files.length > room) {
        setProblem(
          `This record takes ${counted(room, 'more photo', 'more photos')}, so the rest were left out.`,
        );
      }
    } catch {
      setProblem('There is no room on this phone for that photo.');
    } finally {
      setAdding(false);
    }
  };

  const full = room <= 0;
  const off = disabled || adding || full;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-body font-medium text-ink">{label}</legend>
      {help !== '' && <p className="text-body text-muted">{help}</p>}
      {photos.map((photo, index) => (
        <div key={photo.id} className="flex flex-col gap-3 rounded-lg border border-divider p-3">
          <Picture phone={phone} photo={photo} />
          <div className="flex items-end gap-2">
            <FormField label="What it shows" className="min-w-0 flex-1">
              <Input
                value={photo.caption}
                maxLength={MAX_CAPTION}
                disabled={disabled}
                onChange={(event) => {
                  const caption = event.currentTarget.value;
                  phone.edit(packetId, (held) =>
                    withPhotos(
                      held,
                      held.photos.map((other) =>
                        other.id === photo.id ? { ...other, caption } : other,
                      ),
                    ),
                  );
                }}
              />
            </FormField>
            <Button
              variant="quiet"
              disabled={disabled}
              onClick={() => {
                void phone.removePhoto(packetId, photo.id);
                input.current?.focus();
              }}
            >
              Remove <span className="sr-only">photo {index + 1}</span>
            </Button>
          </div>
        </div>
      ))}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {full ? (
        <p className="text-body text-muted">This record has no room for more photos.</p>
      ) : (
        <div className="relative">
          {/* The phone offers its camera and its photos. The box covers the button drawn below it. */}
          <input
            ref={input}
            id={inputId}
            type="file"
            accept="image/*"
            multiple
            disabled={off}
            className="peer absolute inset-0 z-10 w-full cursor-pointer opacity-0 disabled:cursor-not-allowed sm:w-auto"
            onChange={(event) => {
              const files = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = '';
              if (files.length > 0) void add(files);
            }}
          />
          <label
            htmlFor={inputId}
            className={cx(
              buttonClassName('secondary'),
              'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus',
              off && 'opacity-60',
            )}
          >
            {adding ? 'Adding' : 'Add photos'}
            {fieldId !== null && <span className="sr-only"> to {label}</span>}
          </label>
        </div>
      )}
    </fieldset>
  );
}
