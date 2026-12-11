import type { HaiyueEngine, World } from '@haiyue/engine';
import { GuiButton, GuiCheckbox, GuiElement, GuiImage, GuiLabel, GuiSelect, type GuiRect } from '@haiyue/engine/gui';
import { GameHud } from '../../shared/ui/GameHud';
import type { AutoSaveStatus } from '../../save/SingleSlotGameSave';
import { woodControl, woodPanel } from './woodSkin';
import { type CutStyle } from '../rules/model';
import { defaultWallpaper, type Effect, type WallpaperSettings } from '../media/settings';
export type Action = 'upload' | 'restart' | 'preview' | 'left' | 'right' | 'scatter' | 'minus' | 'fit' | 'plus' | 'export' | 'motion' | 'effects';
const CHARS = '°·−。「」上不中于传住体作候允光入关再准击分切列加动原取可右合同后向吸回固图在块处备失始完定小左已平并应度开式张戏成手才拖择拼拾按接操放效整新方旋无有松柄查模正法消游滚点片理白的相看秒移稍空组继续缩置能行要许设请读败转轮载返连适选邻闭附需页首！，：';

export class JigsawHud extends GameHud {
  readonly rows: GuiSelect<number>;
  readonly cols: GuiSelect<number>;
  readonly rotation: GuiCheckbox;
  readonly cut: GuiSelect<CutStyle>;
  readonly effect: GuiSelect<Effect>;
  readonly parallax: GuiCheckbox;
  readonly particles: GuiCheckbox;
  readonly speed: GuiSelect<number>;
  readonly intensity: GuiSelect<number>;
  readonly status: GuiLabel;
  readonly stats: GuiLabel;
  readonly preview = new GuiImage({ visible: false, disabled: true });
  readonly buttons = new Map<Action, GuiButton>();
  readonly desk: GuiRect = { x: 12, y: 120, width: 1000, height: 600 };
  private readonly slots = new Map<GuiElement, GuiRect>();
  private readonly controls: Array<{ node: GuiElement; width: number }> = [];
  private readonly top: GuiElement;
  private readonly bottom: GuiElement;
  private readonly title: GuiLabel;
  private readonly help: GuiLabel;
  private imageAspect = 1.5;
  private busy = false;
  constructor(engine: HaiyueEngine, world: World, wood: HTMLImageElement, action: (action: Action) => void, uiClick: () => void) {
    super(engine, world, CHARS + '自动保存正在失败下次操作将重试…素材视频玻璃碎片经典极流棱镜差粒子跟随暂停播放导出文件超过设备限制编码格式无效内容读取超时透明倍强弱标准慢快归位框内显影复观察折射撞击放射目标融合裂缝正在消失为', 1280, 800);
    this.root.theme.fontSize = 14;
    Object.assign(this.root.theme.colors, { text: '#fff0d2', textMuted: '#d4bc94', primary: '#d8ac60', background: '#382015', surface: '#54301c', border: '#a37a49', hover: '#8a582e', active: '#b7833e', disabled: '#6f5136' });
    const regular = woodControl(wood), primary = woodControl(wood, true);
    this.top = this.add(new GuiElement({ disabled: true, style: { backgroundColor: '#392115', nineSlice: woodPanel(wood, 0, 4) } }));
    this.bottom = this.add(new GuiElement({ disabled: true, style: { backgroundColor: '#392115', nineSlice: woodPanel(wood, 0, 4) } }));
    this.title = this.text('拾光拼图 / JIGSAW', 26, '#ffe6ae');
    this.stats = this.text('', 14, '#e5c797');
    this.status = this.text('拖动拼块，松开吸附', 13, '#ffe5b1');
    this.help = this.text('拖动拼块 / 空白处平移 / 滚轮缩放', 11, '#d6bd96');
    const button = (key: Action, text: string, width: number, top = false) => {
      const node = this.add(new GuiButton({ id: key, text, onClick: () => action(key), themeResource: key === 'restart' ? primary : regular,
        style: { padding: 4, radius: 7 } }));
      this.buttons.set(key, node); if (top) this.controls.push({ node, width }); return node;
    };
    button('upload', '导入素材', 100, true);
    const select = (suffix: string, value: number) => {
      const node = this.add(new GuiSelect({ value, options: Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: `${i + 1} ${suffix}` })), optionHeight: 30, maxVisibleOptions: 4,
        themeResource: regular, onClick: uiClick, onAction: e => { if (['confirm', 'up', 'down'].includes(e.action)) uiClick(); }, onChange: () => this.settingsChanged() }));
      this.controls.push({ node, width: 88 }); return node;
    };
    this.rows = select('行', 4); this.cols = select('列', 5);
    this.rotation = this.add(new GuiCheckbox({ label: '允许旋转', checked: false,
      style: { borderColor: '#d6ac6b', backgroundColor: '#4a2c1a' }, onClick: uiClick, onChange: () => this.settingsChanged() }));
    this.controls.push({ node: this.rotation, width: 120 });
    this.cut = this.add(new GuiSelect<CutStyle>({ value: 'classic', options: [{ value: 'classic', label: '经典切割' }, { value: 'glass', label: '玻璃碎片' }], themeResource: regular, onChange: () => this.settingsChanged() }));
    this.controls.push({ node: this.cut, width: 114 });
    button('restart', '开始新拼图', 128, true); button('preview', '原图', 68, true);
    button('export', '导出 HYA', 102, true); button('motion', '暂停特效', 90, true);
    const effectControl = <T>(value: T, options: { value: T; label: string }[], width: number) => {
      const node = this.add(new GuiSelect<T>({ value, options, themeResource: regular, maxVisibleOptions: 4, optionHeight: 30, onChange: () => action('effects') }));
      this.controls.push({ node, width }); return node;
    };
    this.effect = effectControl<Effect>('none', [{ value: 'none', label: '原始画面' }, { value: 'aurora', label: '极光' }, { value: 'liquid', label: '流光' }, { value: 'prism', label: '棱镜' }], 110);
    this.parallax = this.add(new GuiCheckbox({ label: '鼠标视差', onChange: () => action('effects') }));
    this.particles = this.add(new GuiCheckbox({ label: '粒子跟随', onChange: () => action('effects') }));
    this.controls.push({ node: this.parallax, width: 112 }, { node: this.particles, width: 112 });
    this.speed = effectControl(1, [{ value: .4, label: '慢速' }, { value: 1, label: '标准速度' }, { value: 2, label: '快速' }], 100);
    this.intensity = effectControl(.65, [{ value: .3, label: '柔和特效' }, { value: .65, label: '标准特效' }, { value: 1, label: '强烈特效' }], 100);
    button('left', '左转90°', 90); button('right', '右转90°', 90); button('scatter', '整理', 96);
    button('minus', '−', 40); button('fit', '适应', 56); button('plus', '+', 40);
    this.add(this.preview);
  }
  private add<T extends GuiElement>(node: T): T {
    const rect = { x: 0, y: 0, width: 0, height: 0 }; this.slots.set(node, rect);
    node.layout = () => Object.assign(node.rect, rect); this.root.add(node); return node;
  }
  private text(text: string, fontSize: number, color: string): GuiLabel {
    return this.add(new GuiLabel({ text, fontSize, disabled: true, textAlign: 'center', style: { color, padding: 0 } }));
  }
  private rect(node: GuiElement, x: number, y: number, width: number, height: number): void { Object.assign(this.slots.get(node)!, { x, y, width, height }); }
  private settingsChanged(): void { this.status.setText('设置后点「开始新拼图」'); }
  resize(width: number, height: number): void {
    const narrow = width < 600, short = height < 500, margin = 12, footer = short ? 78 : 94;
    this.title.setFontSize(width < 380 ? 16 : narrow ? 19 : short ? 21 : 26);
    this.rect(this.title, margin, short ? 2 : 10, narrow ? Math.min(190, width * .52 - margin) : 280, 38);
    this.rect(this.stats, width - (narrow ? 145 : 240) - margin, short ? 4 : 12, narrow ? 145 : 240, 34);
    let x = margin, y = short ? 42 : 60;
    for (const { node, width: w } of this.controls) {
      if (x + w > width - margin) { x = margin; y += short ? 38 : 42; }
      this.rect(node, x, y, w, short ? 30 : 34); x += w + 6;
    }
    const header = y + (short ? 40 : 48);
    this.rect(this.top, 0, 0, width, header);
    this.rect(this.bottom, 0, height - footer, width, footer);
    const keys: Action[] = ['left', 'right', 'scatter', 'minus', 'fit', 'plus'];
    const widths = narrow ? [68, 68, 60, 28, 44, 28] : [90, 90, 96, 40, 56, 40];
    if (width < 350) for (let i = 0; i < widths.length; i++) widths[i]! *= (width - 54) / 296;
    x = (width - widths.reduce((a, b) => a + b, 0) - 30) / 2;
    keys.forEach((key, index) => { this.rect(this.buttons.get(key)!, x, height - footer + (short ? 4 : 10), widths[index]!, short ? 28 : 32); x += widths[index]! + 6; });
    this.rect(this.status, margin, height - (short ? 42 : 47), width - margin * 2, 23);
    this.rect(this.help, margin, height - (short ? 20 : 24), width - margin * 2, short ? 16 : 20);
    Object.assign(this.desk, { x: margin, y: header + 8, width: width - 2 * margin, height: Math.max(24, height - header - footer - 16) });
    const previewWidth = Math.min(580, this.desk.width * .9, this.desk.height * .9 * this.imageAspect), previewHeight = previewWidth / this.imageAspect;
    this.rect(this.preview, width / 2 - previewWidth / 2, this.desk.y + (this.desk.height - previewHeight) / 2, previewWidth, previewHeight);
    this.root.root.markDirty();
  }
  setImage(image: HTMLCanvasElement): void { this.preview.setSource(image); this.imageAspect = image.width / image.height; }
  get selects() { return [this.rows, this.cols, this.cut, this.effect, this.speed, this.intensity]; }
  wallpaper(): WallpaperSettings { return { effect: this.effect.value ?? 'none', parallax: this.parallax.checked, particles: this.particles.checked, speed: this.speed.value ?? 1, intensity: this.intensity.value ?? .65 }; }
  setWallpaper(settings = defaultWallpaper()): void {
    if (!this.speed.options.some(option => option.value === settings.speed)) this.speed.options.push({ value: settings.speed, label: `${settings.speed} 倍` });
    if (!this.intensity.options.some(option => option.value === settings.intensity)) this.intensity.options.push({ value: settings.intensity, label: `${Math.round(settings.intensity * 100)}% 特效` });
    this.effect.setValue(settings.effect); this.parallax.setChecked(settings.parallax); this.particles.setChecked(settings.particles); this.speed.setValue(settings.speed); this.intensity.setValue(settings.intensity);
  }
  setSaveStatus(status: AutoSaveStatus): void {
    this.help.setText(status === 'saving' ? '正在自动保存…' : status === 'saved' ? '已自动保存 · 拖动拼块 / 滚轮缩放'
      : status === 'error' ? '自动保存失败 · 下次操作将重试' : '拖动拼块 / 空白处平移 / 滚轮缩放');
  }
  setBusy(busy: boolean): void {
    this.busy = busy; for (const select of this.selects) select.setDisabled(busy); this.rotation.setDisabled(busy); this.parallax.setDisabled(busy); this.particles.setDisabled(busy);
    for (const button of this.buttons.values()) button.setDisabled(busy);
  }
  setRotationEnabled(enabled: boolean): void { for (const key of ['left', 'right'] as const) this.buttons.get(key)!.setDisabled(this.busy || !enabled); }
  togglePreview(): void { this.preview.setVisible(!this.preview.visible); }
  blocks(x: number, y: number): boolean {
    if (this.preview.visible) return true;
    if (this.selects.some(select => select.open && select.containsPointIncludingPopup(x, y))) return true;
    return y < this.desk.y || y > this.desk.y + this.desk.height;
  }
}
