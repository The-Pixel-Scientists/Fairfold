// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adding a picture to a draft story, or changing what one says. The file is
// uploaded as soon as it is chosen; it joins the story when the form is
// saved, with the words that say what it shows, why the funder may use it,
// and who can be recognised in it.

import { call, ProblemError, upload } from '@pixel-scientists/domain/api';
import { pictureTypes } from '@pixel-scientists/domain/files';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { messages } from '@pixel-scientists/domain/platform';
import {
  CheckboxGroup,
  FormField,
  Input,
  RadioGroup,
  Textarea,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addStoryPicture,
  engageMessages,
  engageRefusals,
  updateStoryPicture,
  uploadStoryPicture,
  usageRights,
} from '../../contracts/index.ts';
import type { PictureChange, Story, StoryPicture } from '../../contracts/index.ts';
import { FormDialog } from '../Page.tsx';
import { naming, topField } from '../problems.ts';
import { usageRightLabels } from '../words.ts';
import { shrinkPicture } from './shrink.ts';

type Upload =
  | { status: 'none' }
  | { status: 'uploading'; name: string }
  | { status: 'failed'; message: string }
  | { status: 'ready'; id: string; name: string };

function PictureFile({
  value,
  onChange,
  error,
}: {
  value: Upload;
  onChange: (value: Upload) => void;
  error: string | undefined;
}) {
  async function choose(file: File) {
    onChange({ status: 'uploading', name: file.name });
    try {
      const stored = await upload(uploadStoryPicture, {}, await shrinkPicture(file));
      onChange({ status: 'ready', id: stored.id, name: file.name });
    } catch (failure) {
      onChange({
        status: 'failed',
        message:
          failure instanceof ProblemError
            ? failure.detail
            : 'The picture was not uploaded. Check your connection and try again.',
      });
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <FormField
        id="fileId"
        label="Picture"
        hint="A JPEG or PNG. Where and when it was taken is removed from the file."
        error={value.status === 'failed' ? value.message : error}
      >
        <Input
          type="file"
          accept={pictureTypes.join(',')}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file !== undefined) void choose(file);
          }}
        />
      </FormField>
      <p role="status" className="text-sm text-muted">
        {value.status === 'uploading' && `Uploading ${value.name}`}
        {value.status === 'ready' && `${value.name} is ready to add`}
      </p>
    </div>
  );
}

export function PictureDialog({
  story,
  picture,
  onSaved,
  onClose,
}: {
  story: Story;
  /** The picture to change, or undefined to add one. */
  picture?: StoryPicture;
  onSaved: (story: Story) => void;
  onClose: () => void;
}) {
  const opened = useOpened(picture);
  const [file, setFile] = useState<Upload>({ status: 'none' });
  const [altText, setAltText] = useState(picture?.altText ?? '');
  const [caption, setCaption] = useState(picture?.caption ?? '');
  const [credit, setCredit] = useState(picture?.credit ?? '');
  const [usageRight, setUsageRight] = useState<string>(picture?.usageRight ?? '');
  const [shows, setShows] = useState(
    picture === undefined ? '' : picture.showsPeople ? 'yes' : 'no',
  );
  const [consentIds, setConsentIds] = useState<string[]>([...(picture?.consentIds ?? [])]);
  // Only someone who agreed to their picture, and still does, can be in one.
  const agreed = story.consents.filter(
    (consent) => consent.coversPictures && consent.withdrawnOn === null && consent.current,
  );

  const form = useSubmit(
    ['fileId', 'altText', 'caption', 'credit', 'usageRight', 'showsPeople', 'consentIds'],
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      if (picture === undefined && file.status !== 'ready') {
        problems.push({
          field: 'fileId',
          message:
            file.status === 'uploading'
              ? 'Wait for the picture to finish uploading.'
              : 'Choose a picture.',
        });
      }
      if (altText.trim() === '')
        problems.push({ field: 'altText', message: engageMessages.altText });
      const right = usageRights.find((value) => value === usageRight);
      if (right === undefined) {
        problems.push({ field: 'usageRight', message: engageMessages.usageRight });
      }
      if (shows === '') {
        problems.push({
          field: 'showsPeople',
          message: 'Say whether anyone in the picture can be recognised.',
        });
      }
      const people = consentIds.filter((id) => agreed.some((consent) => consent.id === id));
      if (shows === 'yes' && people.length === 0) {
        problems.push({
          // With nobody to choose there is no list to go to, so the question itself has the problem.
          field: agreed.length === 0 ? 'showsPeople' : 'consentIds',
          message:
            agreed.length === 0 ? engageRefusals.noPictureConsent : engageRefusals.nameWhoIsShown,
        });
      }
      if (problems.length > 0) {
        throw new ProblemError(400, messages.fixFields, { errors: problems });
      }
      if (right === undefined) return;
      const words: PictureChange = {
        altText,
        caption,
        credit,
        usageRight: right,
        showsPeople: shows === 'yes',
        consentIds: shows === 'yes' ? people : [],
      };
      onSaved(
        picture === undefined
          ? await call(addStoryPicture, {
              params: { storyId: story.id },
              body: { ...words, fileId: file.status === 'ready' ? file.id : '' },
            })
          : await opened((options) =>
              call(
                updateStoryPicture,
                { params: { storyId: story.id, pictureId: picture.id }, body: words },
                options,
              ),
            ),
      );
    }),
  );

  return (
    <FormDialog
      title={picture === undefined ? 'Add a picture' : 'Change this picture'}
      submit={picture === undefined ? 'Add picture' : 'Save'}
      form={form}
      onClose={onClose}
    >
      {picture === undefined && (
        <PictureFile value={file} onChange={setFile} error={form.errorFor('fileId')} />
      )}
      <FormField
        id="altText"
        label="What the picture shows"
        hint="For people who cannot see it. Say who or what is in it and what is happening."
        error={form.errorFor('altText')}
      >
        <Textarea
          rows={2}
          value={altText}
          onChange={(event) => {
            setAltText(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="caption"
        label="Caption (optional)"
        hint="Shown under the picture."
        error={form.errorFor('caption')}
      >
        <Input
          value={caption}
          autoComplete="off"
          onChange={(event) => {
            setCaption(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="credit"
        label="Credit (optional)"
        hint="Who took it, if they want to be named."
        error={form.errorFor('credit')}
      >
        <Input
          value={credit}
          autoComplete="off"
          onChange={(event) => {
            setCredit(event.currentTarget.value);
          }}
        />
      </FormField>
      <RadioGroup
        id="usageRight"
        name="usageRight"
        legend="Why you may use it"
        value={usageRight}
        onValueChange={setUsageRight}
        options={usageRights.map((value) => ({ value, label: usageRightLabels[value] }))}
        error={form.errorFor('usageRight')}
      />
      <RadioGroup
        id="showsPeople"
        name="showsPeople"
        legend="Can anyone in it be recognised?"
        value={shows}
        onValueChange={setShows}
        options={[
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ]}
        error={form.errorFor('showsPeople')}
      />
      {shows === 'yes' && agreed.length > 0 && (
        <CheckboxGroup
          id="consentIds"
          name="consentIds"
          legend="Who can be recognised"
          hint="Everyone in this story who agreed to their picture being used. If someone else is in it, record their consent first."
          values={consentIds}
          onValuesChange={setConsentIds}
          options={agreed.map((consent) => ({
            value: consent.id,
            label: consent.personName ?? 'No name on record',
          }))}
          error={form.errorFor('consentIds')}
        />
      )}
    </FormDialog>
  );
}
