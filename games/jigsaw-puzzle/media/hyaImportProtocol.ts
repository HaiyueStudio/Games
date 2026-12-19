import type { ParsedAnimation } from '@haiyue/animation-spec';
import type { JigsawSaveData } from '../save/saveState';
import type { SavedHya } from './settings';

export const HYA_IMPORT_PROTOCOL = 1;
export const MAX_HYA_IMPORT_BYTES = 60 * 1024 * 1024;
export const HYA_IMPORT_TIMEOUT_MS = 30000;
export const HYA_DOCUMENT_LIMITS = { maxNodes: 256, maxComponents: 512, maxResources: 32 } as const;

/** Reuse owned buffers. Copy only subviews (including pooled Node buffers) and shared storage. */
export function hyaBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer;
  return new Uint8Array(bytes).buffer;
}

export type HyaImportOperation = 'import' | 'restore' | 'export';
export type HyaImportRequest = { version: 1; id: number } & (
  | { operation: 'import'; bytes: ArrayBuffer }
  | { operation: 'restore'; animation: SavedHya }
  | { operation: 'export'; saved: JigsawSaveData });
export type HyaImportResult =
  | { kind: 'animation'; animation: SavedHya; document: ParsedAnimation }
  | { kind: 'puzzle'; saved: JigsawSaveData; document?: ParsedAnimation }
  | { kind: 'restored'; document: ParsedAnimation }
  | { kind: 'exported'; bytes: ArrayBuffer };
export type HyaImportResponse = { version: 1; id: number; operation: HyaImportOperation } & (
  | { ok: true; result: HyaImportResult }
  | { ok: false; error: string });
