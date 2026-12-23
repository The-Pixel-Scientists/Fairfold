// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Photos are drawn again before a phone keeps them (ADR 0080): smaller, the
// right way up, and without the place, time and phone a camera hides in one.

const LONGEST_SIDE = 2048;
const QUALITY = 0.85;

/** The size to draw at, with the longest side at most `longest`. */
export function fitted(width: number, height: number, longest = LONGEST_SIDE) {
  const scale = Math.min(1, longest / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Draws an image onto `canvas`, no larger than `longest` on its longest side. */
export async function drawOn(
  canvas: HTMLCanvasElement,
  image: Blob,
  longest = LONGEST_SIDE,
): Promise<void> {
  const bitmap = await createImageBitmap(image, { imageOrientation: 'from-image' });
  const { width, height } = fitted(bitmap.width, bitmap.height, longest);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('The browser gave no canvas.');
  // A see-through picture would turn black as a JPEG.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
}

/** The photo as a smaller JPEG with nothing hidden in it. Rejects for a file that is not a picture. */
export async function redrawn(file: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = document.createElement('canvas');
  await drawOn(canvas, file);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', QUALITY);
  });
  if (blob === null) throw new Error('The browser could not draw the photo.');
  return new Uint8Array(await blob.arrayBuffer());
}
