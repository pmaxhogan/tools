/**
 * Worker entry for the regex tester.
 *
 * The JavaScript regex engine cannot be interrupted from the thread it runs
 * on, so a pattern that backtracks catastrophically would freeze the tab for
 * as long as it takes. Run here instead, the page can terminate the worker
 * after a timeout and stay responsive. All of the logic is the pure
 * `evaluateRegex` from src/tools/regex-tester; this file only moves messages.
 */
import { evaluateRegex, type RegexEvaluationRequest } from "../tools/regex-tester/index";

interface WorkerRequest extends RegexEvaluationRequest {
  id: number;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

scope.onmessage = (event) => {
  const { id, ...request } = event.data;
  scope.postMessage({ id, result: evaluateRegex(request) });
};
