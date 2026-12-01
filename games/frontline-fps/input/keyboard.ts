export const GAME_KEY_CODES=[
  'KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight',
  'KeyR','KeyG','KeyC','KeyP','KeyM','KeyV','KeyF','KeyB','Digit1','Digit2','Digit3','Digit4','Digit5','Digit6',
  'ControlLeft','ControlRight','ShiftLeft','ShiftRight','Space','Tab','Enter',
];
const gameKeys=new Set(GAME_KEY_CODES);
export function capturesGameKey(code:string,playing:boolean,focused:boolean,textEntry:boolean):boolean{return playing&&focused&&!textEntry&&gameKeys.has(code);}
export type GameKeyboard={lock(keys:string[]):Promise<void>;unlock():void};
