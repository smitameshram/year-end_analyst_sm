// Bringing data in: text/CSV/ICS/JSON are parsed in the browser; images are
// transcribed by Gemini; PDFs are read in the browser and private pages never leave it.

import { $, announce, toastError } from './dom.js';
import { api } from './api.js';
import { parseFile, parseText, parsePageRanges } from '/shared/parsers.js';
import { splitPrivate } from '/shared/privacy.js';

const MB = 1024 * 1024;
const LIMITS = { text: 2 * MB, image: 5 * MB, pdf: 15 * MB };
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };
const HINT = 'Drop files, images or PDFs here';

const ext = (file) => file.name.toLowerCase().split('.').pop();
const imageType = (file) => (file.type.startsWith('image/') ? file.type : IMAGE_TYPES[ext(file)]);
const isPdf = (file) => file.type === 'application/pdf' || ext(file) === 'pdf';
const setHint = (text) => { document.querySelector('.drop').textContent = text; };

const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = () => reject(new Error('Could not read file'));
  r.readAsDataURL(file);
});

/** Split AI-transcribed entries on [private] markers, like typed text. */
const entriesToItems = (entries, source, kind) => entries.flatMap((e) => {
  const { publicText, privateText } = splitPrivate(e.text);
  return [
    publicText && { date: e.date, source, kind, text: publicText, private: false, meta: {} },
    privateText && { date: e.date, source, kind, text: privateText, private: true, meta: {} },
  ].filter(Boolean);
});

async function imageToItems(file, allPrivate) {
  if (allPrivate) return [{ date: null, source: file.name, kind: 'image', text: `Image ${file.name} (private, not analysed)`, private: true, meta: {} }];
  setHint(`Reading ${file.name}…`);
  try {
    const r = await api('extract', { name: file.name, mimeType: imageType(file), data: await toBase64(file) });
    if (!r.entries.length) throw new Error('no readable text found');
    return entriesToItems(r.entries, file.name, 'image');
  } finally { setHint(HINT); }
}

let pdfjs;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  }
  return pdfjs;
}

/** Ask which pages to keep private. Resolves to a Set of page numbers, or null if cancelled. */
function askPrivatePages(name, pageCount, allPrivate) {
  const dlg = $('pdf-dialog');
  $('pdf-name').textContent = name;
  $('pdf-pages').textContent = pageCount;
  $('pdf-private').value = '';
  $('pdf-all-private').checked = allPrivate;
  $('pdf-error').textContent = '';
  return new Promise((resolve) => {
    const cleanup = () => { $('pdf-form').removeEventListener('submit', onSubmit); dlg.removeEventListener('close', onClose); };
    const onClose = () => { cleanup(); resolve(null); };
    function onSubmit(e) {
      if (e.submitter?.value !== 'ok') return; // Cancel closes the dialog normally
      try {
        const pages = $('pdf-all-private').checked
          ? Array.from({ length: pageCount }, (_, i) => i + 1)
          : parsePageRanges($('pdf-private').value, pageCount);
        cleanup();
        resolve(new Set(pages));
      } catch (err) {
        e.preventDefault(); // keep the dialog open on a typo: never guess which pages are private
        $('pdf-error').textContent = err.message;
      }
    }
    $('pdf-form').addEventListener('submit', onSubmit);
    dlg.addEventListener('close', onClose, { once: true });
    dlg.showModal();
    $('pdf-private').focus();
  });
}

async function pageToPngBase64(page) {
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas.toDataURL('image/png').split(',')[1];
}

async function pdfToItems(file, allPrivate) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const privatePages = await askPrivatePages(file.name, doc.numPages, allPrivate);
  if (!privatePages) { doc.destroy(); return []; }
  const items = [];
  try {
    setHint(`Reading ${file.name} (${doc.numPages} pages)…`);
    // Text layers are extracted for all pages in parallel; only text-less (scanned) pages need the AI.
    const pages = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
      const page = await doc.getPage(i + 1);
      const text = (await page.getTextContent()).items.map((t) => t.str + (t.hasEOL ? '\n' : ' ')).join('').trim();
      return { n: i + 1, page, text };
    }));
    for (const { n, page, text } of pages) {
      const isPrivate = privatePages.has(n);
      const source = `${file.name} p.${n}`;
      if (text.length >= 20) {
        items.push(...parseText(text, source, isPrivate).map((i) => ({ ...i, kind: 'pdf' })));
      } else if (isPrivate) {
        items.push({ date: null, source, kind: 'pdf', text: `Page ${n} of ${file.name} (private, not analysed)`, private: true, meta: {} });
      } else {
        // Scanned page without a text layer: transcribe it as an image (non-private pages only).
        setHint(`Reading scanned page ${n} of ${file.name}…`);
        const r = await api('extract', { name: source, mimeType: 'image/png', data: await pageToPngBase64(page) });
        items.push(...entriesToItems(r.entries, source, 'pdf'));
      }
    }
  } finally {
    setHint(HINT);
    doc.destroy();
  }
  announce(`${file.name}: ${items.length} entries, ${privatePages.size} private page(s)`);
  return items;
}

function tooBig(file, kind) {
  if (file.size <= LIMITS[kind]) return false;
  toastError(`${file.name} is larger than ${LIMITS[kind] / MB} MB.`);
  return true;
}

/** Turn dropped/selected files into evidence items (without ids). Errors are reported per file. */
export async function filesToItems(fileList, allPrivate) {
  const added = [];
  for (const file of fileList) {
    try {
      if (isPdf(file)) { if (!tooBig(file, 'pdf')) added.push(...await pdfToItems(file, allPrivate)); }
      else if (imageType(file)) { if (!tooBig(file, 'image')) added.push(...await imageToItems(file, allPrivate)); }
      else if (!tooBig(file, 'text')) added.push(...parseFile(file.name, await file.text(), { allPrivate }));
    } catch (err) { toastError(`${file.name}: ${err.message}`); }
  }
  return added;
}
