/** @vitest-environment jsdom */
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { clampReaderPage } from "./PdfReader";

type MockDoc = {
  numPages: number;
  getPage: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
};

const getDocument = vi.fn();
const destroyLoadingTask = vi.fn();

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: (...args: unknown[]) => getDocument(...args),
}));

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "mock-worker.js",
}));

function createMockDoc(numPages: number, options?: { delayMs?: number; reject?: Error }): {
  doc: MockDoc;
  resolve: () => void;
  promise: Promise<MockDoc>;
} {
  const renderCancel = vi.fn();
  const getPage = vi.fn(async (pageNumber: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 140 * scale }),
    render: () => ({
      cancel: renderCancel,
      promise: Promise.resolve(),
    }),
    pageNumber,
  }));
  const doc: MockDoc = {
    numPages,
    getPage,
    destroy: vi.fn(),
  };

  let resolve!: () => void;
  const promise = new Promise<MockDoc>((res, rej) => {
    const finish = () => {
      if (options?.reject) rej(options.reject);
      else res(doc);
    };
    resolve = finish;
    if (options?.delayMs != null) {
      setTimeout(finish, options.delayMs);
    } else {
      queueMicrotask(finish);
    }
  });

  return { doc, resolve, promise };
}

describe("clampReaderPage", () => {
  it("clamps above numPages to the final page", () => {
    expect(clampReaderPage(99, 4)).toBe(4);
  });

  it("clamps below 1 to page 1", () => {
    expect(clampReaderPage(0, 4)).toBe(1);
    expect(clampReaderPage(-3, 4)).toBe(1);
  });

  it("fails safely for invalid values", () => {
    expect(clampReaderPage(Number.NaN, 4)).toBe(1);
    expect(clampReaderPage(Number.POSITIVE_INFINITY, 4)).toBe(1);
    expect(clampReaderPage(2.5, 4)).toBe(1);
    expect(clampReaderPage("3" as unknown as number, 4)).toBe(1);
    expect(clampReaderPage(null, 4)).toBe(1);
  });
});

describe("PdfReader navigation lifecycle", () => {
  beforeEach(() => {
    getDocument.mockReset();
    destroyLoadingTask.mockReset();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      // minimal 2d context stub
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
  });

  async function mountReader(props?: Partial<{
    issueId: string;
    token: string;
    initialPage: number;
    onPageChange: (page: number) => void;
    numPages: number;
  }>) {
    const { PdfReader } = await import("./PdfReader");
    const onPageChange = props?.onPageChange ?? vi.fn();
    const onClose = vi.fn();
    const onAccessEnded = vi.fn();
    const { doc, promise } = createMockDoc(props?.numPages ?? 4);
    getDocument.mockReturnValue({
      promise,
      destroy: destroyLoadingTask,
    });

    const view = render(
      <PdfReader
        issueId={props?.issueId ?? "issue-a"}
        token={props?.token ?? "token-a"}
        initialPage={props?.initialPage ?? 1}
        onPageChange={onPageChange}
        onClose={onClose}
        onAccessEnded={onAccessEnded}
      />,
    );

    await waitFor(() => expect(screen.queryByText(/Opening your protected eBook/i)).not.toBeInTheDocument());
    return { view, onPageChange, onClose, onAccessEnded, doc, PdfReader };
  }

  it("loads the document once on initial mount", async () => {
    await mountReader();
    expect(getDocument).toHaveBeenCalledTimes(1);
  });

  it("seeds initialPage=2 after document load", async () => {
    const onPageChange = vi.fn();
    await mountReader({ initialPage: 2, onPageChange });
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(onPageChange).toHaveBeenCalledWith(2);
    expect(screen.getByText("/ 4")).toBeInTheDocument();
  });

  it("Next changes page 2 → 3 without reloading the document", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    await mountReader({ initialPage: 2, onPageChange });
    expect(getDocument).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Page number")).toHaveValue(3);
    expect(onPageChange).toHaveBeenCalledWith(3);
    expect(getDocument).toHaveBeenCalledTimes(1);
  });

  it("Previous changes page 3 → 2 without reloading the document", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    await mountReader({ initialPage: 3, onPageChange });

    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(onPageChange).toHaveBeenCalledWith(2);
    expect(getDocument).toHaveBeenCalledTimes(1);
  });

  it("parent rerender with updated initialPage does not reload or reset the page", async () => {
    const user = userEvent.setup();
    const { PdfReader } = await import("./PdfReader");
    const { doc, promise } = createMockDoc(4);
    getDocument.mockReturnValue({ promise, destroy: destroyLoadingTask });

    function Parent() {
      const [page, setPage] = useState(2);
      return (
        <PdfReader
          issueId="issue-a"
          token="token-a"
          initialPage={page}
          onPageChange={setPage}
          onClose={() => undefined}
          onAccessEnded={() => undefined}
        />
      );
    }

    render(<Parent />);
    await waitFor(() => expect(screen.queryByText(/Opening your protected eBook/i)).not.toBeInTheDocument());
    expect(getDocument).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Page number")).toHaveValue(2);

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Page number")).toHaveValue(3);
    expect(getDocument).toHaveBeenCalledTimes(1);

    // Parent now holds page 3 as initialPage; must not reload or snap backward.
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(getDocument).toHaveBeenCalledTimes(1);

    // Changing only the parent's seed after navigation must not reset away from local page.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Page number")).toHaveValue(3);
    expect(getDocument).toHaveBeenCalledTimes(1);
    void doc;
  });

  it("changing only initialPage after active navigation does not reset the page", async () => {
    const user = userEvent.setup();
    const { PdfReader } = await import("./PdfReader");
    const { promise } = createMockDoc(4);
    getDocument.mockReturnValue({ promise, destroy: destroyLoadingTask });
    const onPageChange = vi.fn();

    const { rerender } = render(
      <PdfReader
        issueId="issue-a"
        token="token-a"
        initialPage={1}
        onPageChange={onPageChange}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.queryByText(/Opening your protected eBook/i)).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(getDocument).toHaveBeenCalledTimes(1);

    rerender(
      <PdfReader
        issueId="issue-a"
        token="token-a"
        initialPage={1}
        onPageChange={onPageChange}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(getDocument).toHaveBeenCalledTimes(1);
  });

  it("changing the issue ID loads a new document and reseeds the page", async () => {
    const { PdfReader } = await import("./PdfReader");
    const first = createMockDoc(4);
    const second = createMockDoc(4);
    getDocument
      .mockReturnValueOnce({ promise: first.promise, destroy: destroyLoadingTask })
      .mockReturnValueOnce({ promise: second.promise, destroy: destroyLoadingTask });

    const { rerender } = render(
      <PdfReader
        issueId="issue-a"
        token="token-a"
        initialPage={2}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.getByLabelText("Page number")).toHaveValue(2));
    expect(getDocument).toHaveBeenCalledTimes(1);

    rerender(
      <PdfReader
        issueId="issue-b"
        token="token-a"
        initialPage={3}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.getByLabelText("Page number")).toHaveValue(3));
    expect(getDocument).toHaveBeenCalledTimes(2);
    expect(getDocument.mock.calls[1][0].url).toContain("issue-b");
  });

  it("changing the reader token loads a new authorized document", async () => {
    const { PdfReader } = await import("./PdfReader");
    const first = createMockDoc(4);
    const second = createMockDoc(4);
    getDocument
      .mockReturnValueOnce({ promise: first.promise, destroy: destroyLoadingTask })
      .mockReturnValueOnce({ promise: second.promise, destroy: destroyLoadingTask });

    const { rerender } = render(
      <PdfReader
        issueId="issue-a"
        token="token-a"
        initialPage={1}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.queryByText(/Opening your protected eBook/i)).not.toBeInTheDocument());

    rerender(
      <PdfReader
        issueId="issue-a"
        token="token-b"
        initialPage={1}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(2));
    expect(getDocument.mock.calls[1][0].httpHeaders.Authorization).toBe("Bearer token-b");
  });

  it("reopening/remounting with saved page 3 starts on page 3", async () => {
    const first = await mountReader({ initialPage: 3 });
    expect(screen.getByLabelText("Page number")).toHaveValue(3);
    first.view.unmount();

    await mountReader({ initialPage: 3 });
    expect(screen.getByLabelText("Page number")).toHaveValue(3);
    expect(getDocument).toHaveBeenCalledTimes(2);
  });

  it("initial page above numPages clamps to the final page", async () => {
    await mountReader({ initialPage: 99, numPages: 4 });
    expect(screen.getByLabelText("Page number")).toHaveValue(4);
  });

  it("initial page below 1 clamps to page 1", async () => {
    await mountReader({ initialPage: 0 });
    expect(screen.getByLabelText("Page number")).toHaveValue(1);
  });

  it("invalid initial-page values fail safely to page 1", async () => {
    await mountReader({ initialPage: Number.NaN });
    expect(screen.getByLabelText("Page number")).toHaveValue(1);
  });

  it("Next is disabled on the last page", async () => {
    await mountReader({ initialPage: 4, numPages: 4 });
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("Previous is disabled on page 1", async () => {
    await mountReader({ initialPage: 1 });
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  });

  it("page count displays correctly", async () => {
    await mountReader({ numPages: 4 });
    expect(screen.getByText("/ 4")).toBeInTheDocument();
  });

  it("destroys the loading task on unmount", async () => {
    const mounted = await mountReader();
    mounted.view.unmount();
    expect(destroyLoadingTask).toHaveBeenCalled();
  });

  it("cancels the active render task when the page changes", async () => {
    const user = userEvent.setup();
    const { PdfReader } = await import("./PdfReader");
    const cancel = vi.fn();
    const getPage = vi.fn(async () => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 140 * scale }),
      render: () => ({ cancel, promise: Promise.resolve() }),
    }));
    const doc = { numPages: 4, getPage, destroy: vi.fn() };
    getDocument.mockReturnValue({
      promise: Promise.resolve(doc),
      destroy: destroyLoadingTask,
    });

    render(
      <PdfReader
        issueId="issue-a"
        token="token-a"
        initialPage={1}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.queryByText(/Opening your protected eBook/i)).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("a stale asynchronous load cannot replace the active document", async () => {
    const { PdfReader } = await import("./PdfReader");
    let resolveSlow!: (doc: MockDoc) => void;
    const slowPromise = new Promise<MockDoc>(res => {
      resolveSlow = res;
    });
    const slowDestroy = vi.fn();
    const fast = createMockDoc(4);

    getDocument
      .mockReturnValueOnce({
        promise: slowPromise,
        destroy: destroyLoadingTask,
      })
      .mockReturnValueOnce({
        promise: fast.promise,
        destroy: destroyLoadingTask,
      });

    const { rerender } = render(
      <PdfReader
        issueId="slow-issue"
        token="token-a"
        initialPage={1}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );

    rerender(
      <PdfReader
        issueId="fast-issue"
        token="token-a"
        initialPage={2}
        onPageChange={vi.fn()}
        onClose={() => undefined}
        onAccessEnded={() => undefined}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText("Page number")).toHaveValue(2));
    expect(screen.getByText("/ 4")).toBeInTheDocument();

    const staleDoc = {
      numPages: 9,
      getPage: vi.fn(),
      destroy: slowDestroy,
    };
    resolveSlow(staleDoc);
    await waitFor(() => expect(slowDestroy).toHaveBeenCalled());

    // Still the fast document (4 pages), not the stale 9-page document.
    expect(screen.getByText("/ 4")).toBeInTheDocument();
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(slowDestroy).toHaveBeenCalled();
  });
});

describe("PdfReader parent integration regression", () => {
  beforeEach(() => {
    getDocument.mockReset();
    destroyLoadingTask.mockReset();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
  });

  it("parent page state updates do not reload the PDF document", async () => {
    const user = userEvent.setup();
    const { PdfReader } = await import("./PdfReader");
    const { promise } = createMockDoc(4);
    getDocument.mockReturnValue({ promise, destroy: destroyLoadingTask });

    function Parent() {
      const [page, setPage] = useState(1);
      return (
        <div>
          <span data-testid="parent-page">{page}</span>
          <PdfReader
            issueId="issue-a"
            token="token-a"
            initialPage={page}
            onPageChange={setPage}
            onClose={() => undefined}
            onAccessEnded={() => undefined}
          />
        </div>
      );
    }

    render(<Parent />);
    await waitFor(() => expect(screen.queryByText(/Opening your protected eBook/i)).not.toBeInTheDocument());
    expect(getDocument).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Previous" }));

    expect(screen.getByTestId("parent-page")).toHaveTextContent("2");
    expect(screen.getByLabelText("Page number")).toHaveValue(2);
    expect(getDocument).toHaveBeenCalledTimes(1);
  });
});
