import { CARD_CORNER_RADIUS, CARD_TEXTURE_HEIGHT, CARD_TEXTURE_WIDTH } from './cardTextures';

export interface PaintRequest { id: number; source: Blob | ImageBitmap }
export interface PaintResult { id: number; pixels?: Uint8ClampedArray<ArrayBuffer>; width?: number; preview?: Uint8ClampedArray<ArrayBuffer> }

// Rasterize off the animation thread. Reading a scaled HD canvas can stall even
// when the source image has already finished decoding.
const preview = new OffscreenCanvas(CARD_TEXTURE_WIDTH * 2, CARD_TEXTURE_HEIGHT * 2);
const context = preview.getContext('2d', { willReadFrequently: true })!;
const full = new OffscreenCanvas(1, 1);
const original = full.getContext('2d', { willReadFrequently: true })!;
self.onmessage = async ({ data: { id, source } }: MessageEvent<PaintRequest>) => {
  let image: ImageBitmap | undefined;
  try {
    image = source instanceof Blob ? await createImageBitmap(source) : source;
    full.width = image.width; full.height = image.height;
    original.drawImage(image, 0, 0);
    const pixels = original.getImageData(0, 0, full.width, full.height);
    const scale = Math.max(preview.width / image.width, preview.height / image.height);
    const width = image.width * scale, height = image.height * scale;
    context.clearRect(0, 0, preview.width, preview.height);
    context.save();
    try {
      context.beginPath(); context.roundRect(0, 0, preview.width, preview.height, CARD_CORNER_RADIUS * 2); context.clip();
      context.drawImage(full, (preview.width - width) / 2, (preview.height - height) / 2, width, height);
    } finally { context.restore(); }
    const card = context.getImageData(0, 0, preview.width, preview.height);
    self.postMessage({ id, pixels: pixels.data, width: pixels.width, preview: card.data } satisfies PaintResult, { transfer: [pixels.data.buffer, card.data.buffer] });
  } catch {
    self.postMessage({ id } satisfies PaintResult);
  } finally { image?.close(); }
};
