import { SKINS, type JigsawLanguage, type JigsawSkin } from '../ui/i18n';
export interface JigsawPreferences { rows: number; cols: number; allowRotation: boolean; language?: JigsawLanguage; skin?: JigsawSkin }
export function isJigsawPreferences(value: unknown): value is JigsawPreferences {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Record<string, unknown>;
  return [data.rows, data.cols].every(n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 12)
    && typeof data.allowRotation === 'boolean'
    && (data.language === undefined || (typeof data.language === 'string' && ['zh-CN', 'en-US', 'ja-JP'].includes(data.language)))
    && (data.skin === undefined || (typeof data.skin === 'string' && SKINS.some(skin => skin === data.skin)));
}
