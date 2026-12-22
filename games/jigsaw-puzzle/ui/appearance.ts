import type { GuiButton, GuiStyle } from '@haiyue/engine/gui';
import { loadWoodUi, woodPanel } from './woodSkin';
import { text, type JigsawLanguage, type JigsawSkin } from './i18n';
type ControlTheme = NonNullable<NonNullable<ConstructorParameters<typeof GuiButton>[0]>['themeResource']>;
export interface JigsawArt { wood: HTMLImageElement; animatedControls?: GPUTexture }
export const palette = (skin: JigsawSkin) => skin === 'wood'
  ? { text: '#fff0d2', muted: '#d4bc94', accent: '#f3c979', background: '#382015', surface: '#54301c', border: '#a37a49', hover: '#8a582e', active: '#b7833e', disabled: '#6f5136' }
  : skin === 'cosmos'
  ? { text: '#ecfaff', muted: '#aac8e7', accent: '#50eaff', background: '#050f23', surface: '#0a1931', border: '#428ece', hover: '#174475', active: '#0d6478', disabled: '#587092' }
  : { text: '#eefbff', muted: '#c1d6f8', accent: '#60edff', background: '#11274a', surface: '#18305a', border: '#73d4fa', hover: '#246391', active: '#4957ae', disabled: '#728bb1' };
function slice(art: JigsawArt, skin: JigsawSkin, row: number): NonNullable<GuiStyle['nineSlice']> {
  const source = art.animatedControls;
  if (skin === 'wood' || !source) return woodPanel(art.wood, row === 4 ? 0 : row, row === 0 || row === 4 ? 4 : 5);
  const height = source.height / 5;
  return { source, sourceWidth: source.width, sourceHeight: height - 2,
    uv: [0, (row * height + 1) / source.height, 1, (height - 2) / source.height],
    cuts: [26, 22, 26, 22], pixelRatio: row === 4 ? 1.8 : 3, contentInsets: { left: 5, right: 5, top: 2, bottom: 2 } };
}
export const panelSkin = (art: JigsawArt, skin: JigsawSkin, card = false) => slice(art, skin, card ? 4 : 0);
export function controlSkin(art: JigsawArt, skin: JigsawSkin, primary = false): ControlTheme {
  return { version: 1, subscribe: () => () => {}, resolve: (_type, state) => {
    const row = state.pressed ? 3 : primary || state.hover || state.focus ? 2 : 1;
    return { nineSlice: slice(art, skin, row), color: skin === 'cosmos' ? '#ecfcff' : skin === 'crystal' ? '#10274c' : row === 2 ? '#39200c' : '#fff2d0', opacity: state.disabled ? .42 : 1 };
  } };
}
export async function loadJigsawArt(): Promise<JigsawArt> {
  return { wood: await loadWoodUi() };
}
const titles = new Map<string, HTMLCanvasElement>();
/** Art lettering stays sharp and localizable; the original text is never baked into a generated image. */
export function titleArt(language: JigsawLanguage, skin: JigsawSkin): HTMLCanvasElement {
  const key = `${language}/${skin}`, cached = titles.get(key); if (cached) return cached;
  const canvas = document.createElement('canvas'); canvas.width = language === 'en-US' ? 800 : 600; canvas.height = 180;
  const ctx = canvas.getContext('2d')!, crystal = skin === 'crystal';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (skin === 'cosmos') {
    const cx = 83, cy = 90;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(-.48);
    ctx.strokeStyle = '#6feaff'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(0, 0, 43, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, 78, 17, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffc56c'; ctx.beginPath(); ctx.arc(66, -10, 10, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.font = language === 'en-US' ? 'bold 86px Segoe UI, sans-serif' : 'bold 114px Microsoft YaHei, Yu Gothic, sans-serif';
    const fill = ctx.createLinearGradient(0, 43, 0, 151);
    fill.addColorStop(0, '#ffffff'); fill.addColorStop(.55, '#c4f5ff'); fill.addColorStop(1, '#67c8ff');
    ctx.fillStyle = fill; ctx.shadowBlur = 14; ctx.shadowColor = '#269afc99';
    ctx.fillText(text(language, 'title'), canvas.width / 2 + 72, 89, canvas.width - 188);
    titles.set(key, canvas); return canvas;
  }
  ctx.font = language === 'en-US' ? 'italic bold 108px Georgia, serif' : 'bold 122px KaiTi, STKaiti, Yu Mincho, serif';
  const label = text(language, 'title'), x = canvas.width / 2 + 13, y = 92;
  ctx.shadowColor = crystal ? '#788ae255' : '#160b07aa'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 5;
  ctx.lineWidth = 4; ctx.strokeStyle = crystal ? '#557db2' : '#5b3018'; ctx.strokeText(label, x, y, canvas.width - 90);
  const gradient = ctx.createLinearGradient(0, 38, 0, 145);
  gradient.addColorStop(0, crystal ? '#f6ffff' : '#fff4c5'); gradient.addColorStop(.48, crystal ? '#82d9ed' : '#f5c76d');
  gradient.addColorStop(.54, crystal ? '#c7b6ff' : '#c58a3c'); gradient.addColorStop(1, crystal ? '#5271ad' : '#ffdc8c');
  ctx.fillStyle = gradient; ctx.fillText(label, x, y, canvas.width - 90); ctx.shadowColor = 'transparent';
  ctx.fillStyle = crystal ? '#9de7f8' : '#f2cb7d';
  ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 - Math.PI / 2, r = i % 2 ? 8 : 25; const px = 35 + Math.cos(a) * r, py = 80 + Math.sin(a) * r; if (!i) ctx.moveTo(px, py); else ctx.lineTo(px, py); } ctx.closePath(); ctx.fill();
  titles.set(key, canvas); return canvas;
}
const icons = new Map<string, HTMLCanvasElement>();
export function iconArt(kind: 'menu' | 'settings', skin: JigsawSkin): HTMLCanvasElement {
  const key = `${kind}/${skin}`, cached = icons.get(key); if (cached) return cached;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64; const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = skin === 'wood' ? '#fff0d2' : skin === 'cosmos' ? '#9ff7ff' : '#29466f'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (kind === 'menu') for (const y of [18, 32, 46]) { ctx.beginPath(); ctx.moveTo(14, y); ctx.lineTo(50, y); ctx.stroke(); }
  else {
    ctx.beginPath(); for (let i = 0; i < 32; i++) { const a = i * Math.PI / 16, r = i % 4 < 2 ? 24 : 18; const x = 32 + Math.cos(a) * r, y = 32 + Math.sin(a) * r; if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y); } ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(32, 32, 8, 0, Math.PI * 2); ctx.stroke();
  }
  icons.set(key, canvas); return canvas;
}
