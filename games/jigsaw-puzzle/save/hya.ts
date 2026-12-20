import { ANIMATION_FORMAT, ANIMATION_VERSION, decodeAnimationBinary, encodeAnimationBinary } from '@haiyue/animation-spec';
import { decodeWallpaper, shaderRegistry } from '../media/hyaShader';
import { isJigsawSaveData, type JigsawSaveData } from './saveState';
import { encodeSavedHya, validateHyaWallpaper } from '../media/hyaSource';
import { HYA_DOCUMENT_LIMITS, MAX_HYA_IMPORT_BYTES, hyaBuffer } from '../media/hyaImportProtocol';

export const JIGSAW_HYA_EXTENSION = 'org.haiyue.jigsaw-wallpaper@1';
export const MAX_HYA_BYTES = MAX_HYA_IMPORT_BYTES;
const extensions = shaderRegistry();
extensions.register({ id: JIGSAW_HYA_EXTENSION, validateDocument(data, context) { if (!isJigsawSaveData(data)) context.fail('拼图 HYA 内容无效'); } });
const options = { ...HYA_DOCUMENT_LIMITS, maxInputBytes: MAX_HYA_BYTES, maxMetadataBytes: MAX_HYA_BYTES, extensions };
export function encodeJigsawHya(data: JigsawSaveData): Uint8Array<ArrayBuffer> {
  return new Uint8Array(encodeAnimationBinary({ format: ANIMATION_FORMAT, version: ANIMATION_VERSION, name: '星拼图动态壁纸',
    canvas: { width: data.image.width, height: data.image.height, coordinateSystem: 'screen-y-down' }, duration: 60, frameRate: 30, endBehavior: 'loop',
    nodes: [{ id: 'wallpaper' }], extensionsUsed: [JIGSAW_HYA_EXTENSION], extensionsRequired: [JIGSAW_HYA_EXTENSION],
    extensions: { [JIGSAW_HYA_EXTENSION]: data } }, options));
}
export function decodeJigsawHya(bytes: Uint8Array): JigsawSaveData {
  if (bytes.byteLength > MAX_HYA_BYTES) throw new Error('HYA 文件超过 60 MB');
  const document = decodeAnimationBinary(hyaBuffer(bytes), options);
  return readPuzzleSave(document);
}
function readPuzzleSave(document: ReturnType<typeof decodeAnimationBinary>): JigsawSaveData {
  if (!document.extensionsRequired.includes(JIGSAW_HYA_EXTENSION)) throw new Error('请选择星拼图导出的 HYA 文件');
  const data: unknown = document.extensions[JIGSAW_HYA_EXTENSION];
  if (!isJigsawSaveData(data)) throw new Error('拼图 HYA 内容无效');
  return data;
}
export function decodePuzzleHya(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_HYA_BYTES) throw new Error('HYA 文件超过 60 MB');
  const document = decodeWallpaper(hyaBuffer(bytes), buffer => decodeAnimationBinary(buffer, options));
  if (document.extensionsRequired?.includes(JIGSAW_HYA_EXTENSION)) return { kind: 'puzzle' as const, saved: readPuzzleSave(document) };
  validateHyaWallpaper(document);
  return { kind: 'animation' as const, animation: encodeSavedHya(bytes), document };
}
