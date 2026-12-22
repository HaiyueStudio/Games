import { BasicMaterial, Camera3D, CartesianTransform3D, Entity, Geometry3D, Mesh3D, World, type HaiyueEngine } from '@haiyue/engine';
import { SphereBoard } from './SphereBoard';
import type { WallpaperAtlas } from './WallpaperAtlas';
import { Render3DSystem } from '@haiyue/engine/systems';
import { RenderIntegration } from '@haiyue/engine/experimental';
import { pieceCenter, rotate, type Group, type Point, type Puzzle } from '../rules/model';
import type { PieceTexture } from './images';

export interface DeskView { x: number; y: number; width: number; height: number; center: Point; scale: number }
export function project(point: Point, view: DeskView): Point {
  return { x: view.x + view.width / 2 + (point.x - view.center.x) * view.scale, y: view.y + view.height / 2 + (point.y - view.center.y) * view.scale };
}
export function unproject(point: Point, view: DeskView): Point {
  return { x: view.center.x + (point.x - view.x - view.width / 2) / view.scale, y: view.center.y + (point.y - view.y - view.height / 2) / view.scale };
}
function plane(width: number, height: number, uv: readonly number[] = [0, 0, 1, 1]): Geometry3D {
  return new Geometry3D({ positions: new Float32Array([-width / 2, height / 2, 0, -width / 2, -height / 2, 0, width / 2, -height / 2, 0, width / 2, height / 2, 0]),
    textureCoordinates: [{ set: 0, data: new Float32Array([uv[0]!, uv[1]!, uv[0]!, uv[3]!, uv[2]!, uv[3]!, uv[2]!, uv[1]!]) }], indices: new Uint16Array([0, 1, 2, 0, 2, 3]), cullMode: 'none' });
}
/** Textured quads, alpha blending, camera projection and GPU resource lifetime are Engine-owned. */
export class JigsawScene {
  readonly sphere?: SphereBoard;
  readonly world = new World('Jigsaw pieces');
  private readonly camera = new Camera3D({ type: 'orthographic', near: .1, far: 2000 });
  private readonly transforms: CartesianTransform3D[] = [];
  private readonly materials: BasicMaterial[] = [];
  private readonly board: CartesianTransform3D;
  private readonly table: CartesianTransform3D;
  private readonly tableMaterial: BasicMaterial;
  private readonly boardMaterial: BasicMaterial;
  private readonly animatedGuide: boolean;
  private readonly pane: { transform: CartesianTransform3D; material: BasicMaterial } | undefined;
  private readonly hitContext = document.createElement('canvas').getContext('2d')!;
  constructor(private readonly engine: HaiyueEngine, readonly puzzle: Puzzle, private readonly textures: PieceTexture[], image: HTMLCanvasElement, private deskTexture: HTMLCanvasElement | GPUTexture, atlas?: WallpaperAtlas) {
    const cameraEntity = new Entity('Jigsaw orthographic camera').addComponent(this.camera).addComponent(new CartesianTransform3D({ position: [0, 0, 1000] }));
    this.world.addEntity(cameraEntity);
    const render = new Render3DSystem(engine, cameraEntity, { loadOp: 'clear', toneMapping: 'none' }); render.transparentSort = true;
    this.world.addSystem(render);
    const table = this.mesh('Puzzle tabletop', 1, 1, deskTexture); this.table = table.transform; this.tableMaterial = table.material;
    if (puzzle.sphere && atlas) {
      this.sphere = new SphereBoard(engine.device, puzzle, atlas);
      const overlay = this.mesh('Spherical puzzle', 1, 1, atlas.texture);
      this.board = overlay.transform; this.boardMaterial = overlay.material; this.animatedGuide = false;
      this.attach(engine);
      return;
    }
    const guide = document.createElement('canvas'); guide.width = image.width; guide.height = image.height;
    const glass = puzzle.cutStyle === 'glass', ctx = guide.getContext('2d')!;
    if (glass) {
      const gradient = ctx.createLinearGradient(0, 0, 0, guide.height); gradient.addColorStop(0, '#162b38'); gradient.addColorStop(1, '#0c1c29');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, guide.width, guide.height);
      ctx.strokeStyle = '#c1e9ff0b'; ctx.lineWidth = .7 * guide.width / puzzle.width;
      for (const piece of puzzle.pieces) if (piece.polygon) {
        if (puzzle.glassPattern === 'impact-v3' && puzzle.impact) {
          for (let i = 0; i < piece.polygon.length; i++) {
            const a = piece.polygon[i]!, b = piece.polygon[(i + 1) % piece.polygon.length]!, length = Math.hypot(b.x - a.x, b.y - a.y);
            if (length < 1e-9) continue;
            const radial = Math.abs((puzzle.impact.x - a.x) * (b.y - a.y) - (puzzle.impact.y - a.y) * (b.x - a.x)) / length < 1e-5;
            ctx.strokeStyle = radial ? '#c1e9ff20' : '#c1e9ff0b'; ctx.lineWidth = (radial ? 1 : .55) * guide.width / puzzle.width;
            ctx.beginPath(); ctx.moveTo((a.x / puzzle.width + .5) * guide.width, (a.y / puzzle.height + .5) * guide.height);
            ctx.lineTo((b.x / puzzle.width + .5) * guide.width, (b.y / puzzle.height + .5) * guide.height); ctx.stroke();
          }
          continue;
        }
        ctx.beginPath(); piece.polygon.forEach((p, i) => { const x = (p.x / puzzle.width + .5) * guide.width, y = (p.y / puzzle.height + .5) * guide.height; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke();
      }
      ctx.strokeStyle = '#93c8d9aa'; ctx.lineWidth = Math.max(2, guide.width * .003); ctx.strokeRect(1.5, 1.5, guide.width - 3, guide.height - 3);
    } else {
      ctx.fillStyle = '#ffedc514'; ctx.fillRect(0, 0, guide.width, guide.height); ctx.globalAlpha = .14; ctx.drawImage(image, 0, 0); ctx.globalAlpha = 1;
      ctx.strokeStyle = '#68462d99'; ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, guide.width - 3, guide.height - 3);
    }
    const board = this.mesh('Image frame', puzzle.width, puzzle.height, !glass && atlas ? atlas.texture : guide, !glass ? atlas?.uv(puzzle.pieces.length) : undefined);
    if (!glass && atlas) board.material.color = [1, 1, 1, .14];
    this.board = board.transform; this.boardMaterial = board.material; this.animatedGuide = !glass && !!atlas;
    for (const piece of puzzle.pieces) {
      const texture = textures[piece.id]!;
      const visual = this.mesh(`Piece ${piece.id}`, texture.width, texture.height, atlas?.texture ?? texture.canvas, atlas?.uv(piece.id));
      this.transforms.push(visual.transform); this.materials.push(visual.material);
    }
    if (glass && atlas) this.pane = this.mesh('Whole glass pane', puzzle.width, puzzle.height, atlas.texture, atlas.uv(puzzle.pieces.length + 1));
    this.attach(engine);
  }
  private attach(engine: HaiyueEngine) {
    const integration = new RenderIntegration(engine, { label: 'Jigsaw.render' });
    this.world.addRuntimeIntegration(integration); integration.registerAll(this.world, () => ({ pass: 'shared' }));
  }
  setAppearance(texture: HTMLCanvasElement | GPUTexture, coolDesk: boolean): void {
    this.deskTexture = texture; this.tableMaterial.texture = texture;
    if (this.sphere) return;
    this.boardMaterial.color = this.puzzle.cutStyle === 'glass' ? [1, 1, 1, 1]
      : coolDesk ? [.75, .9, 1, this.animatedGuide ? .112 : .8] : [1, 1, 1, this.animatedGuide ? .14 : 1];
  }
  private mesh(name: string, width: number, height: number, texture: HTMLCanvasElement | GPUTexture, uv?: readonly number[]) {
    const transform = new CartesianTransform3D(), material = new BasicMaterial({ texture, blending: 'normal', depthWrite: false, cullMode: 'none' });
    this.world.addEntity(new Entity(name).addComponent(transform).addComponent(new Mesh3D(plane(width, height, uv), material)));
    return { transform, material };
  }
  sync(view: DeskView, selected: Group | null, fusion = 0): void {
    const width = this.engine.displayWidth, height = this.engine.displayHeight;
    this.camera.orthoLeft = -width / 2; this.camera.orthoRight = width / 2; this.camera.orthoTop = height / 2; this.camera.orthoBottom = -height / 2;
    // Cover the viewport without stretching the grain. The tabletop stays still while pieces pan/zoom.
    const tableScale = Math.max(width / this.deskTexture.width, height / this.deskTexture.height);
    this.table.setPosition(0, 0, -20);
    if (this.deskTexture instanceof HTMLCanvasElement) this.table.setScale(this.deskTexture.width * tableScale, this.deskTexture.height * tableScale, 1);
    else this.table.setScale(width, height, 1);
    if (this.sphere) {
      const texture = this.sphere.draw(view, selected);
      if (this.boardMaterial.texture !== texture) this.boardMaterial.texture = texture;
      this.board.setPosition(view.x + (view.width - width)/2, (height-view.height)/2 - view.y, 0);
      this.board.setScale(view.width, view.height, 1);
      return;
    }
    const place = (transform: CartesianTransform3D, point: Point, angle: number, z: number) => {
      const p = project(point, view); transform.setPosition(p.x - width / 2, height / 2 - p.y, z);
      transform.setRotation(0, 0, -angle * Math.PI / 2); transform.setScale(view.scale, view.scale, 1);
    };
    place(this.board, { x: 0, y: 0 }, 0, -10);
    [...this.puzzle.groups].sort((a, b) => a.order - b.order).forEach((group, rank) => {
      for (const id of group.pieces) {
        place(this.transforms[id]!, pieceCenter(this.puzzle.pieces[id]!, group), group.angle, rank * .1);
        this.materials[id]!.color = this.puzzle.cutStyle === 'glass' ? [1, 1, 1, fusion >= 1 ? 0 : 1] : group === selected ? [1, 1, 1, 1] : [.94, .94, .94, 1];
      }
    });
    if (this.pane) {
      const group = this.puzzle.groups[0]!;
      this.pane.material.color = [1, 1, 1, fusion > 0 ? 1 : 0];
      place(this.pane.transform, group, group.angle, 1);
    }
  }
  pick(point: Point): Group | null {
    for (const group of [...this.puzzle.groups].sort((a, b) => b.order - a.order)) {
      const local = rotate({ x: point.x - group.x, y: point.y - group.y }, -group.angle);
      for (const id of group.pieces) {
        const texture = this.textures[id]!;
        if (this.hitContext.isPointInPath(texture.path, local.x - texture.x - texture.padding, local.y - texture.y - texture.padding)) return group;
      }
    }
    return null;
  }
  draw(time: number, delta: number): void { this.world.update(time, delta); }
  destroy(): void { this.world.destroy(); this.sphere?.destroy(); }
}
