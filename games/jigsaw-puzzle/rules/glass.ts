import type { Point } from './model';

/** Historical cuts remain available to reconstruct existing saves exactly. */
export function voronoiCells(rows: number, cols: number, width: number, height: number, random: () => number): Point[][] {
  const sites = Array.from({ length: rows * cols }, (_, id) => ({
    x: (id % cols + .15 + random() * .7) * width / cols - width / 2,
    y: (Math.floor(id / cols) + .15 + random() * .7) * height / rows - height / 2,
  }));
  return sites.map((site, id) => {
    let polygon: Point[] = [{ x: -width / 2, y: -height / 2 }, { x: width / 2, y: -height / 2 }, { x: width / 2, y: height / 2 }, { x: -width / 2, y: height / 2 }];
    for (let other = 0; other < sites.length; other++) {
      if (other === id) continue;
      const q = sites[other]!, nx = q.x - site.x, ny = q.y - site.y;
      const d = (q.x * q.x + q.y * q.y - site.x * site.x - site.y * site.y) / 2;
      const next: Point[] = [];
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
        const da = a.x * nx + a.y * ny - d, db = b.x * nx + b.y * ny - d;
        if (da <= 0) next.push(a);
        if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
      }
      polygon = next;
    }
    return polygon;
  });
}

export interface ImpactFracture { cells: Point[][]; impact: Point }
/** A star of radial cracks, staggered cross cracks and the exact rectangular perimeter. */
export function impactFracture(count: number, width: number, height: number, random: () => number): ImpactFracture {
  const origin = { x: (random() - .5) * .22, y: (random() - .5) * .22 };
  const impact = { x: origin.x * width, y: origin.y * height };
  const corners = [{ x: -.5, y: -.5 }, { x: .5, y: -.5 }, { x: .5, y: .5 }, { x: -.5, y: .5 }];
  if (count === 1) return { cells: [corners.map(p => ({ x: p.x * width, y: p.y * height }))], impact };
  const spokes = Math.min(count, Math.max(3, Math.min(18, Math.round(Math.sqrt(count) * 1.65))));
  const turn = Math.PI * 2, phase = random() * turn;
  const angles = Array.from({ length: spokes }, (_, i) => phase + turn * (i + (count === 2 ? 0 : (random() - .5) * .32)) / spokes);
  angles.push(angles[0]! + turn);
  const angleOf = (p: Point) => { let a = Math.atan2(p.y - origin.y, p.x - origin.x); while (a < angles[0]!) a += turn; return a; };
  const rim = (angle: number): Point => {
    const x = Math.cos(angle), y = Math.sin(angle);
    const distance = Math.min(Math.abs(x) < 1e-12 ? Infinity : ((x > 0 ? .5 : -.5) - origin.x) / x,
      Math.abs(y) < 1e-12 ? Infinity : ((y > 0 ? .5 : -.5) - origin.y) / y);
    return { x: origin.x + x * distance, y: origin.y + y * distance };
  };
  const cells: Point[][] = [];
  const innerRadius = Math.min((.5 - Math.abs(origin.x)) * width, (.5 - Math.abs(origin.y)) * height) * .88;
  for (let sector = 0; sector < spokes; sector++) {
    const start = angles[sector]!, end = angles[sector + 1]!;
    const boundary = [rim(start), ...corners.filter(p => angleOf(p) > start + 1e-10 && angleOf(p) < end - 1e-10).sort((a, b) => angleOf(a) - angleOf(b)), rim(end)];
    const layers = Math.floor(count / spokes) + (sector < count % spokes ? 1 : 0);
    const ring = (level: number) => boundary.map(p => {
      const distance = Math.hypot((p.x - origin.x) * width, (p.y - origin.y) * height);
      const radius = innerRadius * (level / layers + Math.sin(angleOf(p) * 7 + level * 3.7 + phase) * .1 / layers);
      const fraction = level === 0 ? 0 : level === layers ? 1 : radius / distance;
      return { x: (origin.x + (p.x - origin.x) * fraction) * width, y: (origin.y + (p.y - origin.y) * fraction) * height };
    });
    for (let layer = 0; layer < layers; layer++) {
      const polygon = [...ring(layer + 1), ...ring(layer).reverse()];
      cells.push(polygon.filter((p, i) => { const q = polygon[(i + polygon.length - 1) % polygon.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-10; }));
    }
  }
  return { cells, impact };
}

function polygonArea(polygon: readonly Point[]): number {
  return Math.abs(polygon.reduce((sum, p, i) => { const q = polygon[(i + 1) % polygon.length]!; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;
}
function clipCell(polygon: readonly Point[], normal: Point, distance: number, side: number): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
    const da = (a.x * normal.x + a.y * normal.y - distance) * side, db = (b.x * normal.x + b.y * normal.y - distance) * side;
    if (da <= 0) result.push(a);
    if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
  }
  return result;
}
/** Split the longest outer shards, accepting only cuts that keep both halves connected. */
export function refinedImpactFracture(count: number, width: number, height: number, random: () => number): ImpactFracture {
  if (count < 8) return impactFracture(count, width, height, random);
  const fracture = impactFracture(Math.max(3, Math.floor(count / 2)), width, height, random);
  const diameter = (polygon: readonly Point[]) => Math.hypot(Math.max(...polygon.map(p => p.x)) - Math.min(...polygon.map(p => p.x)), Math.max(...polygon.map(p => p.y)) - Math.min(...polygon.map(p => p.y)));
  while (fracture.cells.length < count) {
    const index = fracture.cells.map((polygon, index) => ({ index, area: polygonArea(polygon) })).sort((a, b) => b.area - a.area || a.index - b.index)[0]!.index;
    const polygon = fracture.cells[index]!, area = polygonArea(polygon);
    const center = { x: polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length, y: polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length };
    const radial = Math.atan2(center.y - fracture.impact.y, center.x - fracture.impact.x), jitter = (random() - .5) * .22;
    const spanX = Math.max(...polygon.map(p => p.x)) - Math.min(...polygon.map(p => p.x)), spanY = Math.max(...polygon.map(p => p.y)) - Math.min(...polygon.map(p => p.y));
    let best: { halves: [Point[], Point[]]; score: number } | undefined;
    for (const angle of [(spanX >= spanY ? 0 : Math.PI / 2) + jitter, radial + jitter, radial + Math.PI / 2]) {
      const normal = { x: Math.cos(angle), y: Math.sin(angle) }, projections = polygon.map(p => p.x * normal.x + p.y * normal.y);
      let low = Math.min(...projections), high = Math.max(...projections);
      for (let iteration = 0; iteration < 24; iteration++) { const mid = (low + high) / 2; if (polygonArea(clipCell(polygon, normal, mid, 1)) < area / 2) low = mid; else high = mid; }
      const distance = (low + high) / 2;
      const crossings = projections.filter((projection, i) => (projection < distance) !== (projections[(i + 1) % projections.length]! < distance)).length;
      if (crossings !== 2) continue;
      const halves: [Point[], Point[]] = [clipCell(polygon, normal, distance, 1), clipCell(polygon, normal, distance, -1)];
      if (halves.some(half => half.length < 3 || polygonArea(half) < area * .1)) continue;
      const score = Math.max(...halves.map(diameter));
      if (!best || score < best.score) best = { halves, score };
    }
    if (!best) throw new Error('Unable to subdivide a glass shard');
    fracture.cells[index] = best.halves[0]; fracture.cells.push(best.halves[1]);
  }
  return fracture;
}

/** Continuous strike-to-rim rays carry every cross-cut; no unrelated subdivision directions. */
export function radialImpactFracture(count: number, width: number, height: number, random: () => number): ImpactFracture {
  const impact = { x: (random() - .5) * .22 * width, y: (random() - .5) * .22 * height };
  const corners = [{ x: -width / 2, y: -height / 2 }, { x: width / 2, y: -height / 2 }, { x: width / 2, y: height / 2 }, { x: -width / 2, y: height / 2 }];
  if (count === 1) return { cells: [corners], impact };
  const spokes = Math.min(count, Math.max(3, Math.min(24, Math.round(Math.sqrt(count) * 2.6))));
  const turn = Math.PI * 2, phase = random() * turn;
  const angles = Array.from({ length: spokes }, (_, i) => phase + turn * (i + (count === 2 ? 0 : (random() - .5) * .24)) / spokes);
  angles.push(angles[0]! + turn);
  const angleOf = (p: Point) => { let angle = Math.atan2(p.y - impact.y, p.x - impact.x); while (angle < angles[0]!) angle += turn; return angle; };
  const rim = (angle: number): Point => {
    const x = Math.cos(angle), y = Math.sin(angle);
    const distance = Math.min(Math.abs(x) < 1e-12 ? Infinity : ((x > 0 ? width / 2 : -width / 2) - impact.x) / x,
      Math.abs(y) < 1e-12 ? Infinity : ((y > 0 ? height / 2 : -height / 2) - impact.y) / y);
    return { x: impact.x + x * distance, y: impact.y + y * distance };
  };
  const sectors = Array.from({ length: spokes }, (_, i) => {
    const start = angles[i]!, end = angles[i + 1]!;
    const polygon = [impact, rim(start), ...corners.filter(p => angleOf(p) > start + 1e-10 && angleOf(p) < end - 1e-10).sort((a, b) => angleOf(a) - angleOf(b)), rim(end)];
    return { polygon, area: polygonArea(polygon), angle: (start + end) / 2, layers: 1 };
  });
  for (let extra = spokes; extra < count; extra++) {
    const largest = sectors.reduce((a, b) => b.area / b.layers > a.area / a.layers ? b : a);
    largest.layers++;
  }
  const cells: Point[][] = [];
  for (const sector of sectors) {
    const normal = { x: Math.cos(sector.angle), y: Math.sin(sector.angle) };
    const projections = sector.polygon.map(p => p.x * normal.x + p.y * normal.y), low = Math.min(...projections), high = Math.max(...projections);
    const cuts: number[] = [];
    for (let level = 1; level < sector.layers; level++) {
      const target = sector.area * (level + (random() - .5) * .2) / sector.layers;
      let a = low, b = high;
      for (let iteration = 0; iteration < 26; iteration++) { const mid = (a + b) / 2; if (polygonArea(clipCell(sector.polygon, normal, mid, 1)) < target) a = mid; else b = mid; }
      cuts.push((a + b) / 2);
    }
    for (let layer = 0; layer < sector.layers; layer++) {
      let polygon = sector.polygon;
      if (layer < cuts.length) polygon = clipCell(polygon, normal, cuts[layer]!, 1);
      if (layer > 0) polygon = clipCell(polygon, normal, cuts[layer - 1]!, -1);
      cells.push(polygon);
    }
  }
  return { cells, impact };
}

/** Point contacts cannot snap: require an actual shared segment. */
export function shareEdge(a: readonly Point[], b: readonly Point[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!, q = a[(i + 1) % a.length]!, dx = q.x - p.x, dy = q.y - p.y, length = Math.hypot(dx, dy);
    if (length < 1e-7) continue;
    const onLine = b.filter(v => Math.abs((v.x - p.x) * dy - (v.y - p.y) * dx) / length < 1e-6);
    if (onLine.length < 2) continue;
    const offsets = onLine.map(v => ((v.x - p.x) * dx + (v.y - p.y) * dy) / length);
    if (Math.min(length, Math.max(...offsets)) - Math.max(0, Math.min(...offsets)) > 1e-6) return true;
  }
  return false;
}
