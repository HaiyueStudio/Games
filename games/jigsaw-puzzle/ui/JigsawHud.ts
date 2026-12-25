import type { HaiyueEngine, World } from '@haiyue/engine';
import { GuiButton, GuiCheckbox, GuiElement, GuiImage, GuiLabel, GuiSelect, type GuiRect } from '@haiyue/engine/gui';
import { GameHud } from '../../shared/ui/GameHud';
import type { JigsawSaveStatus } from '../save/JigsawSave';
import { controlSkin, iconArt, palette, panelSkin, titleArt, type JigsawArt } from './appearance';
import { JIGSAW_CHARS, SKINS, messages, text, type JigsawLanguage, type JigsawSkin, type MessageKey } from './i18n';
import type { SphereCount, SphereState } from '../rules/sphere';
import type { CutStyle } from '../rules/model';
import { defaultWallpaper, type Effect, type WallpaperSettings } from '../media/settings';
export type Action = 'upload' | 'restart' | 'preview' | 'left' | 'right' | 'scatter' | 'minus' | 'fit' | 'plus' | 'export' | 'motion' | 'effects';
type Panel = 'setup' | 'menu' | 'settings' | 'media' | null;
interface HudOptions {
  art: JigsawArt; language: JigsawLanguage; skin: JigsawSkin;
  action: (action: Action) => void; uiClick: () => void; panelOpened: () => void;
  preferencesChanged: (language: JigsawLanguage, skin: JigsawSkin) => void;
}

export class JigsawHud extends GameHud {
  readonly rows: GuiSelect<number>;
  readonly cols: GuiSelect<number>;
  readonly mode: GuiSelect<'fixed' | 'rotate'>;
  readonly sphereSource: GuiSelect<'current' | 'jovian'>;
  readonly sphereCount: GuiSelect<SphereCount>;
  readonly guidance: GuiSelect<boolean>;
  readonly cut: GuiSelect<CutStyle>;
  readonly effect: GuiSelect<Effect>;
  readonly speed: GuiSelect<number>;
  readonly intensity: GuiSelect<number>;
  readonly parallax: GuiCheckbox;
  readonly particles: GuiCheckbox;
  readonly languageSelect: GuiSelect<JigsawLanguage>;
  readonly skinSelect: GuiSelect<JigsawSkin>;
  readonly stats: GuiLabel;
  private readonly previewShade = new GuiElement({ id: 'reference-shade', visible: false, disabled: true, style: { backgroundColor: '#10151dcc' } });
  readonly preview = new GuiImage({ id: 'reference-image', visible: false, disabled: true, fit: 'contain' });
  readonly buttons = new Map<string, GuiButton>();
  readonly desk: GuiRect = { x: 12, y: 84, width: 1000, height: 600 };
  panel: Panel = null;
  private language: JigsawLanguage;
  private skin: JigsawSkin;
  private readonly slots = new Map<GuiElement, GuiRect>();
  private readonly labels = new Map<GuiLabel, MessageKey>();
  private readonly buttonLabels = new Map<GuiButton, string>();
  private readonly setupNodes: GuiElement[] = [];
  private readonly flatNodes: GuiElement[] = [];
  private readonly sphereNodes: GuiElement[] = [];
  private readonly menuNodes: GuiElement[] = [];
  private readonly settingsNodes: GuiElement[] = [];
  private readonly mediaNodes: GuiElement[] = [];
  private readonly top: GuiElement;
  private readonly bottom: GuiElement;
  private readonly title: GuiImage;
  private readonly track: GuiElement;
  private readonly fill: GuiElement;
  private readonly backdrop: GuiElement;
  private readonly card: GuiElement;
  private readonly panelTitle: GuiLabel;
  private readonly notice: GuiLabel;
  private busy = false;
  private rotationEnabled = false;
  private noticeTime = 0;
  private count = 0;
  private fraction = 0;
  private motion = true;
  private interactive = false;
  private viewport = { width: 1280, height: 800 };
  constructor(engine: HaiyueEngine, world: World, private readonly options: HudOptions) {
    super(engine, world, JIGSAW_CHARS, 1280, 800);
    this.language = options.language; this.skin = options.skin; this.root.theme.fontSize = 14;
    this.top = this.add(new GuiElement({ id: 'header', disabled: true }));
    this.bottom = this.add(new GuiElement({ id: 'toolbar', disabled: true }));
    this.title = this.add(new GuiImage({ id: 'game-title', disabled: true }));
    this.stats = this.makeLabel('progress', '', 15);
    this.track = this.add(new GuiElement({ id: 'progress-track', disabled: true }));
    this.fill = this.add(new GuiElement({ id: 'progress-fill', disabled: true }));
    this.makeButton('menu', '', () => this.openPanel('menu')).iconOnly = true;
    this.makeButton('settings', '', () => this.openPanel('settings')).iconOnly = true;
    for (const [id, key] of [['left', '↶'], ['right', '↷'], ['scatter', 'scatter'], ['preview', 'preview'], ['minus', '−'], ['fit', 'fit'], ['plus', '+']] as const) this.makeButton(id, key, () => options.action(id));
    this.add(this.previewShade); this.add(this.preview);
    this.backdrop = this.add(new GuiElement({ id: 'modal-backdrop', visible: false, onClick: () => this.closePanel() }));
    this.card = this.add(new GuiElement({ id: 'modal-card', visible: false }));
    this.panelTitle = this.makeLabel('panel-title', '', 21);
    this.makeButton('close-panel', '×', () => this.closePanel());
    this.menuNodes.push(this.makeButton('continue', 'continue', () => this.closePanel(), true), this.makeButton('new-game', 'restart', () => this.openPanel('setup'), true));
    const field = (id: string, key: MessageKey, nodes: GuiElement[]) => { const label = this.makeLabel(id, key, 13); nodes.push(label); };
    field('cut-label', 'cutting', this.setupNodes);
    this.cut = this.add(new GuiSelect<CutStyle>({ id:'cut', value:'classic', optionHeight:30, maxVisibleOptions:3, onClick:options.uiClick,
      onChange: () => { this.updatePanelVisibility(); this.resize(this.viewport.width, this.viewport.height); } }));
    this.setupNodes.push(this.cut, this.makeButton('back','back',()=>this.openPanel('menu')),
      this.makeButton('restart','start',()=>options.action('restart'),true));
    field('rows-label', 'rows', this.flatNodes); field('cols-label', 'cols', this.flatNodes);
    const select = (id: string, initial: number) => this.add(new GuiSelect({ id, value: initial,
      options: Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: String(i + 1) })), optionHeight: 26, maxVisibleOptions: 4, onClick: options.uiClick }));
    this.rows = select('rows', 4); this.cols = select('cols', 5); this.flatNodes.push(this.rows, this.cols);
    field('mode-label', 'mode', this.flatNodes);
    this.mode = this.add(new GuiSelect<'fixed' | 'rotate'>({ id: 'mode', value: 'fixed', optionHeight: 28, maxVisibleOptions: 2, onClick: options.uiClick }));
    this.flatNodes.push(this.mode, this.makeLabel('new-hint', 'newHint', 11));
    field('sphere-source-label', 'sphereSource', this.sphereNodes);
    this.sphereSource = this.add(new GuiSelect<'current' | 'jovian'>({ id: 'sphere-source', value: 'current', optionHeight: 30, maxVisibleOptions: 2, onClick: options.uiClick }));
    field('sphere-count-label', 'pieceCount', this.sphereNodes);
    field('guidance-label', 'guidance', this.sphereNodes);
    this.sphereCount = this.add(new GuiSelect<SphereCount>({id:'sphere-count',value:32,optionHeight:30,maxVisibleOptions:3,onClick:options.uiClick}));
    this.guidance = this.add(new GuiSelect<boolean>({id:'guidance',value:true,optionHeight:30,maxVisibleOptions:2,onClick:options.uiClick}));
    this.sphereNodes.push(this.sphereSource, this.sphereCount, this.guidance, this.makeLabel('sphere-hint','sphereHint',11));
    this.menuNodes.push(this.makeButton('upload', 'upload', () => options.action('upload')), this.makeButton('media', 'media', () => this.openPanel('media')));
    field('language-label', 'language', this.settingsNodes);
    this.languageSelect = this.add(new GuiSelect<JigsawLanguage>({ id: 'language', value: this.language, optionHeight: 28, maxVisibleOptions: 3,
      options: [{ value: 'zh-CN', label: '简体中文' }, { value: 'en-US', label: 'English' }, { value: 'ja-JP', label: '日本語' }],
      onClick: options.uiClick, onChange: value => options.preferencesChanged(value, this.skin) }));
    field('skin-label', 'skin', this.settingsNodes);
    this.skinSelect = this.add(new GuiSelect<JigsawSkin>({ id: 'skin', value: this.skin, optionHeight: 28, maxVisibleOptions: SKINS.length,
      onClick: options.uiClick, onChange: value => options.preferencesChanged(this.language, value) }));
    this.settingsNodes.push(this.languageSelect, this.skinSelect);
    const mediaSelect = <T>(id: string, value: T, changed?: () => void) => this.add(new GuiSelect<T>({ id, value, optionHeight: 28, maxVisibleOptions: 4, onClick: options.uiClick, ...(changed ? { onChange: changed } : {}) }));
    field('effect-label', 'effectLabel', this.mediaNodes);
    field('speed-label', 'speedLabel', this.mediaNodes); field('intensity-label', 'intensityLabel', this.mediaNodes);
    this.effect = mediaSelect<Effect>('effect', 'none', () => options.action('effects'));
    this.speed = mediaSelect('speed', 1, () => options.action('effects'));
    this.intensity = mediaSelect('intensity', .65, () => options.action('effects'));
    this.parallax = this.add(new GuiCheckbox({ id: 'parallax', onClick: options.uiClick, onChange: () => options.action('effects') }));
    this.particles = this.add(new GuiCheckbox({ id: 'particles', onClick: options.uiClick, onChange: () => options.action('effects') }));
    this.mediaNodes.push(this.effect, this.speed, this.intensity, this.parallax, this.particles,
      this.makeButton('motion', 'motionPause', () => options.action('motion')), this.makeButton('export', 'export', () => options.action('export')));
    this.notice = this.makeLabel('notice', '', 13); this.notice.setVisible(false);
    this.applyLanguage(); this.applySkin(); this.updatePanelVisibility();
  }
  private add<T extends GuiElement>(node: T): T {
    const rect = { x: 0, y: 0, width: 0, height: 0 }; this.slots.set(node, rect);
    node.layout = () => Object.assign(node.rect, rect); this.root.add(node); return node;
  }
  private makeLabel(id: string, key: MessageKey | '', fontSize: number): GuiLabel {
    const label = this.add(new GuiLabel({ id, text: key ? text(this.language, key) : '', fontSize, disabled: true, textAlign: 'center', style: { padding: 0 } }));
    if (key) this.labels.set(label, key); return label;
  }
  private makeButton(id: string, key: string, onClick: () => void, primary = false): GuiButton {
    const button = this.add(new GuiButton({ id, text: '', onClick: () => {
      if (['menu', 'settings', 'media', 'close-panel', 'continue'].includes(id)) this.options.uiClick();
      onClick();
    }, style: { padding: 2 }, themeControlType: primary ? 'JigsawPrimary' : 'GuiButton' }));
    this.buttonLabels.set(button, key); this.buttons.set(id, button); return button;
  }
  private node(id: string): GuiElement { return [...this.slots.keys()].find(node => node.id === id)!; }
  private rect(node: GuiElement, x: number, y: number, width: number, height: number): void { Object.assign(this.slots.get(node)!, { x, y, width, height }); }
  private applyLanguage(): void {
    for (const [label, key] of this.labels) label.setText(text(this.language, key));
    for (const [button, key] of this.buttonLabels) button.setText(key in messages[this.language] ? text(this.language, key as MessageKey) : key);
    this.updatePreviewLabel();
    this.mode.options = [{ value: 'fixed', label: text(this.language, 'fixed') }, { value: 'rotate', label: text(this.language, 'rotate') }];
    this.skinSelect.options = SKINS.map(value => ({ value, label: text(this.language, value) }));
    this.cut.options = [{ value: 'classic', label: text(this.language, 'classic') }, { value: 'glass', label: text(this.language, 'glass') }, { value:'sphere',label:text(this.language,'sphere') }];
    this.sphereSource.options = [{ value: 'current', label: text(this.language, 'currentMedia') }, { value: 'jovian', label: text(this.language, 'jovian') }];
    this.sphereCount.options = ([32,42,92] as const).map(value => ({value,label: value+' '+text(this.language,'pieces')}));
    this.guidance.options = [{value:true,label:text(this.language,'guided')},{value:false,label:text(this.language,'manual')}];
    this.effect.options = (['none', 'aurora', 'liquid', 'prism'] as const).map(value => ({ value, label: text(this.language, value) }));
    this.speed.options = [.4, 1, 2].map((value, index) => ({ value, label: text(this.language, (['slow', 'normalSpeed', 'fast'] as const)[index]!) }));
    this.intensity.options = [.3, .65, 1].map((value, index) => ({ value, label: text(this.language, (['soft', 'normalEffect', 'strong'] as const)[index]!) }));
    this.ensureWallpaperOptions(this.speed.value ?? 1, this.intensity.value ?? .65);
    this.parallax.label = text(this.language, 'parallax'); this.particles.label = text(this.language, 'particles'); this.setMotion(this.motion);
    this.languageSelect.setValue(this.language); this.skinSelect.setValue(this.skin);
    this.panelTitle.setText(text(this.language, this.panel ?? 'menu'));
    this.title.setSource(titleArt(this.language, this.skin)); this.setProgress(this.count, this.fraction);
    document.title = text(this.language, 'title'); document.documentElement.lang = this.language;
    this.root.root.markDirty();
  }
  private applySkin(): void {
    const colors = palette(this.skin), regular = controlSkin(this.options.art, this.skin), primary = controlSkin(this.options.art, this.skin, true);
    Object.assign(this.root.theme.colors, { text: colors.text, textMuted: colors.muted, primary: colors.accent,
      background: colors.background, surface: colors.surface, border: colors.border, hover: colors.hover, active: colors.active, disabled: colors.disabled });
    for (const panel of [this.top, this.bottom, this.card]) panel.setStyle({ nineSlice: panelSkin(this.options.art, this.skin, panel === this.card), backgroundColor: colors.surface });
    for (const button of this.buttons.values()) button.setThemeResource(button.themeControlType === 'JigsawPrimary' ? primary : regular);
    for (const select of this.selects) select.setThemeResource(regular);
    for (const checkbox of [this.parallax, this.particles]) checkbox.setStyle({ color: colors.text, borderColor: colors.border });
    for (const node of this.slots.keys()) if (node instanceof GuiLabel) node.setStyle({ color: colors.text });
    this.backdrop.setStyle({ backgroundColor: this.skin === 'wood' ? '#140d09a8' : this.skin === 'cosmos' ? '#01071885' : '#192d5b70' });
    this.track.setStyle({ backgroundColor: this.skin === 'wood' ? '#25140dab' : this.skin === 'cosmos' ? '#214467' : '#9caed363', radius: 3 });
    this.fill.setStyle({ backgroundColor: colors.accent, radius: 3 });
    this.notice.setStyle({ backgroundColor: colors.background, color: colors.text, padding: 8, radius: 8 });
    for (const kind of ['menu', 'settings'] as const) this.buttons.get(kind)!.setStyle({ icon: iconArt(kind, this.skin), iconSize: 22 });
    this.title.setSource(titleArt(this.language, this.skin)); this.root.root.markDirty();
  }
  setAppearance(language: JigsawLanguage, skin: JigsawSkin): void { this.language = language; this.skin = skin; this.applyLanguage(); this.applySkin(); this.resize(this.viewport.width, this.viewport.height); }
  puzzleOptions() {
    return { rows: this.rows.value ?? 4, cols: this.cols.value ?? 5, allowRotation: this.allowRotation, cutStyle: this.cut.value ?? 'classic', sphereSource: this.sphereSource.value ?? 'current', count: this.sphereCount.value ?? 32, guided: this.guidance.value ?? true };
  }
  setSphereOptions(state: Pick<SphereState,'count'|'guided'>) {
    this.sphereCount.setValue(state.count); this.guidance.setValue(state.guided);
  }
  setPuzzleOptions(rows: number, cols: number, allowRotation: boolean): void { this.rows.setValue(rows); this.cols.setValue(cols); this.mode.setValue(allowRotation ? 'rotate' : 'fixed'); }
  get allowRotation(): boolean { return this.mode.value === 'rotate'; }
  get selects() { return [this.rows, this.cols, this.mode, this.sphereSource, this.sphereCount, this.guidance, this.languageSelect, this.skinSelect, this.cut, this.effect, this.speed, this.intensity]; }
  setMotion(playing: boolean): void { this.motion = playing; this.buttons.get('motion')!.setText(text(this.language, playing ? 'motionPause' : 'motionPlay')); }
  wallpaper(): WallpaperSettings { return { effect: this.effect.value ?? 'none', parallax: this.parallax.checked, particles: this.particles.checked, speed: this.speed.value ?? 1, intensity: this.intensity.value ?? .65 }; }
  private ensureWallpaperOptions(speed: number, intensity: number): void {
    if (!this.speed.options.some(option => option.value === speed)) this.speed.options.push({ value: speed, label: `${speed}×` });
    if (!this.intensity.options.some(option => option.value === intensity)) this.intensity.options.push({ value: intensity, label: `${Math.round(intensity * 100)}%` });
  }
  setWallpaper(settings = defaultWallpaper()): void {
    this.ensureWallpaperOptions(settings.speed, settings.intensity);
    this.effect.setValue(settings.effect); this.parallax.setChecked(settings.parallax); this.particles.setChecked(settings.particles); this.speed.setValue(settings.speed); this.intensity.setValue(settings.intensity);
  }
  setProgress(count: number, fraction: number): void {
    this.count = count; this.fraction = Math.max(0, Math.min(1, fraction));
    this.stats.setText(`${count} ${text(this.language, 'pieces')} · ${Math.round(this.fraction * 100)}%`);
    const track = this.slots.get(this.track)!, fill = this.slots.get(this.fill)!; Object.assign(fill, track, { width: track.width * this.fraction });
    this.fill.setVisible(this.fraction > 0); this.root.root.markDirty();
  }
  openPanel(panel: Exclude<Panel, null>): void {
    if (this.busy) return; this.options.panelOpened(); this.setPreviewVisible(false);
    this.panel = this.panel === panel ? null : panel; this.updatePanelVisibility(); this.resize(this.viewport.width, this.viewport.height);
  }
  closePanel(): void { this.panel = null; this.updatePanelVisibility(); }
  private updatePanelVisibility(): void {
    for (const select of this.selects) select.setOpen(false);
    for (const node of this.setupNodes) node.setVisible(this.panel === 'setup');
    for (const node of this.flatNodes) node.setVisible(this.panel === 'setup' && this.cut.value !== 'sphere');
    for (const node of this.sphereNodes) node.setVisible(this.panel === 'setup' && this.cut.value === 'sphere');
    for (const node of this.menuNodes) node.setVisible(this.panel === 'menu');
    for (const node of this.settingsNodes) node.setVisible(this.panel === 'settings');
    for (const node of this.mediaNodes) node.setVisible(this.panel === 'media');
    for (const node of [this.backdrop, this.card, this.panelTitle, this.buttons.get('close-panel')!]) node.setVisible(!!this.panel);
    this.panelTitle.setText(text(this.language, this.panel ?? 'menu'));
  }
  resize(width: number, height: number): void {
    this.viewport = { width, height }; const narrow = width < 600, short = height < 500, margin = narrow ? 8 : 16;
    const header = short ? 58 : narrow ? 68 : 78, footer = short ? 50 : 58;
    this.rect(this.top, 0, 0, width, header); this.rect(this.bottom, 0, height - footer, width, footer);
    this.rect(this.title, margin, 7, narrow ? (width < 350 ? 88 : 112) : 198, header - 14);
    const iconSize = narrow ? 34 : 42;
    this.rect(this.buttons.get('menu')!, width - margin - iconSize * 2 - 8, (header - iconSize) / 2, iconSize, iconSize);
    this.rect(this.buttons.get('settings')!, width - margin - iconSize, (header - iconSize) / 2, iconSize, iconSize);
    const progressWidth = narrow ? (width < 350 ? 106 : 124) : 220;
    this.stats.setFontSize(narrow ? 12 : 15);
    this.rect(this.stats, (width - progressWidth) / 2, header / 2 - 18, progressWidth, 26);
    this.rect(this.track, (width - progressWidth) / 2, header / 2 + 11, progressWidth, 4); this.setProgress(this.count, this.fraction);
    const keys = ['left', 'right', 'scatter', 'preview', 'minus', 'fit', 'plus'];
    const widths = narrow ? [34, 34, 52, 52, 28, 44, 28] : [44, 44, 86, 78, 40, 62, 40];
    const gap = narrow ? 4 : 8; let x = (width - widths.reduce((a, b) => a + b, 0) - gap * 6) / 2;
    keys.forEach((key, index) => { this.rect(this.buttons.get(key)!, x, height - footer + 10, widths[index]!, footer - 20); x += widths[index]! + gap; });
    Object.assign(this.desk, { x: margin, y: header + 8, width: width - margin * 2, height: Math.max(24, height - header - footer - 16) });
    this.rect(this.previewShade, 0, header, width, height - header - footer);
    // GuiImage fits the actual source (including an atlas UV region) inside this box.
    const pw = Math.min(580, this.desk.width * .9), ph = this.desk.height * .9;
    this.rect(this.preview, (width - pw) / 2, this.desk.y + (this.desk.height - ph) / 2, pw, ph);
    const cw = Math.min(420, width - 24), ch = Math.min(height - 16, this.panel === 'menu' ? 238 : this.panel === 'settings' ? 244 : this.panel === 'media' ? 278 : this.panel === 'setup' && this.cut.value === 'sphere' ? 344 : 298), left = (width - cw) / 2, top = (height - ch) / 2;
    this.rect(this.backdrop, 0, 0, width, height); this.rect(this.card, left, top, cw, ch);
    this.rect(this.panelTitle, left + 34, top + 12, cw - 68, 30); this.rect(this.buttons.get('close-panel')!, left + cw - 42, top + 12, 28, 28);
    const fw = cw - 40, half = (fw - 12) / 2;
    this.rect(this.buttons.get('continue')!, left + 20, top + 54, fw, 40);
    this.rect(this.buttons.get('new-game')!, left + 20, top + 106, fw, 40);
    this.rect(this.buttons.get('upload')!, left + 20, top + 166, half, 38);
    this.rect(this.buttons.get('media')!, left + 32 + half, top + 166, half, 38);
    const fieldWidth = narrow ? 88 : 108;
    const fieldRow = (label: string, field: GuiElement, y: number) => {
      this.rect(this.node(label), left+16, top+y, fieldWidth, 34);
      this.rect(field, left+20+fieldWidth, top+y, fw-fieldWidth, 34);
    };
    fieldRow('cut-label', this.cut, 56);
    this.rect(this.node('rows-label'), left + 20, top + 105, 44, 34); this.rect(this.rows, left + 66, top + 105, half - 46, 34);
    this.rect(this.node('cols-label'), left + 32 + half, top + 105, 44, 34); this.rect(this.cols, left + 78 + half, top + 105, half - 46, 34);
    fieldRow('mode-label', this.mode, 154);
    const spacing = Math.min(49, (ch - 196) / 3);
    fieldRow('sphere-source-label', this.sphereSource, 56 + spacing);
    fieldRow('sphere-count-label', this.sphereCount, 56 + 2 * spacing);
    fieldRow('guidance-label', this.guidance, 56 + 3 * spacing);
    this.rect(this.node('new-hint'), left + 10, top + 199, cw - 20, 22);
    this.rect(this.node('sphere-hint'), left + 10, top + ch - 99, cw - 20, 22);
    this.rect(this.buttons.get('back')!, left + 20, top + ch - 58, half, 36);
    this.rect(this.buttons.get('restart')!, left + 32 + half, top + ch - 58, half, 36);
    this.rect(this.node('language-label'), left + 20, top + 56, fw, 22); this.rect(this.languageSelect, left + 20, top + 85, fw, 36);
    this.rect(this.node('skin-label'), left + 20, top + 142, fw, 22); this.rect(this.skinSelect, left + 20, top + 171, fw, 36);
    fieldRow('effect-label', this.effect, 54);
    this.rect(this.node('speed-label'), left + 20, top + 98, half, 20); this.rect(this.speed, left + 20, top + 122, half, 30);
    this.rect(this.node('intensity-label'), left + 32 + half, top + 98, half, 20); this.rect(this.intensity, left + 32 + half, top + 122, half, 30);
    this.rect(this.parallax, left + 20, top + 163, half, 28); this.rect(this.particles, left + 32 + half, top + 163, half, 28);
    this.rect(this.buttons.get('motion')!, left + 20, top + 207, half, 34); this.rect(this.buttons.get('export')!, left + 32 + half, top + 207, half, 34);
    this.rect(this.notice, Math.max(12, (width - 450) / 2), header + 14, Math.min(450, width - 24), 44);
    this.notice.setFontSize(width < 380 ? 11 : 13);
    this.root.root.markDirty();
  }
  showNotice(message: string): void { this.notice.setText(message); this.notice.setVisible(true); this.noticeTime = 4; }
  update(delta: number): void { if (this.noticeTime > 0) { this.noticeTime -= Math.max(0, delta); if (this.noticeTime <= 0) this.notice.setVisible(false); } }
  setSaveStatus(status: JigsawSaveStatus): void {
    if (status === 'error' || status === 'conflict') this.showNotice(text(this.language, status === 'conflict' ? 'saveConflict' : 'saveFailed'));
  }
  setBusy(busy: boolean): void {
    this.busy = busy; for (const node of [...this.selects, this.parallax, this.particles, ...this.buttons.values()]) node.setDisabled(busy);
    this.setRotationEnabled(this.rotationEnabled);
  }
  setRotationEnabled(enabled: boolean): void { this.rotationEnabled = enabled; for (const key of ['left', 'right']) this.buttons.get(key)!.setDisabled(this.busy || !enabled); }
  setInteractive(enabled: boolean): void {
    this.interactive = enabled;
    this.updatePreviewLabel();
  }
  private updatePreviewLabel(): void {
    this.buttons.get('preview')!.setText(text(this.language, !this.interactive ? 'preview' : this.preview.visible ? 'exitInteract' : 'interact'));
  }
  setPreviewVisible(visible: boolean): void {
    this.previewShade.setVisible(visible); this.preview.setVisible(visible); this.updatePreviewLabel();
  }
  blocks(x: number, y: number): boolean { return !!this.panel || this.preview.visible || y < this.desk.y || y > this.desk.y + this.desk.height; }
  override snapshot() {
    const snapshot = super.snapshot(); return { ...snapshot, panel: this.panel, language: this.language, skin: this.skin,
      nodes: snapshot.nodes.map((node, index) => {
        const element = this.root.root.children[index]!;
        return { ...node, id: element.id, ...(element instanceof GuiCheckbox ? { checked: element.checked } : {}), ...(element instanceof GuiSelect ? {
          options: element.options.map(option => ({ value: option.value, label: option.label })), open: element.open,
          optionHeight: element.optionHeight, scrollY: element.scrollY, popupRect: { ...element.popupRect }, maxScrollY: element.maxScrollY,
        } : {}) };
      }) };
  }
}
