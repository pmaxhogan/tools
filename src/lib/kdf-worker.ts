/**
 * Worker entry for the password hasher (bcrypt, argon2, scrypt).
 *
 * A slow key derivation function is slow on purpose, and the wasm it runs in
 * cannot be interrupted from the thread it is on. Run here, the page stays
 * responsive while it works and can terminate the worker to cancel. All of
 * the logic is the pure `run` from src/tools/bcrypt-generator; this file only
 * moves messages.
 */
import { run, type BcryptOpts } from "../tools/bcrypt-generator/index";

interface WorkerRequest {
  id: number;
  input: string;
  opts: BcryptOpts;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

scope.onmessage = (event) => {
  const { id, input, opts } = event.data;
  const started = performance.now();
  run(input, opts).then(
    (result) => scope.postMessage({ id, result, ms: performance.now() - started }),
    (error: unknown) => {
      const e = error as { message?: string; fix?: string };
      scope.postMessage({
        id,
        error: { message: e?.message ?? "The hash could not be computed.", fix: e?.fix },
      });
    },
  );
};
