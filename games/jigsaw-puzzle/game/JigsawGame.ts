import { World } from '@haiyue/engine';
import { RenderIntegration } from '@haiyue/engine/experimental';
import { IndexedDbSaveBackend } from '@haiyue/engine/save';
import { GameEngine } from '../../session/GameEngine';
import { gameSession } from '../../session/SessionPause';
import { guardQueuedPointerCapture } from '../../shared/input/pointerCapture';
import { SingleSlotGameSave } from '../../save/SingleSlotGameSave';
import { isJigsawPreferences, type JigsawPreferences } from '../save/preferences';
import { captureJigsawSave, restoreJigsawPuzzle, type JigsawSaveData, type JigsawSavedImage } from '../save/saveState';
import { arrangeGroups, createPuzzle, isGroupPlaced, isPuzzleComplete, placedPieces, puzzleProgress, pieceCenter, puzzleBounds, rotateGroup, snapGroup, type Group, type Point } from '../rules/model';
import { defaultSphere, placeSpherePiece, RADIUS, targetPosition, tray, trayPosition } from '../rules/sphere';
import { JigsawScene, project, unproject, type DeskView } from '../rendering/JigsawScene';
import { createPieceTextures, loadImage } from '../rendering/images';
import { JigsawHud, type Action } from '../ui/JigsawHud';
import { loadJigsawArt, type JigsawArt } from '../ui/appearance';
import { SkinLight } from '../rendering/SkinLight';
import { text, type JigsawLanguage, type JigsawSkin } from '../ui/i18n';
import { JigsawAudio } from '../audio/JigsawAudio';
import { JigsawBrowserAudio } from '../audio/browser';
import { createWoodDeskTexture } from '../rendering/woodDesk';
import { WallpaperAtlas } from '../rendering/WallpaperAtlas';
import { defaultWallpaper, isDynamic, type WallpaperSettings, type SavedVideo, type SavedHya } from '../media/settings';
import { PuzzleVideo, readVideo } from '../media/video';
import { HyaImportClient } from '../media/HyaImportClient';
import { MAX_HYA_IMPORT_BYTES } from '../media/hyaImportProtocol';
import type { ParsedAnimation } from '@haiyue/animation-spec';
import { previewPoint } from '../media/JigsawInput';
import { HyaWallpaper } from '../media/HyaWallpaper';
import { JigsawSave, type JigsawSaveStatus } from '../save/JigsawSave';
import { GlassFusion } from '../rendering/GlassFusion';

export class JigsawGame {
  private readonly engine: GameEngine;
  private hudWorld = new World('Jigsaw GUI');
  private readonly lifetime = new AbortController();
  private readonly audioBackend = new JigsawBrowserAudio();
  private readonly audio = new JigsawAudio(this.audioBackend);
  private readonly fusion = new GlassFusion();
  private readonly hyaImports = new HyaImportClient();
  private unregisterSession: (() => void) | null = null;
  private readonly preferences = new SingleSlotGameSave<JigsawPreferences>({ gameId: 'jigsaw-puzzle', name: '星拼图设置', validateData: isJigsawPreferences });
  private readonly saveBackend = new IndexedDbSaveBackend();
  private saveStatus: JigsawSaveStatus = 'idle';
  private progressReadFailed = false;
  private preferencesReadFailed = false;
  private readonly saves = new JigsawSave({ backend: this.saveBackend, onStatus: status => {
      this.saveStatus = status;
      if (!this.disposed) this.hud?.setSaveStatus(status);
    } });
  private readonly observer: ResizeObserver;
  private readonly restorePointerCapture: () => void;
  private hud!: JigsawHud;
  private art!: JigsawArt;
  private woodDesk!: HTMLCanvasElement;
  private lighting?: SkinLight;
  private get deskTexture() { return this.skin !== 'wood' ? this.lighting!.desk : this.woodDesk; }
  private language: JigsawLanguage = 'zh-CN';
  private skin: JigsawSkin = 'wood';
  private scene: JigsawScene | null = null;
  private image!: HTMLCanvasElement;
  private savedImage: JigsawSavedImage | null = null;
  private seed = 0;
  private wallpaper: WallpaperSettings = defaultWallpaper();
  private videoData: SavedVideo | undefined;
  private video: PuzzleVideo | undefined;
  private hyaData: SavedHya | undefined;
  private hya: HyaWallpaper | undefined;
  private atlas: WallpaperAtlas | undefined;
  private motion = true;
  private interactionPointer: number | null = null;
  private pointer: Point = { x: .5, y: .5 };
  private selected: Group | null = null;
  private view: DeskView = { x: 0, y: 0, width: 1, height: 1, center: { x: 0, y: 0 }, scale: 1 };
  private fitScale = 1;
  private busy = false;
  private disposed = false;
  private generation = 0;
  private importError: string | null = null;
  private drag: { id: number; group: Group | null; offset: Point; last: Point; moves: number; spin?: { yaw:number; pitch:number }; before: Point & { angle?: number; order?: number } } | null = null;
  constructor(private readonly canvas: HTMLCanvasElement, private readonly upload: HTMLInputElement) {
    this.restorePointerCapture = guardQueuedPointerCapture(canvas);
    // Claim only game keys in the active preview before GUI focus handles Space/Enter.
    const capture = { capture: true, signal: this.lifetime.signal };
    window.addEventListener('keydown', e => this.gameKey(e, true), capture);
    window.addEventListener('keyup', e => this.gameKey(e, false), capture);
    this.engine = new GameEngine({ canvas, msaaSamples: 4, clearColor: { r: .84, g: .76, b: .63, a: 1 }, devicePixelRatio: () => Math.min(devicePixelRatio || 1, 2) });
    this.observer = new ResizeObserver(() => this.resize());
  }
  async init(): Promise<void> {
    const [, art] = await Promise.all([this.engine.init(), loadJigsawArt(), this.audioBackend.load(this.lifetime.signal)]);
    if (this.disposed) return; this.art = art;
    this.woodDesk = createWoodDeskTexture(art.wood);
    this.createHud();
    this.busy = true; this.hud.setBusy(true);
    this.bindInput(); this.observer.observe(this.canvas); this.resize();
    this.unregisterSession = gameSession.register({ pause: () => { this.cancelDrag(); this.audio.pause(); this.video?.setPlaying(false); this.hya?.setPlaying(false); }, resume: () => { if (!document.hidden) this.audio.resume(); } });
    this.engine.on('update', e => {
      this.audio.update(Math.min(.05, e.detail.delta / 1000));
      this.hud.update(Math.min(.1, e.detail.delta / 1000));
      const playing = this.motion && !gameSession.paused && !document.hidden && !this.busy;
      let samplesDesk = false;
      if (this.scene?.puzzle.cutStyle === 'glass') {
        const phase = this.fusion.phase;
        const placed = isPuzzleComplete(this.scene.puzzle) && !this.drag;
        this.fusion.update(placed, this.scene.puzzle.groups.length, e.detail.delta / 1000, playing);
        samplesDesk = !placed || this.fusion.phase !== 'whole';
        if (phase !== this.fusion.phase) { this.refresh(); if (this.fusion.phase === 'whole') this.saveProgress(); }
      }
      this.video?.setPlaying(playing);
      if (playing) this.hya?.input?.sync(this.selected?.id ?? -1, this.drag?.group?.id ?? -1,
        this.view.width < this.view.height, this.scene?.sphere?.drag?.point, this.hud.preview.visible);
      this.hya?.update(e.detail.delta, playing);
      const relit = this.skin !== 'wood' && this.lighting!.update(e.detail.delta, playing, this.engine.displayWidth, this.engine.displayHeight);
      this.atlas?.update(e.detail.delta, this.wallpaper, this.pointer, playing, this.video?.element, relit && samplesDesk, this.view, this.fusion.progress, this.hya?.texture, this.hya?.revision);
      this.scene?.sync(this.view, this.selected, this.fusion.progress); this.scene?.draw(e.detail.time, e.detail.delta);
      this.hudWorld.update(e.detail.time, e.detail.delta);
    });
    this.engine.run();
    // The save owner reports read errors and blocks writes to the unread slot.
    // Keep playing with the visible error status when browser storage is unavailable.
    const [preferences, saved] = await Promise.all([
      this.preferences.load().catch(() => { this.preferencesReadFailed = true; return null; }),
      this.saves.load().catch(() => { this.progressReadFailed = true; return null; }),
    ]);
    if (this.disposed) return;
    if (preferences) {
      this.language = preferences.language ?? 'zh-CN'; this.selectSkin(preferences.skin ?? 'wood');
      this.hud.setAppearance(this.language, this.skin); this.hud.setPuzzleOptions(preferences.rows, preferences.cols, preferences.allowRotation);
    }
    this.busy = false;
    if (saved) {
      try { await this.restart(saved.image.dataUrl, saved, 'restore'); }
      catch (error) {
        console.warn('[jigsaw-puzzle save] 存档图片无法恢复，重新开始。', error);
        this.progressReadFailed = true;
        await this.restart('./assets/alpine-lake.svg');
      }
    } else await this.restart('./assets/alpine-lake.svg');
    if (new URLSearchParams(location.search).has('verify') || new URLSearchParams(location.search).has('gamepadVerify')) {
      Object.defineProperty(window, '__jigsaw', { configurable: true, get: () => this.snapshot() });
      Object.defineProperty(window, '__jigsawReadPixel', { configurable: true, value: async (x: number, y: number) => { const poster = await this.hya?.poster(); return poster ? Array.from(poster.getContext('2d')!.getImageData(x, y, 1, 1).data) : null; } });
      Object.defineProperty(window, '__jigsawReadFrame', { configurable: true, value: async (atlas = false, nativeSize = false) => {
        const poster = await this.hya?.poster(atlas ? this.atlas?.texture : undefined);
        if (!poster) return;
        const [u0, v0, u1, v1] = atlas && this.atlas && this.scene ? this.atlas.uv(this.scene.puzzle.pieces.length) : [0, 0, 1, 1];
        const crop = document.createElement('canvas'); crop.width = nativeSize ? Math.round((u1! - u0!) * poster.width) : this.image.width; crop.height = nativeSize ? Math.round((v1! - v0!) * poster.height) : this.image.height;
        const context = crop.getContext('2d')!; context.imageSmoothingQuality = 'high';
        context.drawImage(poster, u0! * poster.width, v0! * poster.height, (u1! - u0!) * poster.width, (v1! - v0!) * poster.height, 0, 0, crop.width, crop.height); return crop.toDataURL('image/png');
      } });
    }
  }
  private createHud(): void {
    this.hud = new JigsawHud(this.engine, this.hudWorld, { art: this.art, language: this.language, skin: this.skin,
      action: action => this.action(action), uiClick: () => this.audio.emit('ui-click'), panelOpened: () => {
        if (this.hud.preview.visible) this.hya?.input?.event('leave');
        this.cancelDrag();
      },
      preferencesChanged: (language, skin) => this.setAppearance(language, skin) });
    this.hud.setSaveStatus(this.saveStatus);
    const integration = new RenderIntegration(this.engine, { label: 'Jigsaw.GUI' });
    this.hudWorld.addRuntimeIntegration(integration); integration.registerAll(this.hudWorld, () => ({ pass: 'shared' }));
  }
  private async restart(source?: string | File, saved?: JigsawSaveData, reason: 'new' | 'restore' | 'effects' | 'initial' = 'initial'): Promise<void> {
    const explicitReset = reason === 'new';
    const draft = reason === 'effects' ? this.hud.puzzleOptions() : undefined;
    const jovian = explicitReset && !source && this.hud.cut.value === 'sphere' && this.hud.sphereSource.value === 'jovian';
    const mediaFile = jovian || source instanceof File && (source.type.startsWith('video/') || source.name.toLowerCase().endsWith('.hya'));
    if (this.busy || this.disposed) return;
    const generation = ++this.generation; this.cancelDrag(); this.hud.closePanel(); this.busy = true; this.hud.setBusy(true); this.hud.showNotice(text(this.language, 'loading'));
    this.importError = null;
    let nextVideo: PuzzleVideo | undefined, nextAtlas: WallpaperAtlas | undefined, nextHya: HyaWallpaper | undefined;
    let committed = false;
    try {
      if (jovian) {
        const response = await fetch('./assets/jovian-storm.hya', { signal: this.lifetime.signal });
        if (!response.ok) throw new Error('Jovian Tempest HYA: HTTP ' + response.status);
        source = new File([await response.blob()], 'jovian-storm.hya');
      }
      const replacing = !!source; let importedHya: SavedHya | undefined, preparedHya: ParsedAnimation | undefined;
      if (source instanceof File && source.name.toLowerCase().endsWith('.hya')) {
        if (source.size > MAX_HYA_IMPORT_BYTES) throw new Error('HYA 文件超过 60 MB');
        const decoded = await this.hyaImports.import(new Uint8Array(await source.arrayBuffer()), this.lifetime.signal);
        preparedHya = decoded.document;
        if (decoded.kind === 'puzzle') { saved = decoded.saved; source = saved.image.dataUrl; }
        else { importedHya = decoded.animation; source = undefined; }
      }
      const videoData = saved?.video ?? (source instanceof File && source.type.startsWith('video/') ? await readVideo(source) : !replacing ? this.videoData : undefined);
      nextVideo = videoData ? (!source && !saved ? this.video : await PuzzleVideo.load(videoData)) : undefined;
      const animationData = saved?.animation ?? importedHya ?? (!replacing ? this.hyaData : undefined);
      nextHya = animationData ? (!replacing && !saved ? this.hya : await HyaWallpaper.load(this.engine,
        preparedHya ?? await this.hyaImports.restore(animationData, this.lifetime.signal), this.lifetime.signal)) : undefined;
      const image = importedHya && nextHya ? await nextHya.poster(undefined, 1400) : nextVideo && source instanceof File ? nextVideo.poster() : source ? await loadImage(source) : this.image;
      if (this.disposed || generation !== this.generation) return;
      if (saved && (image.width !== saved.image.width || image.height !== saved.image.height)) throw new Error('存档图片尺寸不匹配');
      const seed = saved?.seed ?? (Number(new URLSearchParams(location.search).get('seed') ?? Date.now()) >>> 0);
      const wallpaper = saved?.wallpaper ?? this.hud.wallpaper();
      const options = this.hud.puzzleOptions();
      const puzzle = saved ? restoreJigsawPuzzle(saved) : createPuzzle(options.rows, options.cols, image.width / image.height, options.allowRotation, seed, options.cutStyle, undefined, { ...defaultSphere(), count: options.count, guided: options.guided });
      // Encode the decoded local image once per upload, never for individual moves.
      const savedImage = saved?.image ?? (!replacing && this.savedImage ? this.savedImage : { dataUrl: image.toDataURL('image/png'), width: image.width, height: image.height });
      const dynamic = !!animationData || puzzle.cutStyle !== 'classic' || isDynamic(wallpaper, videoData);
      const textures = puzzle.sphere ? [] : await createPieceTextures(puzzle, image, () => !this.disposed && generation === this.generation, dynamic);
      if (this.disposed || generation !== this.generation) return;
      const fused = puzzle.cutStyle === 'glass' && (saved?.glassFused === true || isPuzzleComplete(puzzle));
      if (dynamic) {
        nextAtlas = new WallpaperAtlas(this.engine, puzzle, textures, image, this.woodDesk, nextHya?.texture);
        await nextAtlas.init();
        if (this.disposed || generation !== this.generation) return;
        nextHya?.attachPuzzle(puzzle);
        if (this.skin !== 'wood') nextAtlas.setAnimatedDesk(this.lighting!.desk);
        nextAtlas.update(0, wallpaper, this.pointer, false, nextVideo?.element, true, this.view, fused ? 1 : 0, nextHya?.texture, nextHya?.revision);
      }
      if (this.disposed || generation !== this.generation) return;
      const scene = new JigsawScene(this.engine, puzzle, textures, image, this.deskTexture, nextAtlas);
      scene.setAppearance(this.deskTexture, this.skin !== 'wood');
      this.scene?.destroy(); this.hudWorld.destroy(); this.atlas?.destroy();
      if (this.video !== nextVideo) this.video?.destroy();
      if (this.hya !== nextHya) this.hya?.destroy();
      this.scene = scene; this.image = image; this.selected = null;
      this.atlas = nextAtlas; this.video = nextVideo; this.videoData = videoData; this.wallpaper = wallpaper; committed = true;
      this.hya = nextHya; this.hyaData = animationData;
      this.seed = seed; this.savedImage = savedImage;
      this.audio.reset(isPuzzleComplete(puzzle) || fused);
      this.fusion.reset(fused);
      // GUI renderers retain uploaded preview textures until their World is destroyed.
      // Recreate the GUI owner too, keeping repeated image uploads bounded.
      this.hudWorld = new World('Jigsaw GUI'); this.createHud();
      this.hud.setPuzzleOptions(draft?.rows ?? puzzle.rows, draft?.cols ?? puzzle.cols, draft?.allowRotation ?? puzzle.allowRotation);
      this.hud.setSphereOptions(draft ?? puzzle.sphere ?? options);
      if (draft) this.hud.sphereSource.setValue(draft.sphereSource);
      this.hud.cut.setValue(draft?.cutStyle ?? puzzle.cutStyle); this.hud.setWallpaper(wallpaper);
      this.hud.setMotion(this.motion);
      this.hud.setBusy(true);
      nextHya?.setPointer(this.pointer, false);
      this.bindPreview();
      this.resize(); this.refresh();
      if (explicitReset && this.progressReadFailed) {
        try { await this.saves.clear(); this.progressReadFailed = false; } catch { this.hud.setSaveStatus('error'); }
      }
      if (this.disposed || generation !== this.generation) return;
      this.savePreferences(explicitReset);
      if (reason !== 'restore') this.saveProgress();
      // Persist large immutable material while loading is paused, before starting its music.
      await this.saves.flush();
      if (puzzle.sphere && reason !== 'restore' && this.saveStatus === 'saved' && !isPuzzleComplete(puzzle)) this.hud.showNotice(text(this.language, 'sphereHelp'));
      document.body.dataset.renderStatus = 'ready';
    } catch (error) {
      if (this.disposed || generation !== this.generation) return;
      if (!this.scene) throw error;
      console.warn('[jigsaw-puzzle import]', error);
      this.importError = error instanceof Error ? error.message : String(error);
      this.hud.showNotice(text(this.language, this.importError.includes('25 MB') ? 'sizeLimit'
        : mediaFile ? 'invalidMedia' : 'invalidImage'));
    } finally {
      if (!committed) { nextAtlas?.destroy(); if (nextVideo !== this.video) nextVideo?.destroy(); if (nextHya !== this.hya) nextHya?.destroy(); }
      this.busy = false;
      if (!this.disposed) { this.hud.setBusy(false); this.hud.setRotationEnabled(!!this.scene?.puzzle.sphere || !!this.scene?.puzzle.allowRotation); }
    }
  }
  private bindPreview(): void {
    // Keep native HYA detail unless the puzzle adds an effect in the atlas.
    const preview = this.hud.preview;
    this.hud.setInteractive(!!this.hya?.input);
    if (this.atlas && this.scene && (!this.hya || isDynamic(this.wallpaper))) {
      const [u0, v0, u1, v1] = this.atlas.uv(this.scene.puzzle.pieces.length);
      preview.setSource(this.atlas.texture);
      preview.setUv([u0, v0, u1 - u0, v1 - v0]);
    } else {
      preview.setSource(this.hya?.texture ?? this.image);
      preview.setUv([0, 0, 1, 1]);
    }
  }
  private selectSkin(skin: JigsawSkin): void {
    if (skin !== 'wood') {
      if (this.lighting) this.lighting.select(skin);
      else this.lighting = new SkinLight(this.engine.device, skin);
      this.art.animatedControls = this.lighting.controls;
      this.lighting.update(0, false, this.engine.displayWidth, this.engine.displayHeight);
    }
    this.skin = skin;
  }
  private setAppearance(language: JigsawLanguage, skin: JigsawSkin): void {
    this.cancelDrag(); this.language = language; this.selectSkin(skin);
    this.hud.setAppearance(language, skin); this.scene?.setAppearance(this.deskTexture, skin !== 'wood');
    this.atlas?.setAnimatedDesk(skin !== 'wood' ? this.lighting!.desk : undefined);
    this.atlas?.update(0, this.wallpaper, this.pointer, false, this.video?.element, true, this.view, this.fusion.progress, this.hya?.texture);
    this.canvas.setAttribute('aria-label', text(language, 'title')); this.savePreferences(true);
  }
  private savePreferences(explicit = false): void {
    if (this.preferencesReadFailed) {
      if (explicit) void this.preferences.clear().then(() => { this.preferencesReadFailed = false; if (!this.disposed) this.savePreferences(); }).catch(() => { if (!this.disposed) this.hud.setSaveStatus('error'); });
      return;
    }
    const puzzle = this.scene?.puzzle;
    this.preferences.save({ rows: puzzle?.rows ?? this.hud.rows.value ?? 4, cols: puzzle?.cols ?? this.hud.cols.value ?? 5,
      allowRotation: puzzle?.allowRotation ?? this.hud.allowRotation, language: this.language, skin: this.skin });
  }
  private resize(onlyIfChanged = false): void {
    if (!this.hud || this.disposed) return;
    const changed = this.engine.resizeToDisplaySize();
    if (onlyIfChanged && !changed) return;
    this.cancelDrag();
    this.hud.resize(this.engine.displayWidth, this.engine.displayHeight);
    Object.assign(this.view, this.hud.desk); this.fit();
  }
  private fit(): void {
    if (!this.scene) return;
    const sphere = this.scene.puzzle.sphere;
    if (sphere) {
      const { width, height } = this.view;
      this.view.center = { x: 0, y: 0 };
      this.fitScale = Math.min(Math.max(width,height)/(tray(sphere.count).extent*2+16), Math.min(width,height)/(RADIUS*2.32));
      this.view.scale = this.fitScale;
      return;
    }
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
    if (action === 'motion') { this.cancelInteraction(); this.motion = !this.motion; this.hud.setMotion(this.motion); this.video?.setPlaying(this.motion && !document.hidden); return; }
    if (action === 'export') { void this.exportHya(); return; }
    if (action === 'effects') {
      const wallpaper = this.hud.wallpaper();
      const needsAtlas = !!this.hya || !!this.scene?.sphere || this.scene?.puzzle.cutStyle === 'glass' || isDynamic(wallpaper, this.videoData);
      if (!this.atlas && !needsAtlas) {
        this.wallpaper = wallpaper;
        this.saveProgress();
      } else if (this.atlas && needsAtlas) {
        this.wallpaper = wallpaper;
        this.atlas.update(0, wallpaper, this.pointer, false, this.video?.element, true, this.view, this.fusion.progress, this.hya?.texture, this.hya?.revision);
        this.bindPreview(); this.saveProgress();
      }
      else if (this.scene && this.savedImage) { const saved = captureJigsawSave(this.scene.puzzle, this.seed, this.savedImage, wallpaper, this.videoData, this.fusion.phase === 'whole', this.hyaData); void this.restart(this.savedImage.dataUrl, saved, 'effects'); }
      return;
    }
    if (action === 'restart') { void this.restart(undefined, undefined, 'new'); return; }
    if (action === 'preview') {
      this.cancelDrag();
      // Host transforms can change the displayed aspect without a ResizeObserver event.
      this.resize(true);
      this.hud.setPreviewVisible(!this.hud.preview.visible);
      this.hya?.input?.event(this.hud.preview.visible ? 'enter' : 'leave');
      return;
    }
    if (action === 'fit') { this.cancelDrag(); this.fit(); return; }
    if (action === 'minus' || action === 'plus') { this.zoom(action === 'plus' ? 1.25 : .8); return; }
    if (!this.scene) return;
    const puzzle = this.scene.puzzle;
    if (action === 'scatter') {
      this.cancelDrag(); this.hya?.input?.event('arrange'); arrangeGroups(puzzle, this.view.width / this.view.height);
      this.fit(); this.saveProgress(); return;
    }
    if (puzzle.sphere) {
      if (!this.drag) {
        this.hya?.input?.event('orbit', -1, action === 'left' ? -1 : 1);
        puzzle.sphere.yaw = (puzzle.sphere.yaw + (action === 'left' ? -1 : 1)*Math.PI/6) % (2*Math.PI);
        this.saveProgress();
      }
      return;
    }
    if (this.selected && rotateGroup(puzzle, this.selected, action === 'left' ? -1 : 1)) {
      this.hya?.input?.event('rotate', this.selected.id, this.selected.angle);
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
    const wasPlaced = isGroupPlaced(this.selected), wasComplete = isPuzzleComplete(puzzle);
    const merged = snapGroup(puzzle, this.selected, Math.min(Math.min(puzzle.cellWidth, puzzle.cellHeight) * .28, Math.max(10, 14 / this.view.scale)));
    if (merged > 0 || (!wasPlaced && isGroupPlaced(this.selected))) this.hya?.input?.event('snap', this.selected.id, merged);
    if (!wasComplete && isPuzzleComplete(puzzle)) this.hya?.input?.event('complete', this.selected.id);
    if (merged > 0 || (puzzle.cutStyle === 'glass' && !wasPlaced && isGroupPlaced(this.selected))) {
      this.audio.emit('snap');
      if (isPuzzleComplete(puzzle)) { this.audio.emit('complete'); this.hud.showNotice(text(this.language, 'complete')); }
    }
  }
  private saveProgress(): void {
    if (this.disposed || this.drag || !this.scene || !this.savedImage) return;
    if (this.progressReadFailed) { this.saveStatus = 'error'; this.hud.setSaveStatus('error'); return; }
    this.saves.save(captureJigsawSave(this.scene.puzzle, this.seed, this.savedImage, this.wallpaper, this.videoData, this.fusion.phase === 'whole', this.hyaData));
  }
  private async exportHya(): Promise<void> {
    if (!this.scene || !this.savedImage) return;
    this.cancelDrag();
    try {
      const bytes = await this.hyaImports.export(captureJigsawSave(this.scene.puzzle, this.seed, this.savedImage, this.wallpaper, this.videoData, this.fusion.phase === 'whole', this.hyaData), this.lifetime.signal);
      if (this.disposed) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = document.createElement('a'); link.href = url; link.download = `${text(this.language, 'title')}.hya`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); this.hud.showNotice(text(this.language, 'exported'));
    } catch (error) { if (this.disposed || error instanceof DOMException && error.name === 'AbortError') return; console.warn('[jigsaw-puzzle export]', error); this.hud.showNotice(text(this.language, 'exportFailed')); }
  }
  private refresh(): void {
    if (!this.scene) return;
    const p = this.scene.puzzle;
    this.hud.setProgress(p.pieces.length, puzzleProgress(p));
  }
  private point(e: MouseEvent): Point {
    const r = this.canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * this.engine.displayWidth / r.width, y: (e.clientY - r.top) * this.engine.displayHeight / r.height };
  }
  private updatePointer(point: Point, down: boolean): void {
    if (this.skin !== 'wood') this.lighting!.pointer(point.x / this.engine.displayWidth, point.y / this.engine.displayHeight);
    const { x, y, width, height } = this.view;
    if (point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height)
      this.pointer = { x: (point.x - x) / width, y: (point.y - y) / height };
    if (!this.hya?.input) this.hya?.setPointer(this.pointer, down);
  }
  // Interactive sources own only the fitted preview. Dragging a tile never fires a game shot.
  private interact(e: PointerEvent, phase: 'press' | 'move' | 'release'): boolean {
    const hya = this.hya;
    if (!hya?.input || !this.hud.preview.visible) return false;
    if (this.busy || !this.motion || gameSession.paused || document.hidden ||
        (this.interactionPointer !== null && e.pointerId !== this.interactionPointer)) return true;
    const uv = previewPoint(this.point(e), this.hud.preview.rect, hya.texture.width / hya.texture.height);
    if (phase === 'press' && uv && this.interactionPointer === null) {
      this.interactionPointer = e.pointerId; this.canvas.setPointerCapture(e.pointerId);
    }
    const release = phase === 'release' && this.interactionPointer === e.pointerId;
    if (release) this.interactionPointer = null;
    const down = this.interactionPointer !== null;
    hya.input.pointer(uv, down);
    if (uv || release) hya.setPointer(uv ?? this.pointer, down);
    if (release && this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    return true;
  }
  private cancelInteraction(): void {
    const id = this.interactionPointer;
    this.interactionPointer = null;
    if (id !== null && this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    this.hya?.resetInput();
  }
  private gameKey(e: KeyboardEvent, down: boolean): void {
    const input = this.hya?.input;
    if (!input || !this.hud.preview.visible || this.busy || gameSession.paused) return;
    if (down && (e.ctrlKey || e.altKey || e.metaKey || document.hidden)) return;
    const exit = e.code === 'Escape' || e.code === 'KeyV';
    if (!exit && !input.key(e.code, down && this.motion)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (exit && down && !e.repeat) this.action('preview');
  }
  private bindInput(): void {
    const options = { signal: this.lifetime.signal };
    this.canvas.addEventListener('pointerdown', () => { if (!this.busy && !gameSession.paused && !document.hidden) { this.audio.unlock(); this.hya?.unlock(); } }, { ...options, capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.cancelDrag(); this.audio.pause(); this.video?.setPlaying(false); this.hya?.setPlaying(false); }
      else if (!gameSession.paused) this.audio.resume();
    }, options);
    this.upload.addEventListener('change', () => { const file = this.upload.files?.[0]; this.upload.value = ''; if (file) void this.restart(file, undefined, 'new'); }, options);
    this.canvas.addEventListener('pointerdown', e => {
      if (this.busy || gameSession.paused || this.drag || e.button !== 0 || !this.scene) return;
      const point = this.point(e);
      if (this.interact(e, 'press') || this.hud.blocks(point.x, point.y)) return;
      this.updatePointer(point, true);
      const local = unproject(point, this.view), board = this.scene.sphere, puzzle = this.scene.puzzle;
      const group = board ? board.pick(local, this.view.width < this.view.height) : this.scene.pick(local);
      if (group) this.hya?.input?.event('pick', group.id);
      if (board && puzzle.sphere) {
        const sphere = puzzle.sphere;
        const spin = { yaw: sphere.yaw, pitch: sphere.pitch };
        if (group) {
          this.selected = group;
          this.audio.emit('piece-click');
          const face = puzzle.pieces[group.id]!.face!;
          if (sphere.guided && targetPosition(face,sphere).z < .26) {
            const n = face.normal;
            sphere.yaw = -Math.atan2(n.x,n.z) + .55;
            sphere.pitch = Math.asin(n.y);
          }
          board.drag = { id:group.id, point:local };
        }
        this.drag = { id:e.pointerId, group, last:point, moves:puzzle.moves, before:{ ...this.view.center }, offset:point,
          ...(group || Math.hypot(local.x,local.y) <= RADIUS*1.08 ? { spin } : {}) };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }
      this.selected = group;
      this.drag = { id: e.pointerId, group, last: point, moves: this.scene.puzzle.moves,
        offset: group ? { x: local.x - group.x, y: local.y - group.y } : point,
        before: group ? { x: group.x, y: group.y, angle: group.angle, order: group.order } : { ...this.view.center } };
      if (group) { group.order = Math.max(...this.scene.puzzle.groups.map(g => g.order)) + 1; this.audio.emit('piece-click'); }
      this.canvas.setPointerCapture(e.pointerId); this.refresh();
    }, options);
    this.canvas.addEventListener('pointermove', e => {
      if (this.interact(e, 'move')) return;
      const drag = this.drag;
      if (drag && drag.id !== e.pointerId) return;
      const point = this.point(e);
      this.updatePointer(point, !!drag);
      if (!drag || gameSession.paused) return;
      const local = unproject(point, this.view);
      if (this.scene?.sphere && drag.spin) {
        const state = this.scene.puzzle.sphere!;
        if (this.scene.sphere.drag) this.scene.sphere.drag.point = local;
        else {
          const radius = RADIUS*this.view.scale;
          state.yaw = (drag.spin.yaw + (point.x-drag.offset.x)/radius*1.45) % (2*Math.PI);
          state.pitch = Math.max(-Math.PI/2, Math.min(Math.PI/2, drag.spin.pitch - (point.y-drag.offset.y)/radius*1.45));
        }
        drag.last = point;
        return;
      }
      if (drag.group) { drag.group.x = local.x - drag.offset.x; drag.group.y = local.y - drag.offset.y; }
      else { this.view.center.x -= (point.x - drag.last.x) / this.view.scale; this.view.center.y -= (point.y - drag.last.y) / this.view.scale; }
      drag.last = point;
    }, options);
    this.canvas.addEventListener('pointerup', e => {
      if (this.interact(e, 'release')) return;
      if (!this.drag || this.drag.id !== e.pointerId) return;
      this.updatePointer(this.point(e), false);
      if (this.scene?.sphere && this.drag.spin) {
        const { group, offset, spin, moves } = this.drag;
        const point = this.point(e), puzzle = this.scene.puzzle;
        const tap = Math.hypot(point.x-offset.x,point.y-offset.y)<5;
        const piece = group ?? (tap ? this.selected : null);
        this.scene.sphere.drag = null;
        this.drag = null;
        if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
        if (piece) this.hya?.input?.event('drop', piece.id);
        else if (!tap) this.hya?.input?.event('orbit');
        if (piece && placeSpherePiece(puzzle,piece,unproject(point,this.view))) {
          this.selected = null;
          this.hya?.input?.event('snap', piece.id, 1);
          if (isPuzzleComplete(puzzle)) this.hya?.input?.event('complete', piece.id);
          this.audio.emit('snap');
          if (isPuzzleComplete(puzzle)) { this.audio.emit('complete'); this.hud.showNotice(text(this.language,'complete')); }
          this.refresh();
        }
        const state = puzzle.sphere!;
        if (puzzle.moves !== moves || state.yaw !== spin.yaw || state.pitch !== spin.pitch) this.saveProgress();
        return;
      }
      const moved = this.drag.group;
      if (moved) { this.hya?.input?.event('drop', moved.id); this.snap(); this.scene!.puzzle.moves++; }
      this.drag = null; if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId); this.refresh();
      if (moved) this.saveProgress();
    }, options);
    const cancel = (e: PointerEvent) => { if (this.drag?.id === e.pointerId || this.interactionPointer === e.pointerId) this.cancelDrag(); };
    this.canvas.addEventListener('pointercancel', cancel, options);
    this.canvas.addEventListener('lostpointercapture', cancel, options);
    window.addEventListener('blur', () => this.cancelDrag(), options);
    this.canvas.addEventListener('wheel', e => { const p = this.point(e); if (!this.busy && !this.drag && !gameSession.paused && !this.hud.blocks(p.x, p.y)) { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * .0015), p); } }, { ...options, passive: false });
    window.addEventListener('keydown', e => {
      if (e.repeat || this.busy || gameSession.paused) return;
      if (this.hud.panel) { if (e.code === 'Escape') { e.preventDefault(); this.hud.closePanel(); } return; }
      if (this.hya?.input && this.hud.preview.visible) return;
      const actions: Partial<Record<string, Action>> = { KeyR: 'right', KeyQ: 'left', KeyV: 'preview', KeyF: 'fit' };
      const action = actions[e.code];
      if (action) { e.preventDefault(); this.action(action); }
    }, options);
  }
  private cancelDrag(): void {
    this.cancelInteraction();
    const drag = this.drag; if (!drag) return;
    if (drag.group) this.hya?.input?.event('cancel', drag.group.id);
    this.hya?.setPointer(this.pointer, false);
    if (this.scene?.sphere && drag.spin) {
      Object.assign(this.scene.puzzle.sphere!,drag.spin);
      this.scene.sphere.drag = null;
      this.selected = null;
    } else if (drag.group) {
      Object.assign(drag.group, drag.before);
      this.scene!.puzzle.moves = drag.moves;
      this.refresh();
    } else this.view.center = drag.before;
    this.drag = null; if (this.canvas.hasPointerCapture(drag.id)) this.canvas.releasePointerCapture(drag.id);
  }
  private snapshot() {
    const p = this.scene?.puzzle;
    return { ready: !!p, busy: this.busy, importError: this.importError, saveStatus: this.saveStatus, moves: p?.moves, rows: p?.rows, cols: p?.cols, allowRotation: p?.allowRotation, cutStyle: p?.cutStyle, sphere: p?.sphere && { ...p.sphere, radius:RADIUS*this.view.scale }, glassPattern: p?.glassPattern, impact: p?.impact, placed: p ? placedPieces(p) : 0, board: p ? { width: p.width, height: p.height, center: project({ x: 0, y: 0 }, this.view) } : null, wallpaper: { ...this.wallpaper }, motion: this.motion, atlas: this.atlas?.snapshot(), video: this.video ? { time: this.video.element.currentTime, paused: this.video.element.paused } : null, image: { width: this.image?.width, height: this.image?.height },
      audio: this.audio.snapshot(), saves: this.saves.snapshot(), hya: this.hya?.snapshot() ?? null, fusion: this.fusion.snapshot(), ui: { language: this.language, skin: this.skin, panel: this.hud.panel, title: text(this.language, 'title') },
      art: { wood: this.art?.wood.naturalWidth > 0, crystal: this.skin === 'crystal', cosmos: this.skin === 'cosmos', woodDesk: this.skin === 'wood', lightFrames: this.lighting?.frames ?? 0 },
      view: structuredClone(this.view), selected: this.selected?.id ?? null, dragging: !!this.drag, complete: p ? isPuzzleComplete(p) : false,
      groups: p?.groups.map(g => ({ ...g, pieces: [...g.pieces] })), pieces: p?.pieces.map(piece => { const g = p.groups.find(g => g.pieces.includes(piece.id))!; if (p.sphere && piece.face) {
        const target = targetPosition(piece.face, p.sphere);
        return { id:piece.id, sides:piece.face.corners.length, target:{ ...project(target,this.view), z:target.z },
          screen:project(isGroupPlaced(g) ? target : trayPosition(g,this.view.width<this.view.height),this.view) };
      }
      return { ...piece, screen: project(pieceCenter(piece, g), this.view) }; }) };
  }
  destroy(): void {
    if (this.disposed) return;
    this.cancelDrag(); this.disposed = true; this.generation++;
    this.lifetime.abort(); this.hyaImports.destroy(); this.observer.disconnect(); this.unregisterSession?.(); this.audio.dispose(); this.scene?.destroy(); this.hudWorld.destroy(); this.atlas?.destroy(); this.video?.destroy(); this.hya?.destroy(); this.lighting?.destroy(); this.engine.destroy(); this.restorePointerCapture();
    void this.saves.flush().then(() => this.saveBackend.dispose()).catch(() => {});
  }
}
