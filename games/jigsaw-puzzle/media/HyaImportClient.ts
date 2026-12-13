import type { ParsedAnimation } from '@haiyue/animation-spec';
import type { JigsawSaveData } from '../save/saveState';
import type { SavedHya } from './settings';
import { HYA_IMPORT_PROTOCOL, HYA_IMPORT_TIMEOUT_MS, MAX_HYA_IMPORT_BYTES, type HyaImportOperation, type HyaImportRequest, type HyaImportResult } from './hyaImportProtocol';

export interface HyaImportWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: HyaImportRequest, transfers: ArrayBuffer[]): void;
  terminate(): void;
}
const aborted = () => new DOMException('HYA 工作已取消或被新请求替换', 'AbortError');
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';
/** Replies originate from our fixed worker, but reject protocol corruption before handing anything to GPU owners. */
function validDocument(value: unknown): value is ParsedAnimation {
  if (!record(value) || !record(value.canvas)) return false;
  return value.format === 'haiyue-animation' && value.version === '1.0' && ['binary', 'json'].includes(String(value.source))
    && Array.isArray(value.nodes) && value.nodes.length <= 256 && Array.isArray(value.resources) && value.resources.length <= 32
    && Array.isArray(value.tracks) && Array.isArray(value.extensionsUsed) && Array.isArray(value.extensionsRequired) && record(value.extensions)
    && [value.canvas.width, value.canvas.height].every(n => Number.isInteger(n) && Number(n) > 0 && Number(n) <= 8192);
}
function validResult(operation: HyaImportOperation, value: unknown): value is HyaImportResult {
  if (!record(value)) return false;
  if (operation === 'restore') return value.kind === 'restored' && validDocument(value.document);
  if (operation === 'export') return value.kind === 'exported' && value.bytes instanceof ArrayBuffer && value.bytes.byteLength <= MAX_HYA_IMPORT_BYTES;
  if (value.kind === 'animation') return record(value.animation) && typeof value.animation.dataUrl === 'string' && value.animation.dataUrl.length <= 34 * 1024 * 1024 && validDocument(value.document);
  return value.kind === 'puzzle' && record(value.saved) && (value.document === undefined || validDocument(value.document));
}

/** One bounded job; a newer request or cancellation terminates the old worker instead of queueing large media. */
export class HyaImportClient {
  private generation = 0;
  private cancelCurrent: (() => void) | undefined;
  private disposed = false;
  private readonly createWorker: () => HyaImportWorker;
  private readonly timeoutMs: number;
  constructor(createWorker: () => HyaImportWorker = () => new Worker(new URL('./hya-import.worker.js', import.meta.url), { type: 'module', name: 'jigsaw-hya-import' }), timeoutMs = HYA_IMPORT_TIMEOUT_MS) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > HYA_IMPORT_TIMEOUT_MS) throw new Error('HYA worker 超时预算无效');
    this.createWorker = createWorker; this.timeoutMs = timeoutMs;
  }
  async import(bytes: Uint8Array, signal: AbortSignal): Promise<Extract<HyaImportResult, { kind: 'animation' | 'puzzle' }>> {
    if (bytes.byteLength > MAX_HYA_IMPORT_BYTES) throw new Error('HYA 文件超过 60 MB');
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer as ArrayBuffer : bytes.slice().buffer;
    return await this.run({ operation: 'import', bytes: buffer }, signal, [buffer]) as Extract<HyaImportResult, { kind: 'animation' | 'puzzle' }>;
  }
  async restore(animation: SavedHya, signal: AbortSignal): Promise<ParsedAnimation> {
    if (typeof animation.dataUrl !== 'string' || animation.dataUrl.length > 34 * 1024 * 1024) throw new Error('HYA 素材存档超过字节预算');
    const result = await this.run({ operation: 'restore', animation: { dataUrl: animation.dataUrl } }, signal);
    return (result as Extract<HyaImportResult, { kind: 'restored' }>).document;
  }
  async export(saved: JigsawSaveData, signal: AbortSignal): Promise<Uint8Array> {
    const result = await this.run({ operation: 'export', saved }, signal);
    return new Uint8Array((result as Extract<HyaImportResult, { kind: 'exported' }>).bytes);
  }
  private run(payload: { operation: 'import'; bytes: ArrayBuffer } | { operation: 'restore'; animation: SavedHya } | { operation: 'export'; saved: JigsawSaveData }, signal: AbortSignal, transfers: ArrayBuffer[] = []): Promise<HyaImportResult> {
    this.cancelCurrent?.();
    if (this.disposed || signal.aborted) return Promise.reject(aborted());
    const id = ++this.generation;
    return new Promise((resolve, reject) => {
      let worker: HyaImportWorker;
      try { worker = this.createWorker(); } catch (error) { reject(new Error('HYA 解析需要可用的专用 worker', { cause: error })); return; }
      let finished = false;
      const finish = (error?: unknown, result?: HyaImportResult) => {
        if (finished) return; finished = true; clearTimeout(timer); signal.removeEventListener('abort', cancel);
        worker.onmessage = worker.onerror = worker.onmessageerror = null; worker.terminate();
        if (this.cancelCurrent === cancel) this.cancelCurrent = undefined;
        if (error) reject(error); else resolve(result!);
      };
      const cancel = () => finish(aborted());
      const timer = setTimeout(() => finish(new Error('HYA worker 读取超时')), this.timeoutMs);
      this.cancelCurrent = cancel; signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) { cancel(); return; }
      worker.onmessage = event => {
        const response = event.data as { version?: number; id?: number; operation?: string; ok?: boolean; error?: unknown; result?: unknown } | null;
        if (finished || id !== this.generation) return;
        if (!response || response.version !== HYA_IMPORT_PROTOCOL || response.id !== id || response.operation !== payload.operation) { finish(new Error('HYA worker 回包协议无效')); return; }
        if (!response.ok) { finish(new Error(typeof response.error === 'string' ? response.error.slice(0, 400) : 'HYA worker 解析失败')); return; }
        if (!validResult(payload.operation, response.result)) { finish(new Error('HYA worker 回包内容无效')); return; }
        finish(undefined, response.result);
      };
      worker.onerror = () => finish(new Error('HYA worker 加载或解析失败'));
      worker.onmessageerror = () => finish(new Error('HYA worker 数据传输失败'));
      try { worker.postMessage({ ...payload, version: HYA_IMPORT_PROTOCOL, id }, transfers); } catch (error) { finish(error); }
    });
  }
  destroy(): void { if (!this.disposed) { this.disposed = true; this.cancelCurrent?.(); } }
}
