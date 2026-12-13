import { decodePuzzleHya, encodeJigsawHya, MAX_HYA_BYTES } from '../save/hya';
import { isJigsawSaveData } from '../save/saveState';
import { isSavedHya } from './settings';
import { readHyaWallpaper } from './hyaSource';
import { HYA_IMPORT_PROTOCOL, type HyaImportRequest, type HyaImportResponse } from './hyaImportProtocol';

/** Pure worker task; the browser host never calls this as a synchronous fallback. */
export function runHyaImportTask(input: unknown): HyaImportResponse {
  const request = input as Partial<HyaImportRequest> | null;
  if (!request || request.version !== HYA_IMPORT_PROTOCOL || !Number.isSafeInteger(request.id) || Number(request.id) < 1
    || !['import', 'restore', 'export'].includes(String(request.operation))) throw new Error('HYA worker 协议无效');
  const base = { version: HYA_IMPORT_PROTOCOL as 1, id: request.id!, operation: request.operation! };
  try {
    if (request.operation === 'import') {
      if (!(request.bytes instanceof ArrayBuffer) || request.bytes.byteLength > MAX_HYA_BYTES) throw new Error('HYA 文件超过 60 MB 或输入无效');
      const decoded = decodePuzzleHya(new Uint8Array(request.bytes));
      return { ...base, ok: true, result: decoded.kind === 'puzzle' && decoded.saved.animation
        ? { ...decoded, document: readHyaWallpaper(decoded.saved.animation) } : decoded };
    }
    if (request.operation === 'restore') {
      if (!isSavedHya(request.animation)) throw new Error('HYA 素材存档无效');
      return { ...base, ok: true, result: { kind: 'restored', document: readHyaWallpaper(request.animation) } };
    }
    if (request.operation !== 'export' || !isJigsawSaveData(request.saved)) throw new Error('拼图 HYA 内容无效');
    const bytes = encodeJigsawHya(request.saved);
    return { ...base, ok: true, result: { kind: 'exported', bytes: bytes.slice().buffer } };
  } catch (error) {
    return { ...base, ok: false, error: (error instanceof Error ? error.message : String(error)).slice(0, 400) };
  }
}

export function hyaImportTransfers(response: HyaImportResponse): ArrayBuffer[] {
  if (!response.ok) return [];
  const result = response.result;
  if (result.kind === 'exported') return [result.bytes];
  const document = result.document;
  // All parsed track views share this canonical backing buffer. Transfer it once with its owner.
  return document?.backingBuffer ? [document.backingBuffer] : [];
}
