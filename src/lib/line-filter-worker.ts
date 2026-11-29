/**
 * Worker entry for Line Tools.
 *
 * The filter step can run a visitor supplied regular expression, and the
 * JavaScript regex engine cannot be interrupted from the thread it runs on: a
 * pattern that backtracks catastrophically (`(a+)+$` against a long run of
 * a's) would freeze the tab for minutes, and because the pattern lives in the
 * URL fragment a reload would freeze it again. Run here instead, the page can
 * terminate the worker after a time budget and stay responsive. All of the
 * logic is the pure `processLines` from src/tools/line-sorter; this file only
 * moves messages.
 */
import { processLines, type PipelineOpts } from "../tools/line-sorter/pipeline";

interface WorkerRequest {
  id: number;
  input: string;
  opts: PipelineOpts;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

scope.onmessage = (event) => {
  const { id, input, opts } = event.data;
  try {
    scope.postMessage({ id, result: processLines(input, opts) });
  } catch (e) {
    scope.postMessage({
      id,
      error: {
        message: e instanceof Error ? e.message : String(e),
        fix: (e as { fix?: string }).fix,
      },
    });
  }
};
