import { AlertCircle, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Props = {
  issueId: string;
  token: string;
  /**
   * Per-document seed applied once when the PDF for (issueId, token) finishes loading.
   * Live parent updates from onPageChange must not reload the document.
   */
  initialPage?: number;
  onPageChange: (page: number) => void;
  onClose: () => void;
  onAccessEnded: () => void;
};

export function readerMessage(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  if (/401|unauthorized|reader session|session.*expired|expired.*session/i.test(text)) return "Your reading session has expired. Please reopen the book.";
  if (/403|forbidden|loan.*expired|access.*ended/i.test(text)) return "Your loan no longer permits access to this eBook. Return to My eBooks to review its status.";
  if (/404|not found/i.test(text)) return "This eBook is not currently available.";
  if (/409|415|invalid pdf/i.test(text)) return "The library's eBook file is not currently readable.";
  if (/502|503|504|network|fetch/i.test(text)) return "The library content service could not be reached. Check your connection and try again.";
  if (/416|range/i.test(text)) return "The reader could not recover the requested document range. Please reopen the book.";
  return "The protected document could not be opened. Please try reopening the book.";
}

function accessEnded(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  return /401|403|unauthorized|forbidden|reader session|session.*expired|expired.*session|loan.*expired|access.*ended/i.test(text);
}

function isRenderCancelled(error: unknown) {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /RenderingCancelledException/i.test(name) || /Rendering cancelled/i.test(message);
}

/** Clamp a restored/seed page for a known page count. Invalid values become 1. */
export function clampReaderPage(value: unknown, numPages: number): number {
  const pages = Number.isFinite(numPages) && numPages >= 1 ? Math.floor(numPages) : 1;
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
    return 1;
  }
  return Math.min(value, pages);
}

/**
 * PDF.js document identity is (issueId, token). Page/zoom/initialPage updates must not reload.
 */
export function PdfReader({ issueId, token, initialPage = 1, onPageChange, onClose, onAccessEnded }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<any>();
  const [page, setPage] = useState(() => clampReaderPage(initialPage, Number.MAX_SAFE_INTEGER));
  const [scale, setScale] = useState(1.2);
  const [error, setError] = useState("");
  const [ended, setEnded] = useState(false);
  const [loading, setLoading] = useState(true);
  const onPageChangeRef = useRef(onPageChange);
  const onAccessEndedRef = useRef(onAccessEnded);
  const initialPageRef = useRef(initialPage);
  const lastReportedPageRef = useRef<number | null>(null);

  useEffect(() => { onPageChangeRef.current = onPageChange; }, [onPageChange]);
  useEffect(() => { onAccessEndedRef.current = onAccessEnded; }, [onAccessEnded]);
  useEffect(() => { initialPageRef.current = initialPage; }, [initialPage]);

  // Document load: only when authorized document identity changes.
  useEffect(() => {
    let active = true;
    let loaded: { destroy?: () => void } | undefined;
    setLoading(true);
    setError("");
    setEnded(false);
    setDoc(undefined);
    lastReportedPageRef.current = null;

    const task = pdfjsLib.getDocument({
      url: `/api/reader/${encodeURIComponent(issueId)}/document`,
      httpHeaders: { Authorization: `Bearer ${token}` },
      withCredentials: true,
    });

    task.promise.then(document => {
      if (!active) {
        void document.destroy?.();
        return;
      }
      loaded = document;
      const seeded = clampReaderPage(initialPageRef.current, document.numPages);
      setDoc(document);
      setPage(seeded);
      setLoading(false);
    }).catch(cause => {
      if (!active) return;
      setError(readerMessage(cause));
      setEnded(accessEnded(cause));
      setLoading(false);
    });

    return () => {
      active = false;
      void task.destroy();
      void loaded?.destroy?.();
    };
  }, [issueId, token]);

  // Page render for the active document.
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let cancelled = false;
    let render: { cancel: () => void; promise: Promise<unknown> } | undefined;

    doc.getPage(page).then((pdfPage: any) => {
      if (cancelled) return;
      const viewport = pdfPage.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const element = canvas.current;
      if (!element) return;
      element.width = Math.floor(viewport.width * ratio);
      element.height = Math.floor(viewport.height * ratio);
      element.style.width = `${viewport.width}px`;
      element.style.height = `${viewport.height}px`;
      render = pdfPage.render({
        canvasContext: element.getContext("2d")!,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      });
      return render.promise;
    }).catch((cause: unknown) => {
      if (cancelled || isRenderCancelled(cause)) return;
      setError(readerMessage(cause));
    });

    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [doc, page, scale]);

  // Report meaningful page changes only (not zoom-only updates).
  useEffect(() => {
    if (!doc) return;
    if (lastReportedPageRef.current === page) return;
    lastReportedPageRef.current = page;
    onPageChangeRef.current(page);
  }, [doc, page]);

  if (loading) {
    return (
      <div role="status" aria-live="polite" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <LoaderCircle className="h-10 w-10 animate-spin text-amber-300" aria-hidden="true" />
        <p className="font-semibold">Opening your protected eBook...</p>
        <p className="text-sm text-white/60">Preparing the secure library reader.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <AlertCircle className="h-10 w-10 text-amber-300" aria-hidden="true" />
        <p className="max-w-xl text-lg font-semibold text-white">{error}</p>
        <button
          type="button"
          onClick={() => ended ? onAccessEndedRef.current() : onClose()}
          className="rounded bg-white px-5 py-2.5 font-bold text-[#062d4f] focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          {ended ? "Reopen from My eBooks" : "Return to My eBooks"}
        </button>
      </div>
    );
  }

  const goPrevious = () => setPage(value => Math.max(1, value - 1));
  const goNext = () => setPage(value => Math.min(doc.numPages, value + 1));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div aria-label="PDF reader controls" className="cui-reader-controls">
        <button type="button" disabled={page <= 1} onClick={goPrevious}>Previous</button>
        <button type="button" disabled={page >= doc.numPages} onClick={goNext}>Next</button>
        <label className="sr-only" htmlFor="pdf-page-number">Page number</label>
        <span className="inline-flex items-center gap-1">
          <input
            id="pdf-page-number"
            aria-label="Page number"
            className="w-16 rounded px-2 py-1 text-black"
            type="number"
            min={1}
            max={doc.numPages}
            value={page}
            onChange={event => setPage(clampReaderPage(Number(event.target.value), doc.numPages))}
          />
          <span>/ {doc.numPages}</span>
        </span>
        <button type="button" aria-label="Zoom out" onClick={() => setScale(value => Math.max(.5, value - .2))}>−</button>
        <button type="button" aria-label="Zoom in" onClick={() => setScale(value => Math.min(3, value + .2))}>+</button>
        <button type="button" onClick={() => setScale(1.2)}>Reset zoom</button>
        <button type="button" className="sm:ml-auto" onClick={onClose}>Close reader</button>
      </div>
      <div className="flex-1 overflow-auto bg-zinc-700 p-2 sm:p-4">
        <canvas ref={canvas} aria-label={`PDF page ${page}`} className="mx-auto max-w-full bg-white shadow-xl" />
      </div>
      <div className="bg-zinc-900 p-2 text-center text-xs text-white/60">
        Read-online access is controlled by your active library loan.
      </div>
    </div>
  );
}
