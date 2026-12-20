import type { ParsedAnimation } from '@haiyue/animation-spec';
import { boundTextures, type PuzzleShader } from './hyaShader';

// Read only header ranges. JPEG can have several large metadata segments before its frame.
function imageSize(uri: string): [number, number] {
  const start = uri.indexOf(',') + 1;
  const read = (offset: number, length: number) => {
    const first = start + Math.floor(offset / 3) * 4;
    const last = start + Math.ceil((offset + length) / 3) * 4;
    return atob(uri.slice(first, last)).slice(offset % 3, offset % 3 + length);
  };
  const header = read(0, 30);
  const byte = (i: number) => header.charCodeAt(i);
  const le24 = (i: number) => byte(i) + byte(i + 1) * 256 + byte(i + 2) * 65536;
  const be32 = (i: number) => byte(i) * 16777216 + byte(i + 1) * 65536 + byte(i + 2) * 256 + byte(i + 3);
  if (uri.startsWith('data:image/png;') && header.startsWith('\x89PNG\r\n\x1a\n') && header.slice(12, 16) === 'IHDR')
    return [be32(16), be32(20)];
  if (uri.startsWith('data:image/webp;') && header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') {
    switch (header.slice(12, 16)) {
      case 'VP8X': return [le24(24) + 1, le24(27) + 1];
      case 'VP8L': if (byte(20) === 0x2f && header.length >= 25)
        return [1 + (le24(21) & 0x3fff), 1 + ((le24(22) >> 6) & 0x3fff)];
        break;
      case 'VP8 ': if (header.slice(23, 26) === '\x9d\x01\x2a' && header.length >= 30)
        return [byte(26) + (byte(27) & 63) * 256, byte(28) + (byte(29) & 63) * 256];
    }
  }
  if (uri.startsWith('data:image/jpeg;') && header.startsWith('\xff\xd8')) {
    let offset = 2;
    for (let n = 0; n < 4096; n++) {
      const segment = read(offset, 9);
      if (segment.charCodeAt(0) !== 255) break;
      const marker = segment.charCodeAt(1);
      if (marker === 255) { offset++; continue; }
      const word = (i: number) => segment.charCodeAt(i) * 256 + segment.charCodeAt(i + 1);
      const length = word(2);
      if (!(length >= 2) || marker === 0xda || marker === 0xd9) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8)
        return [word(7), word(5)];
      offset += 2 + length;
    }
  }
  throw new Error('HYA 着色器图片头无效');
}

/** Worker preflight. GPU upload independently checks the browser's decoded dimensions. */
export function checkShaderImages(shader: PuzzleShader, resources: ParsedAnimation['resources'], budget: number) {
  const ids = new Set(boundTextures(shader).map(texture => texture.resources[0]));
  for (const resource of resources) {
    if (!ids.has(resource.id)) continue;
    const [width, height] = imageSize(resource.uri);
    budget -= width * height * 4;
    if (!(width > 0 && height > 0 && width <= 4096 && height <= 4096 && budget >= 0))
      throw new Error('HYA 着色器图片超出拼图渲染预算');
  }
}
