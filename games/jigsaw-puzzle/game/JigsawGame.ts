import { World } from '@haiyue/engine';
import { RenderIntegration } from '@haiyue/engine/experimental';
import { IndexedDbSaveBackend } from '@haiyue/engine/save';
import { GameEngine } from '../../session/GameEngine';
import { gameSession } from '../../session/SessionPause';
import { guardQueuedPointerCapture } from '../../shared/input/pointerCapture';
import { SingleSlotGameSave, type AutoSaveStatus } from '../../save/SingleSlotGameSave';
import { isJigsawPreferences, type JigsawPreferences } from '../save/preferences';
import { captureJigsawSave, isJigsawSaveData, restoreJigsawPuzzle, type JigsawSaveData, type JigsawSavedImage } from '../save/saveState';
import { arrangeGroups, createPuzzle, isGroupPlaced, isPuzzleComplete, placedPieces, pieceCenter, puzzleBounds, rotateGroup, snapGroup, type Group, type Point } from '../rules/model';
import { JigsawScene, project, unproject, type DeskView } from '../rendering/JigsawScene';
import { createPieceTextures, loadImage } from '../rendering/images';
import { JigsawHud, type Action } from '../ui/JigsawHud';
import { loadWoodUi } from '../ui/woodSkin';
import { JigsawAudio } from '../audio/JigsawAudio';
import { JigsawBrowserAudio } from '../audio/browser';
import { createWoodDeskTexture } from '../rendering/woodDesk';
import { WallpaperAtlas } from '../rendering/WallpaperAtlas';
import { defaultWallpaper, isDynamic, type WallpaperSettings, type SavedVideo } from '../media/settings';
import { PuzzleVideo, readVideo } from '../media/video';
import { decodeJigsawHya, encodeJigsawHya, MAX_HYA_BYTES } from '../save/hya';
import { GlassFusion } from '../rendering/GlassFusion';

export class JigsawGame {
  private readonly engine: GameEngine;
  private hudWorld = new World('Jigsaw GUI');
  private readonly lifetime = new AbortController();
  private readonly audioBackend = new JigsawBrowserAudio();
  private readonly audio = new JigsawAudio(this.audioBackend);
  private readonly fusion = new GlassFusion();
  private unregisterSession: (() => void) | null = null;
  private readonly preferences = new SingleSlotGameSave<JigsawPreferences>({ gameId: 'jigsaw-puzzle', name: '拾光拼图设置', validateData: isJigsawPreferences });
  private readonly saveBackend = new IndexedDbSaveBackend();
  private saveStatus: AutoSaveStatus = 'idle';
  private readonly saves = new SingleSlotGameSave<JigsawSaveData>({ gameId: 'jigsaw-puzzle', name: '拾光拼图进度', backend: this.saveBackend,
    validateData: isJigsawSaveData, onStatus: status => {
      this.saveStatus = status;
      if (!this.disposed) this.hud?.setSaveStatus(status);
    } });
  private readonly observer: ResizeObserver;
  private readonly restorePointerCapture: () => void;
  private hud!: JigsawHud;
  private wood!: HTMLImageElement;
  private deskTexture!: HTMLCanvasElement;
  private scene: JigsawScene | null = null;
  private image!: HTMLCanvasElement;
  private savedImage: JigsawSavedImage | null = null;
  private seed = 0;
  private wallpaper: WallpaperSettings = defaultWallpaper();
  private videoData: SavedVideo | undefined;
  private video: PuzzleVideo | undefined;
  private atlas: WallpaperAtlas | undefined;
  private motion = true;
  private pointer: Point = { x: .5, y: .5 };
  private selected: Group | null = null;
  private view: DeskView = { x: 0, y: 0, width: 1, height: 1, center: { x: 0, y: 0 }, scale: 1 };
  private fitScale = 1;
  private busy = false;
  private disposed = false;
  private generation = 0;
  private importError: string | null = null;
  private drag: { id: number; group: Group | null; offset: Point; last: Point; before: Point & { angle?: number } } | null = null;
  constructor(private readonly canvas: HTMLCanvasElement, private readonly upload: HTMLInputElement) {
    this.restorePointerCapture = guardQueuedPointerCapture(canvas);
    this.engine = new GameEngine({ canvas, msaaSamples: 4, clearColor: { r: .84, g: .76, b: .63, a: 1 }, devicePixelRatio: () => Math.min(devicePixelRatio || 1, 2) });
    this.observer = new ResizeObserver(() => this.resize());
  }
  async init(): Promise<void> {
    const [, wood] = await Promise.all([this.engine.init(), loadWoodUi(), this.audioBackend.load(this.lifetime.signal)]);
    if (this.disposed) return; this.wood = wood; this.deskTexture = createWoodDeskTexture(wood);
    this.createHud();
    this.busy = true; this.hud.setBusy(true);
    this.bindInput(); this.observer.observe(this.canvas); this.resize();
    this.unregisterSession = gameSession.register({ pause: () => { this.cancelDrag(); this.audio.pause(); this.video?.setPlaying(false); }, resume: () => { if (!document.hidden) this.audio.resume(); } });
    this.engine.on('update', e => {
      this.audio.update(Math.min(.05, e.detail.delta / 1000));
      const playing = this.motion && !gameSession.paused && !document.hidden && !this.busy;
      if (this.scene?.puzzle.cutStyle === 'glass') {
        const phase = this.fusion.phase;
        this.fusion.update(isPuzzleComplete(this.scene.puzzle) && !this.drag, this.scene.puzzle.groups.length, e.detail.delta / 1000, playing);
        if (phase !== this.fusion.phase) { this.refresh(); if (this.fusion.phase === 'whole') this.saveProgress(); }
      }
      this.video?.setPlaying(playing);
      this.atlas?.update(e.detail.delta, this.wallpaper, this.pointer, playing, this.video?.element, false, this.view, this.fusion.progress);
      this.scene?.sync(this.view, this.selected, this.fusion.progress); this.scene?.draw(e.detail.time, e.detail.delta);
      this.hudWorld.update(e.detail.time, e.detail.delta);
    });
    this.engine.run();
    // The save owner reports read errors and blocks writes to the unread slot.
    // Keep playing with the visible error status when browser storage is unavailable.
    const [preferences, saved] = await Promise.all([this.preferences.load().catch(() => null), this.saves.load().catch(() => null)]);
    if (this.disposed) return;
    if (preferences) { this.hud.rows.setValue(preferences.rows); this.hud.cols.setValue(preferences.cols); this.hud.rotation.setChecked(preferences.allowRotation); }
    this.busy = false;
    if (saved) {
      try { await this.restart(saved.image.dataUrl, saved); }
      catch (error) {
        console.warn('[jigsaw-puzzle save] 存档图片无法恢复，重新开始。', error);
        await this.saves.clear().catch(() => {});
        await this.restart('./assets/alpine-lake.svg');
      }
    } else await this.restart('./assets/alpine-lake.svg');
    if (new URLSearchParams(location.search).has('verify') || new URLSearchParams(location.search).has('gamepadVerify')) {
      Object.defineProperty(window, '__jigsaw', { configurable: true, get: () => this.snapshot() });
    }
  }
  private createHud(): void {
    this.hud = new JigsawHud(this.engine, this.hudWorld, this.wood, action => this.action(action), () => this.audio.emit('ui-click'));
    this.hud.setSaveStatus(this.saveStatus);
    const integration = new RenderIntegration(this.engine, { label: 'Jigsaw.GUI' });
    this.hudWorld.addRuntimeIntegration(integration); integration.registerAll(this.hudWorld, () => ({ pass: 'shared' }));
  }
  private async restart(source?: string | File, saved?: JigsawSaveData): Promise<void> {
    if (this.busy || this.disposed) return;
    const generation = ++this.generation; this.cancelDrag(); this.busy = true; this.hud.setBusy(true); this.hud.status.setText('正在准备拼图，请稍候');
    this.importError = null;
    let nextVideo: PuzzleVideo | undefined, nextAtlas: WallpaperAtlas | undefined;
    let committed = false;
    try {
      if (source instanceof File && source.name.toLowerCase().endsWith('.hya')) {
        if (source.size > MAX_HYA_BYTES) throw new Error('HYA 文件超过 60 MB');
        saved = decodeJigsawHya(new Uint8Array(await source.arrayBuffer())); source = saved.image.dataUrl;
      }
      const videoData = saved?.video ?? (source instanceof File && source.type.startsWith('video/') ? await readVideo(source) : !source ? this.videoData : undefined);
      nextVideo = videoData ? (!source && !saved ? this.video : await PuzzleVideo.load(videoData)) : undefined;
      const image = nextVideo && source instanceof File ? nextVideo.poster() : source ? await loadImage(source) : this.image;
      if (this.disposed || generation !== this.generation) return;
      if (saved && (image.width !== saved.image.width || image.height !== saved.image.height)) throw new Error('存档图片尺寸不匹配');
      const seed = saved?.seed ?? (Number(new URLSearchParams(location.search).get('seed') ?? Date.now()) >>> 0);
      const wallpaper = saved?.wallpaper ?? this.hud.wallpaper();
      const puzzle = saved ? restoreJigsawPuzzle(saved) : createPuzzle(this.hud.rows.value ?? 4, this.hud.cols.value ?? 5, image.width / image.height, this.hud.rotation.checked, seed, this.hud.cut.value ?? 'classic');
      // Encode the decoded local image once per upload, never for individual moves.
      const savedImage = saved?.image ?? (!source && this.savedImage ? this.savedImage : { dataUrl: image.toDataURL('image/png'), width: image.width, height: image.height });
      const dynamic = puzzle.cutStyle === 'glass' || isDynamic(wallpaper, videoData);
      const textures = await createPieceTextures(puzzle, image, () => !this.disposed && generation === this.generation, dynamic);
      if (this.disposed || generation !== this.generation) return;
      const fused = puzzle.cutStyle === 'glass' && (saved?.glassFused === true || isPuzzleComplete(puzzle));
      if (dynamic) { nextAtlas = new WallpaperAtlas(this.engine, puzzle, textures, image, this.deskTexture); await nextAtlas.init(); nextAtlas.update(0, wallpaper, this.pointer, false, nextVideo?.element, true, this.view, fused ? 1 : 0); }
      if (this.disposed || generation !== this.generation) return;
      const scene = new JigsawScene(this.engine, puzzle, textures, image, this.deskTexture, nextAtlas);
      this.scene?.destroy(); this.hudWorld.destroy(); this.atlas?.destroy();
      if (this.video !== nextVideo) this.video?.destroy();
      this.scene = scene; this.image = image; this.selected = null;
      this.atlas = nextAtlas; this.video = nextVideo; this.videoData = videoData; this.wallpaper = wallpaper; committed = true;
      this.seed = seed; this.savedImage = savedImage;
      this.audio.reset(isPuzzleComplete(puzzle) || fused);
      this.fusion.reset(fused);
      // GUI renderers retain uploaded preview textures until their World is destroyed.
      // Recreate the GUI owner too, keeping repeated image uploads bounded.
      this.hudWorld = new World('Jigsaw GUI'); this.createHud();
      this.hud.rows.setValue(puzzle.rows); this.hud.cols.setValue(puzzle.cols); this.hud.rotation.setChecked(puzzle.allowRotation);
      this.hud.cut.setValue(puzzle.cutStyle); this.hud.setWallpaper(wallpaper);
      this.hud.buttons.get('motion')!.setText(this.motion ? '暂停特效' : '播放特效');
      this.hud.setBusy(true);
      this.hud.setImage(image); this.hud.preview.setVisible(false); this.resize(); this.refresh();
      if (nextAtlas) { this.hud.preview.setSource(nextAtlas.texture); this.hud.preview.setUv([...nextAtlas.uv(puzzle.pieces.length)]); }
      this.preferences.save({ rows: puzzle.rows, cols: puzzle.cols, allowRotation: puzzle.allowRotation });
      this.saveProgress();
      document.body.dataset.renderStatus = 'ready';
    } catch (error) {
      if (!this.scene) throw error;
      console.warn('[jigsaw-puzzle import]', error);
      this.importError = error instanceof Error ? error.message : String(error);
      this.hud.status.setText(/^(视频|请选择|HYA 文件超过)/.test(this.importError) ? this.importError
        : source instanceof File && /\.(hya|mp4|webm|ogg)$/i.test(source.name) ? '素材无法读取，请检查格式和大小' : '图片无法读取，请选择有效图片');
    } finally {
      if (!committed) { nextAtlas?.destroy(); if (nextVideo !== this.video) nextVideo?.destroy(); }
      this.busy = false;
      if (!this.disposed) { this.hud.setBusy(false); this.hud.setRotationEnabled(this.scene?.puzzle.allowRotation ?? false); }
    }
  }
  private resize(): void {
    if (!this.hud || this.disposed) return;
    this.cancelDrag();
    this.engine.resizeToDisplaySize(); this.hud.resize(this.engine.displayWidth, this.engine.displayHeight);
    Object.assign(this.view, this.hud.desk); this.fit();
  }
  private fit(): void {
    if (!this.scene) return;
    const b = puzzleBounds(this.scene.puzzle);
    this.view.center = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    this.fitScale = Math.min(this.view.width / (b.maxX - b.minX + 50), this.view.height / (b.maxY - b.minY + 50));
    this.view.scale = this.fitScale;
  }
  private zoom(factor: number, point = { x: this.view.x + this.view.width / 2, y: this.view.y + this.view.height / 2 }): void {
    const before = unproject(point, this.view);
    this.view.scale = Math.max(this.fitScale * .5, Math.min(this.fitScale * 8, this.view.scale * factor));
    const after = unproject(point, this.view); this.view.center.x += before.x - after.x; this.view.center.y += before.y - after.y;
  }
  private action(action: Action): void {
    if (this.busy || gameSession.paused) return;
    this.audio.emit('ui-click');
    if (action === 'upload') { this.upload.click(); return; }
    if (action === 'motion') { this.motion = !this.motion; this.hud.buttons.get('motion')!.setText(this.motion ? '暂停特效' : '播放特效'); this.video?.setPlaying(this.motion && !document.hidden); return; }
    if (action === 'export') { this.exportHya(); return; }
    if (action === 'effects') {
      const wallpaper = this.hud.wallpaper();
      if (this.atlas && (this.scene?.puzzle.cutStyle === 'glass' || isDynamic(wallpaper, this.videoData))) { this.wallpaper = wallpaper; this.atlas.update(0, wallpaper, this.pointer, false, this.video?.element, true, this.view, this.fusion.progress); this.saveProgress(); }
      else if (this.scene && this.savedImage) { const saved = captureJigsawSave(this.scene.puzzle, this.seed, this.savedImage, wallpaper, this.videoData); void this.restart(this.savedImage.dataUrl, saved); }
      return;
    }
    if (action === 'restart') { void this.restart(); return; }
    if (action === 'preview') { this.cancelDrag(); this.hud.togglePreview(); return; }
    if (action === 'fit') { this.cancelDrag(); this.fit(); return; }
    if (action === 'minus' || action === 'plus') { this.zoom(action === 'plus' ? 1.25 : .8); return; }
    if (!this.scene) return;
    const puzzle = this.scene.puzzle;
    if (action === 'scatter') {
      this.cancelDrag(); arrangeGroups(puzzle, this.view.width / this.view.height);
      this.fit(); this.saveProgress(); return;
    }
    if (this.selected && rotateGroup(puzzle, this.selected, action === 'left' ? -1 : 1)) {
      if (this.drag?.group) {
        const p = unproject(this.drag.last, this.view); this.drag.offset = { x: p.x - this.selected.x, y: p.y - this.selected.y };
      } else this.snap();
      this.refresh();
      this.saveProgress();
    }
  }
  private snap(): void {
    if (!this.selected || !this.scene) return;
    const puzzle = this.scene.puzzle;
    const wasPlaced = isGroupPlaced(this.selected);
    const merged = snapGroup(puzzle, this.selected, Math.min(Math.min(puzzle.cellWidth, puzzle.cellHeight) * .28, Math.max(10, 14 / this.view.scale)));
    if (merged > 0 || (puzzle.cutStyle === 'glass' && !wasPlaced && isGroupPlaced(this.selected))) {
      this.audio.emit('snap');
      if (isPuzzleComplete(puzzle)) this.audio.emit('complete');
    }
  }
  private saveProgress(): void {
    if (this.disposed || this.drag || !this.scene || !this.savedImage) return;
    this.saves.save(captureJigsawSave(this.scene.puzzle, this.seed, this.savedImage, this.wallpaper, this.videoData, this.fusion.phase === 'whole'));
  }
  private exportHya(): void {
    if (!this.scene || !this.savedImage) return;
    this.cancelDrag();
    try {
      const bytes = encodeJigsawHya(captureJigsawSave(this.scene.puzzle, this.seed, this.savedImage, this.wallpaper, this.videoData, this.fusion.phase === 'whole'));
      const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'application/octet-stream' }));
      const link = document.createElement('a'); link.href = url; link.download = '拾光拼图.hya'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); this.hud.status.setText('已导出 HYA · 可通过导入素材继续');
    } catch (error) { console.warn('[jigsaw-puzzle export]', error); this.hud.status.setText('HYA 导出失败，请检查素材大小'); }
  }
  private refresh(): void {
    if (!this.scene) return;
    const p = this.scene.puzzle;
    this.hud.stats.setText(`${p.pieces.length} 片 · ${p.groups.length} 组`);
    this.hud.status.setText(p.cutStyle === 'glass' ? isPuzzleComplete(p) ? this.fusion.phase !== 'whole' ? '玻璃融合中…裂缝正在消失' : '玻璃已合为整片 · 可继续移动观察折射'
      : `已归位 ${placedPieces(p)}/${p.pieces.length} · 移入框内显影${p.allowRotation ? ' · Q/R 旋转' : ' · 固定方向'}`
      : isPuzzleComplete(p) ? '拼图完成！可继续整体拖动' : `已连接 ${p.pieces.length - p.groups.length}/${p.pieces.length - 1} · 选中 ${this.selected?.pieces.length ?? 0} 片${p.allowRotation ? ' · Q/R 旋转' : ' · 固定方向'}`);
  }
  private point(e: MouseEvent): Point {
    const r = this.canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * this.engine.displayWidth / r.width, y: (e.clientY - r.top) * this.engine.displayHeight / r.height };
  }
  private bindInput(): void {
    const options = { signal: this.lifetime.signal };
    this.canvas.addEventListener('pointerdown', () => { if (!this.busy && !gameSession.paused && !document.hidden) this.audio.unlock(); }, { ...options, capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.cancelDrag(); this.audio.pause(); this.video?.setPlaying(false); }
      else if (!gameSession.paused) this.audio.resume();
    }, options);
    this.upload.addEventListener('change', () => { const file = this.upload.files?.[0]; this.upload.value = ''; if (file) void this.restart(file); }, options);
    this.canvas.addEventListener('pointerdown', e => {
      if (this.busy || gameSession.paused || this.drag || e.button !== 0 || !this.scene) return;
      const point = this.point(e);
      if (this.hud.blocks(point.x, point.y)) return;
      const local = unproject(point, this.view), group = this.scene.pick(local);
      this.selected = group;
      if (group) { group.order = Math.max(...this.scene.puzzle.groups.map(g => g.order)) + 1; this.audio.emit('piece-click'); }
      this.drag = { id: e.pointerId, group, last: point, offset: group ? { x: local.x - group.x, y: local.y - group.y } : point, before: group ? { x: group.x, y: group.y, angle: group.angle } : { ...this.view.center } };
      this.canvas.setPointerCapture(e.pointerId); this.refresh();
    }, options);
    this.canvas.addEventListener('pointermove', e => {
      const pointer = this.point(e);
      if (pointer.x >= this.view.x && pointer.x <= this.view.x + this.view.width && pointer.y >= this.view.y && pointer.y <= this.view.y + this.view.height)
        this.pointer = { x: (pointer.x - this.view.x) / this.view.width, y: (pointer.y - this.view.y) / this.view.height };
      const drag = this.drag; if (!drag || drag.id !== e.pointerId || gameSession.paused) return;
      const point = this.point(e), local = unproject(point, this.view);
      if (drag.group) { drag.group.x = local.x - drag.offset.x; drag.group.y = local.y - drag.offset.y; }
      else { this.view.center.x -= (point.x - drag.last.x) / this.view.scale; this.view.center.y -= (point.y - drag.last.y) / this.view.scale; }
      drag.last = point;
    }, options);
    this.canvas.addEventListener('pointerup', e => {
      if (!this.drag || this.drag.id !== e.pointerId) return;
      if (this.drag.group) { this.snap(); this.scene!.puzzle.moves++; }
      this.drag = null; if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId); this.refresh();
      this.saveProgress();
    }, options);
    this.canvas.addEventListener('pointercancel', () => this.cancelDrag(), options);
    window.addEventListener('blur', () => this.cancelDrag(), options);
    this.canvas.addEventListener('wheel', e => { const p = this.point(e); if (!this.busy && !this.drag && !gameSession.paused && !this.hud.blocks(p.x, p.y)) { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * .0015), p); } }, { ...options, passive: false });
    window.addEventListener('keydown', e => {
      if (e.repeat || this.busy || gameSession.paused || this.hud.selects.some(select => select.open)) return;
      const actions: Partial<Record<string, Action>> = { KeyR: 'right', KeyQ: 'left', KeyV: 'preview', KeyF: 'fit' };
      const action = actions[e.code];
      if (action) { e.preventDefault(); this.action(action); }
    }, options);
  }
  private cancelDrag(): void {
    const drag = this.drag; if (!drag) return;
    if (drag.group) Object.assign(drag.group, drag.before); else this.view.center = drag.before;
    this.drag = null; if (this.canvas.hasPointerCapture(drag.id)) this.canvas.releasePointerCapture(drag.id);
  }
  private snapshot() {
    const p = this.scene?.puzzle;
    return { ready: !!p, busy: this.busy, importError: this.importError, saveStatus: this.saveStatus, moves: p?.moves, rows: p?.rows, cols: p?.cols, allowRotation: p?.allowRotation, cutStyle: p?.cutStyle, glassPattern: p?.glassPattern, impact: p?.impact, placed: p ? placedPieces(p) : 0, board: p ? { width: p.width, height: p.height, center: project({ x: 0, y: 0 }, this.view) } : null, wallpaper: { ...this.wallpaper }, motion: this.motion, atlas: this.atlas?.snapshot(), video: this.video ? { time: this.video.element.currentTime, paused: this.video.element.paused } : null, image: { width: this.image?.width, height: this.image?.height },
      audio: this.audio.snapshot(), fusion: this.fusion.snapshot(), art: { wood: this.wood?.naturalWidth > 0, woodDesk: !!this.deskTexture },
      view: structuredClone(this.view), selected: this.selected?.id ?? null, dragging: !!this.drag, complete: p ? isPuzzleComplete(p) : false,
      groups: p?.groups.map(g => ({ ...g, pieces: [...g.pieces] })), pieces: p?.pieces.map(piece => { const g = p.groups.find(g => g.pieces.includes(piece.id))!; return { ...piece, screen: project(pieceCenter(piece, g), this.view) }; }) };
  }
  destroy(): void {
    if (this.disposed) return;
    this.cancelDrag(); this.saveProgress(); this.disposed = true; this.generation++;
    this.lifetime.abort(); this.observer.disconnect(); this.unregisterSession?.(); this.audio.dispose(); this.scene?.destroy(); this.hudWorld.destroy(); this.atlas?.destroy(); this.video?.destroy(); this.engine.destroy(); this.restorePointerCapture();
    void this.saves.flush().then(() => this.saveBackend.dispose()).catch(() => {});
  }
}
