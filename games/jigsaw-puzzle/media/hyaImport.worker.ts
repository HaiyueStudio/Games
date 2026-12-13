import { runHyaImportTask, hyaImportTransfers } from './hyaImportTask';
import type { HyaImportResponse } from './hyaImportProtocol';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: HyaImportResponse, transfers: ArrayBuffer[]): void;
};
scope.onmessage = event => {
  // An invalid envelope terminates the worker with onerror; it never enters the expensive parser.
  const response = runHyaImportTask(event.data);
  scope.postMessage(response, hyaImportTransfers(response));
};
