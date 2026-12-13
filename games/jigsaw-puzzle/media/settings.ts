export const EFFECTS = ['none', 'aurora', 'liquid', 'prism'] as const;
export type Effect = typeof EFFECTS[number];
export interface WallpaperSettings { effect: Effect; parallax: boolean; particles: boolean; speed: number; intensity: number }
export interface SavedVideo { dataUrl: string }
export interface SavedHya { dataUrl: string }
export const MAX_NATIVE_HYA_BYTES = 24 * 1024 * 1024;
export function isSavedHya(value: unknown): value is SavedHya {
  return record(value) && typeof value.dataUrl === 'string' && value.dataUrl.length <= 34 * 1024 * 1024
    && /^data:application\/vnd\.haiyue\.animation;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.dataUrl);
}
export const defaultWallpaper = (): WallpaperSettings => ({ effect: 'none', parallax: false, particles: false, speed: 1, intensity: .65 });
export const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export function isWallpaper(v: unknown): v is WallpaperSettings {
  return record(v) && EFFECTS.includes(v.effect as Effect) && typeof v.parallax === 'boolean' && typeof v.particles === 'boolean'
    && typeof v.speed === 'number' && Number.isFinite(v.speed) && v.speed >= .1 && v.speed <= 3
    && typeof v.intensity === 'number' && Number.isFinite(v.intensity) && v.intensity >= 0 && v.intensity <= 1;
}
export function isSavedVideo(v: unknown): v is SavedVideo {
  return record(v) && typeof v.dataUrl === 'string' && v.dataUrl.length <= 46 * 1024 * 1024
    && /^data:video\/(mp4|webm|ogg);base64,[A-Za-z0-9+/]+={0,2}$/.test(v.dataUrl);
}
export function isDynamic(settings: WallpaperSettings, video?: SavedVideo): boolean { return !!video || settings.effect !== 'none' || settings.parallax || settings.particles; }
