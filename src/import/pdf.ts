import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { ReadError, notLoaded, type Page } from './types.ts';

/** The bank locked this PDF. The password is used here on the phone and never kept or sent. */
export class PasswordNeeded extends Error {
  constructor(readonly wrong: boolean) {
    super('password');
  }
}

/**
 * Starts the part that does the reading, next to the page. From its own address it would have no
 * rules at all, because GitHub Pages cannot send any along. Started from inside the page it keeps
 * to the page's rules: it can talk to the family's database and to nobody else, whatever is in it.
 * Null in a browser that cannot do this.
 */
const startInside = (url: string): Promise<Worker | null> =>
  new Promise((resolve) => {
    try {
      const start = new Blob([`import ${JSON.stringify(url)};`], { type: 'text/javascript' });
      const worker = new Worker(URL.createObjectURL(start), { type: 'module' });
      worker.addEventListener('message', () => resolve(worker), { once: true });
      worker.addEventListener('error', () => resolve(null), { once: true });
    } catch {
      resolve(null);
    }
  });

export async function readPdf(file: Blob, password?: string): Promise<Page[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(notLoaded);
  const url = new URL(workerUrl, document.baseURI).href;
  const port = await startInside(url);
  // Without it the reading happens in the page itself, once this file is there.
  if (!port) await import(/* @vite-ignore */ url).catch(notLoaded);
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data, password, worker: port ? pdfjs.PDFWorker.create({ port }) : undefined });
  try {
    const doc = await task.promise;
    const pages: Page[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const top = page.getViewport({ scale: 1 }).height;
      const { items } = await page.getTextContent();
      pages.push(
        items.flatMap((i) => ('str' in i && i.str.trim() ? [{ s: i.str, x: i.transform[4], y: top - i.transform[5], w: i.width }] : [])),
      );
    }
    return pages;
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new PasswordNeeded((error as { code?: number }).code === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    }
    if (error instanceof Error && error.name === 'InvalidPDFException') {
      throw new ReadError('This file is not a PDF the app can open. It may be damaged or only half downloaded.');
    }
    throw error;
  } finally {
    await task.destroy();
    port?.terminate();
  }
}
