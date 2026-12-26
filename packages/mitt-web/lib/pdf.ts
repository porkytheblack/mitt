import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

// PDFs, read with pdf.js, which loads the first time one is opened.

let pdfjs: Promise<typeof import("pdfjs-dist")> | undefined;

function loadPdfJs() {
  pdfjs ??= import("pdfjs-dist").then((module) => {
    module.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    return module;
  });
  return pdfjs;
}

export interface OpenPdf {
  readonly pages: PDFDocumentProxy;
  /** Lets go of it and its worker. */
  close(): Promise<void>;
}

/** Opens a PDF; fails when it is damaged or needs a password. */
export async function openPdf(bytes: Uint8Array): Promise<OpenPdf> {
  const { getDocument } = await loadPdfJs();
  const loading = getDocument({ data: bytes });
  return { pages: await loading.promise, close: () => loading.destroy() };
}

/** A page as a picture, `width` pixels wide or as large as `longest` allows. */
export async function drawPage(page: PDFPageProxy, fit: { readonly width: number } | { readonly longest: number; readonly most?: number }): Promise<HTMLCanvasElement> {
  const whole = page.getViewport({ scale: 1 });
  const scale = "width" in fit ? fit.width / whole.width : Math.min(fit.most ?? 1, fit.longest / Math.max(whole.width, whole.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}
