import type { MapId } from '../maps/maps';
export type Preferences={map:MapId;muted:boolean;ai:boolean;matches:number;wins:number;kills:number};
export function isPreferences(value:unknown):value is Preferences {
  if(typeof value!=='object'||value===null)return false;
  const v=value as Record<string,unknown>;
  return (v.map==='dust-route'||v.map==='ice-arena'||v.map==='swarm-outpost')&&typeof v.muted==='boolean'&&typeof v.ai==='boolean'
    &&['matches','wins','kills'].every(k=>Number.isSafeInteger(v[k])&&Number(v[k])>=0)&&Number(v.wins)<=Number(v.matches);
}
