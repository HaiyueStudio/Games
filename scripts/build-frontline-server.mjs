import {resolve} from 'node:path';
import {runRollupOnce} from './shared-rollup-runner.mjs';
await runRollupOnce({cwd:resolve(import.meta.dirname,'..'),config:'games/frontline-fps/server/rollup.config.mjs',expectedOutputs:['games/frontline-fps/server/dist/server.mjs'],label:'frontline-server',timeoutMs:60000});
