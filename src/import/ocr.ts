import type { Worker } from 'tesseract.js';
import type { Word } from './screenshot.ts';
import { ReadError, notLoaded } from './types.ts';

/*
 * Reads the words on a picture, on this device. The reader and its language file are part of
 * the app, so the picture never goes anywhere. The reader also starts from inside the page, so
 * the page's own rule counts for it: it could not send anything to anyone but the family's
 * database, not even if someone had tampered with it.
 */

const home = (name: string) => new URL(`ocr/${name}`, document.baseURI).href;
const LONGEST = 16_000_000;

/** Bigger, grey, dark-on-light and with the contrast stretched, which is what the reader likes. */
async function prepare(file: Blob): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ReadError('This picture could not be opened. Take a new screenshot and add that one.');
  }
  let scale = Math.min(3, Math.max(1, 1800 / bitmap.width));
  scale = Math.min(scale, Math.sqrt(LONGEST / (bitmap.width * bitmap.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = image;
  const counts = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const grey = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
    data[i] = grey;
    counts[grey]++;
  }
  const total = data.length / 4;
  const level = (share: number) => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += counts[v]) >= total * share) return v;
    return 255;
  };
  // Hardly anything is left out: on a screen with few words, even those are less than a hundredth of the picture.
  const [low, middle, high] = [level(0.0001), level(0.5), level(0.9999)];
  const dark = middle < 110;
  const range = Math.max(1, high - low);
  for (let i = 0; i < data.length; i += 4) {
    let v = Math.min(255, Math.max(0, ((data[i] - low) / range) * 255));
    if (dark) v = 255 - v;
    data[i] = data[i + 1] = data[i + 2] = v;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

let ready: Promise<Worker> | null = null;
let report: (share: number) => void = () => {};

async function start(): Promise<Worker> {
  const { OEM, PSM, createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: home('worker.min.js'),
    corePath: home('').replace(/\/$/, ''),
    langPath: home('').replace(/\/$/, ''),
    workerBlobURL: true,
    // Nothing stays behind on the phone.
    cacheMethod: 'none',
    logger: (m) => {
      if (m.status === 'recognizing text') report(m.progress);
    },
  });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  return worker;
}

function reader(): Promise<Worker> {
  ready ??= start().catch((error) => {
    ready = null;
    return notLoaded(error);
  });
  return ready;
}

export async function readPicture(file: Blob, onProgress: (share: number) => void): Promise<Word[]> {
  const canvas = await prepare(file);
  const worker = await reader();
  report = onProgress;
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((p) =>
      p.lines.flatMap((line) =>
        line.words
          .filter((w) => w.text.trim() && w.confidence > 20)
          .map((w) => ({ text: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 })),
      ),
    ),
  );
}

/** Frees the memory the reader uses. */
export async function closeReader(): Promise<void> {
  const worker = ready;
  ready = null;
  await (await worker?.catch(() => null))?.terminate();
}
