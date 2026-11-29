import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGameServer } from './GameServer';
export { createGameServer } from './GameServer';
function integer(name:string,fallback:number,max:number):number{const n=Number(process.env[name]??fallback);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error(`Invalid ${name}`);return n;}
export async function main(){
  const server=createGameServer({port:integer('PORT',8787,65535),host:process.env.HOST??'0.0.0.0',maxRooms:integer('MAX_ROOMS',4,64),maxConnections:integer('MAX_CONNECTIONS',50,640),origins:(process.env.ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean),publicRoot:process.env.PUBLIC_ROOT??fileURLToPath(new URL('./public',import.meta.url))});
  const address=await server.listen();console.log(`Frontline FPS server listening on ${address.url}; health: /healthz`);
  const stop=()=>{void server.close().then(()=>{process.exitCode=0;}).catch(error=>{console.error(error);process.exitCode=1;});};process.once('SIGTERM',stop);process.once('SIGINT',stop);return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)void main().catch(error=>{console.error(error);process.exitCode=1;});
