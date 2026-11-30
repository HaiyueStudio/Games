import type { Fighter, Match } from '../rules/model';

export const HUD_COLORS={self:'#89edaf',ally:'#8bc5ff',enemy:'#ff929b',neutral:'#c4d2dc'} as const;
export function fighterColor(fighter:Pick<Fighter,'id'|'team'>,local:Pick<Fighter,'id'|'team'>):string{return fighter.id===local.id?HUD_COLORS.self:fighter.team===local.team?HUD_COLORS.ally:HUD_COLORS.enemy;}
export function shortName(name:string,maxWidth=10):string{const chars=[...name],advance=(c:string)=>c.codePointAt(0)!<128?.6:1;if(chars.reduce((n,c)=>n+advance(c),0)<=maxWidth)return name;let width=0,result='';for(const c of chars){width+=advance(c);if(width>maxWidth-1)return result+'…';result+=c;}return result;}
export const SCORE_COLUMNS=[{key:'team',title:'阵营',x:-324,width:90},{key:'name',title:'玩家',x:-224,width:238},{key:'kills',title:'KILLS',x:28,width:82},{key:'deaths',title:'DEATHS',x:128,width:82},{key:'mode',title:'控制',x:226,width:98}] as const;
export function scoreRows(m:Match,local:Fighter){return [...m.fighters].sort((a,b)=>Number(b.team===local.team)-Number(a.team===local.team)||a.id-b.id);}
