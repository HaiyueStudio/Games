import { pieceOutline } from '../rules/outline';
import { pieceBounds, type Point, type Puzzle } from '../rules/model';

export interface PieceTexture { canvas: HTMLCanvasElement; path: Path2D; padding: number; width: number; height: number; x: number; y: number }
/** Bake edge normals (RG), bevel strength (B), and silhouette coverage (A) once. */
function paintGlassMask(ctx: CanvasRenderingContext2D, path: Path2D, polygon: Point[], bevel: number, impact?: Point): void {
  ctx.save(); ctx.clip(path); ctx.fillStyle = '#808000'; ctx.fill(path);
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!, length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-9) continue;
    const nx = (b.y - a.y) / length, ny = -(b.x - a.x) / length;
    const primary = impact && Math.abs((impact.x - a.x) * (b.y - a.y) - (impact.y - a.y) * (b.x - a.x)) / length < 1e-5;
    const edgeWidth = bevel * (impact ? primary ? 1.3 : .65 : 1);
    const gradient = ctx.createLinearGradient(a.x, a.y, a.x - nx * edgeWidth, a.y - ny * edgeWidth);
    gradient.addColorStop(0, `rgb(${Math.round(128 + nx * 127)},${Math.round(128 + ny * 127)},255)`); gradient.addColorStop(1, '#808000');
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x - nx * edgeWidth, b.y - ny * edgeWidth); ctx.lineTo(a.x - nx * edgeWidth, a.y - ny * edgeWidth); ctx.closePath();
    ctx.fillStyle = gradient; ctx.fill();
  }
  ctx.restore();
}
export function createWholeGlassTexture(puzzle: Puzzle, image: HTMLCanvasElement): PieceTexture {
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  const ctx = canvas.getContext('2d')!, path = new Path2D(); path.rect(0, 0, puzzle.width, puzzle.height);
  ctx.scale(image.width / puzzle.width, image.height / puzzle.height);
  paintGlassMask(ctx, path, [{ x: 0, y: 0 }, { x: puzzle.width, y: 0 }, { x: puzzle.width, y: puzzle.height }, { x: 0, y: puzzle.height }], Math.min(4, puzzle.width * .02, puzzle.height * .02));
  return { canvas, path, padding: 0, width: puzzle.width, height: puzzle.height, x: -puzzle.width / 2, y: -puzzle.height / 2 };
}
export async function loadImage(source: string | File): Promise<HTMLCanvasElement> {
  if (source instanceof File && source.size > 25 * 1024 * 1024) throw new Error('请选择小于 25 MB 的图片');
  let blob: Blob = typeof source === 'string' ? await fetch(source).then(response => {
    if (!response.ok) throw new Error('图片无法读取');
    return response.blob();
  }) : source;
  // Static hosts may serve SVG as octet-stream; our declared vector asset needs its image MIME.
  if (typeof source === 'string' && source.endsWith('.svg')) blob = new Blob([blob], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image(); image.src = url; await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片无法读取');
    const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}
export async function createPieceTextures(puzzle: Puzzle, image: HTMLCanvasElement, current: () => boolean, mask = false): Promise<PieceTexture[]> {
  const scale = Math.min(image.width / puzzle.width, 3);
  const padding = Math.min(puzzle.cellWidth, puzzle.cellHeight) * .3 + 4;
  const textures: PieceTexture[] = [];
  for (const piece of puzzle.pieces) {
    if (!current()) return [];
    const bounds = pieceBounds(puzzle, piece), w = bounds.maxX - bounds.minX, h = bounds.maxY - bounds.minY;
    const path = new Path2D();
    const commands = piece.polygon ? [...piece.polygon.map((p, i) => ({ type: i ? 'L' as const : 'M' as const, p: { x: p.x - bounds.minX, y: p.y - bounds.minY } })), { type: 'Z' as const }]
      : pieceOutline(w, h, piece.edges);
    for (const command of commands) {
      if (command.type === 'M') path.moveTo(command.p.x, command.p.y);
      else if (command.type === 'L') path.lineTo(command.p.x, command.p.y);
      else if (command.type === 'C') path.bezierCurveTo(command.a.x, command.a.y, command.b.x, command.b.y, command.p.x, command.p.y);
      else path.closePath();
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((w + 2 * padding) * scale); canvas.height = Math.ceil((h + 2 * padding) * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(canvas.width / (w + 2 * padding), canvas.height / (h + 2 * padding)); ctx.translate(padding, padding);
    if (puzzle.cutStyle === 'glass' && piece.polygon) {
      paintGlassMask(ctx, path, piece.polygon.map(p => ({ x: p.x - bounds.minX, y: p.y - bounds.minY })), Math.max(.4, Math.min(4, Math.min(puzzle.cellWidth, puzzle.cellHeight) * .07, w * .15, h * .15)),
        puzzle.glassPattern === 'impact-v3' && puzzle.impact ? { x: puzzle.impact.x - bounds.minX, y: puzzle.impact.y - bounds.minY } : undefined);
      textures.push({ canvas, path, padding, width: w + 2 * padding, height: h + 2 * padding, x: bounds.minX - padding, y: bounds.minY - padding });
      if (piece.id % 8 === 7) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      continue;
    }
    const bevel = Math.max(.65, Math.min(1.8, Math.min(w, h) * .022));
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#172a3466'; ctx.shadowBlur = 3.5 * scale;
    ctx.shadowOffsetX = .6 * scale; ctx.shadowOffsetY = 1.8 * scale;
    ctx.fillStyle = '#faf6e9'; ctx.fill(path); ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
    ctx.save(); ctx.clip(path);
    if (mask) { ctx.fillStyle = '#808080'; ctx.fillRect(-padding, -padding, w + 2 * padding, h + 2 * padding); }
    else ctx.drawImage(image, -bounds.minX - puzzle.width / 2, -bounds.minY - puzzle.height / 2, puzzle.width, puzzle.height);
    // Blend light into the local image pixels: soft light keeps colored shoulders
    // saturated, while multiply darkens the picture without a blue/gray outline.
    // Bake once, so dragging needs no extra passes.
    const rim = (offset: number, color: string, width: number, blend: GlobalCompositeOperation) => {
      ctx.save(); ctx.translate(offset, offset); ctx.strokeStyle = color;
      ctx.globalCompositeOperation = blend;
      ctx.lineWidth = width; ctx.stroke(path); ctx.restore();
    };
    rim(bevel * .8, '#ffffffa6', bevel * 1.5, 'soft-light');
    rim(-bevel * .8, '#00000073', bevel * 1.5, 'multiply');
    rim(bevel * .35, '#ffffff26', bevel * .55, 'screen');
    rim(-bevel * .35, '#00000038', bevel * .55, 'multiply');
    // Keep the fine cut inside the image too; an outer stroke would tint the
    // transparent silhouette independently of the source picture.
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = '#00000038'; ctx.lineWidth = .45; ctx.stroke(path);
    ctx.restore();
    textures.push({ canvas, path, padding, width: w + 2 * padding, height: h + 2 * padding, x: bounds.minX - padding, y: bounds.minY - padding });
    // Bound image preparation per frame; textures are prepared once, never during dragging.
    if (piece.id % 8 === 7) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }
  return textures;
}
