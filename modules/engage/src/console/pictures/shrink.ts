// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A phone's photo is often 5 MB or more, which is slow for someone reading a
// story on a phone. The browser makes it smaller before it is uploaded, the
// right way up. The server checks and cleans whatever arrives, so a browser
// that can't do this sends the file as it is.

import { MAX_PICTURE_BYTES } from '../../contracts/index.ts';

/** The longest side kept, wide enough for a full page on a sharp screen. */
const LONGEST = 1600;
/** A picture already this small is sent as it is. */
const SMALL = 600 * 1024;

/** The size to draw at: the same shape, with the longest side no more than `longest`. */
export function fitWithin(
  width: number,
  height: number,
  longest: number = LONGEST,
): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const blobOf = (canvas: HTMLCanvasElement, type: string): Promise<Blob | null> =>
  new Promise((resolve) => {
    canvas.toBlob(resolve, type, 0.85);
  });

export async function shrinkPicture(file: File): Promise<File> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const size = fitWithin(picture.width, picture.height);
    if (size.width === picture.width && file.size <= SMALL) return file;
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const pen = canvas.getContext('2d');
    if (pen === null) return file;
    pen.drawImage(picture, 0, 0, size.width, size.height);
    let smaller = await blobOf(canvas, file.type);
    if (smaller !== null && smaller.size > MAX_PICTURE_BYTES && file.type === 'image/png') {
      // A photo saved as PNG: JPEG has no see-through parts, so they turn white and not black.
      pen.globalCompositeOperation = 'destination-over';
      pen.fillStyle = '#ffffff';
      pen.fillRect(0, 0, size.width, size.height);
      smaller = await blobOf(canvas, 'image/jpeg');
    }
    if (smaller === null || smaller.size >= file.size) return file;
    const name =
      smaller.type === file.type ? file.name : `${file.name.replace(/\.[^.]*$/, '')}.jpg`;
    return new File([smaller], name, { type: smaller.type });
  } catch {
    return file;
  }
}
