import type { GuiButton, GuiStyle } from '@haiyue/engine/gui';
import { woodPanel } from './woodSkin';
import { text, type JigsawLanguage, type JigsawSkin } from './i18n';
type ControlTheme = NonNullable<NonNullable<ConstructorParameters<typeof GuiButton>[0]>['themeResource']>;
export interface JigsawArt { wood: HTMLImageElement; crystal: HTMLImageElement }
export const palette = (skin: JigsawSkin) => skin === 'wood'
  ? { text: '#fff0d2', muted: '#d4bc94', accent: '#f3c979', background: '#382015', surface: '#54301c', border: '#a37a49', hover: '#8a582e', active: '#b7833e', disabled: '#6f5136' }
  : { text: '#213e65', muted: '#526e91', accent: '#8065c9', background: '#d9edf9', surface: '#edf6ff', border: '#9bb4dc', hover: '#c4e8fa', active: '#b5a3ed', disabled: '#b9c9df' };
export const panelSkin = (art: JigsawArt, skin: JigsawSkin, ratio = 4): NonNullable<GuiStyle['nineSlice']> => woodPanel(art[skin], 0, ratio);
export function controlSkin(art: JigsawArt, skin: JigsawSkin, primary = false): ControlTheme {
  return { version: 1, subscribe: () => () => {}, resolve: (_type, state) => {
    const row = state.pressed ? 3 : primary || state.hover || state.focus ? 2 : 1;
    return { nineSlice: woodPanel(art[skin], row), color: skin === 'crystal' ? '#243e67' : row === 2 ? '#39200c' : '#fff2d0', opacity: state.disabled ? .42 : 1 };
  } };
}
export async function loadJigsawArt(): Promise<JigsawArt> {
  const load = async (name: string) => { const image = new Image(); image.src = `./assets/${name}-ui.png`; await image.decode(); return image; };
  const [wood, crystal] = await Promise.all([load('wood'), load('crystal')]); return { wood, crystal };
}
const titles = new Map<string, HTMLCanvasElement>();
/** Art lettering stays sharp and localizable; the original text is never baked into a generated image. */
export function titleArt(language: JigsawLanguage, skin: JigsawSkin): HTMLCanvasElement {
  const key = `${language}/${skin}`, cached = titles.get(key); if (cached) return cached;
  const canvas = document.createElement('canvas'); canvas.width = language === 'en-US' ? 800 : 600; canvas.height = 180;
  const ctx = canvas.getContext('2d')!, crystal = skin === 'crystal';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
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
  ctx.strokeStyle = skin === 'wood' ? '#fff0d2' : '#29466f'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (kind === 'menu') for (const y of [18, 32, 46]) { ctx.beginPath(); ctx.moveTo(14, y); ctx.lineTo(50, y); ctx.stroke(); }
  else {
    ctx.beginPath(); for (let i = 0; i < 32; i++) { const a = i * Math.PI / 16, r = i % 4 < 2 ? 24 : 18; const x = 32 + Math.cos(a) * r, y = 32 + Math.sin(a) * r; if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y); } ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(32, 32, 8, 0, Math.PI * 2); ctx.stroke();
  }
  icons.set(key, canvas); return canvas;
}
/** Static pearl glass tabletop; texture is prepared once and owned by the existing Engine scene. */
export function createCrystalDeskTexture(): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 768; const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, 1024, 768); gradient.addColorStop(0, '#e3f6fa'); gradient.addColorStop(.48, '#e1e3f6'); gradient.addColorStop(1, '#b7dce9'); ctx.fillStyle = gradient; ctx.fillRect(0, 0, 1024, 768);
  for (const [x, y, r, color] of [[140, 120, 410, '#ffffffb3'], [880, 640, 500, '#c6b7ff65'], [760, 30, 300, '#b7ffff85']] as const) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r); glow.addColorStop(0, color); glow.addColorStop(1, '#ffffff00'); ctx.fillStyle = glow; ctx.fillRect(0, 0, 1024, 768);
  }
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 9; i++) { ctx.strokeStyle = i % 2 ? '#ffffff30' : '#8ca7d215'; ctx.beginPath(); ctx.moveTo(-200 + i * 180, 0); ctx.lineTo(250 + i * 180, 768); ctx.stroke(); }
  return canvas;
}
