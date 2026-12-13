/** Independent compiler processes bound memory while retaining every required output check. */
export function workspaceBuildStages(id){
  if(!/^[a-z0-9-]+$/.test(id))throw Error('Invalid build workspace');
  if(id==='frontline-fps')return [
    {entry:null,outputs:['games/frontline-fps/bundle.js']},
    {entry:null,config:'games/frontline-fps/server/rollup.config.mjs',outputs:['games/frontline-fps/server/dist/server.mjs']},
  ];
  if(id==='guobiao-mahjong')return [
    ['games/guobiao-mahjong/ai/mahjong.worker.ts','games/guobiao-mahjong/ai/mahjong.worker.js'],
    ['games/guobiao-mahjong/ai/browser/tfjs.worker.ts','games/guobiao-mahjong/ai/tfjs.worker.js'],
    ['games/guobiao-mahjong/ai/coach.worker.ts','games/guobiao-mahjong/ai/coach.worker.js'],
    ['games/guobiao-mahjong/main.ts','games/guobiao-mahjong/bundle.js'],
  ].map(([entry,output])=>({entry,outputs:[output]}));
  if(id==='jigsaw-puzzle')return [
    {entry:'games/jigsaw-puzzle/media/hyaImport.worker.ts',outputs:['games/jigsaw-puzzle/hya-import.worker.js']},
    {entry:'games/jigsaw-puzzle/main.ts',outputs:['games/jigsaw-puzzle/bundle.js']},
  ];
  return [{entry:null,outputs:[id==='platform'?'site':id==='gravity-maze'?'games/gravity-maze/dist':`games/${id}/bundle.js`]}];
}
