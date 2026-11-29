import nodeResolve from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
export default {
  input:'games/frontline-fps/server/main.ts',
  output:{file:'games/frontline-fps/server/dist/server.mjs',format:'es',sourcemap:true,inlineDynamicImports:true},
  external:id=>id==='ws'||id.startsWith('node:'),
  plugins:[nodeResolve({preferBuiltins:true,exportConditions:['node','import']}),typescript({tsconfig:'games/frontline-fps/server/tsconfig.json',declaration:false})],
  onwarn(warning,warn){if(warning.code==='UNRESOLVED_IMPORT')throw Error(warning.message);warn(warning);},
};
