/**
 * Worker entry for the SQL formatter's large inputs.
 *
 * sql-formatter is synchronous and takes tens of seconds on a multi megabyte
 * script, which would lock the tab with no way out. Run here, the page stays
 * responsive, shows progress, and Cancel simply terminates the worker. All of
 * the logic is the pure `formatChunked` from src/tools/sql-formatter; this
 * file only moves messages.
 */
import { ToolError } from "../tools/types";
import { formatChunked, type SqlFormatOpts } from "../tools/sql-formatter/index";

interface WorkerRequest {
  id: number;
  text: string;
  opts: SqlFormatOpts;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

scope.onmessage = (event) => {
  const { id, text, opts } = event.data;
  try {
    const result = formatChunked(text, opts, (progress) => {
      scope.postMessage({ id, progress });
    });
    scope.postMessage({ id, result });
  } catch (e) {
    scope.postMessage({
      id,
      error: {
        message: e instanceof Error ? e.message : String(e),
        fix: e instanceof ToolError ? e.fix : undefined,
      },
    });
  }
};
