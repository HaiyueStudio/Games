import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { WebSocketServer, WebSocket } from 'ws';
import { parseClientMessage, ProtocolError, type ServerMessage } from '../network/protocol';
import { Room, type Peer } from './Room';

export type ServerOptions={port?:number;host?:string;maxRooms?:number;maxConnections?:number;origins?:string[];publicRoot?:string;emptyRoomTtlMs?:number;joinTimeoutMs?:number};
export function createGameServer(options:ServerOptions={}){
  const rooms=new Map<string,Room>(),connections=new Set<WebSocket>(),http=createServer((req,res)=>{void handleHttp(req,res).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});});
  const sockets=new WebSocketServer({noServer:true,maxPayload:4096,perMessageDeflate:false});
  const maxRooms=options.maxRooms??4,maxConnections=options.maxConnections??50,ttl=options.emptyRoomTtlMs??60000;
  let timer:ReturnType<typeof setInterval>|undefined,heartbeat:ReturnType<typeof setInterval>|undefined,previous=performance.now(),accumulator=0,steps=0,droppedMs=0,closing=false;
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  async function handleHttp(req:IncomingMessage,res:ServerResponse):Promise<void>{
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,headers);res.end();return;}
    const pathname=new URL(req.url??'/','http://localhost').pathname;
    const origin=req.headers.origin;if(origin&&(!options.origins?.length||options.origins.includes(origin))){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
    if(pathname==='/healthz'){res.writeHead(closing?503:200,headers);res.end(JSON.stringify({status:closing?'draining':'ok',rooms:rooms.size,players:[...rooms.values()].reduce((n,r)=>n+r.players,0),tickHz:60,snapshotHz:20,steps,droppedMs:Math.round(droppedMs)}));return;}
    if(pathname==='/rooms'){res.writeHead(200,headers);res.end(JSON.stringify({version:1,rooms:[...rooms.values()].map(r=>({id:r.id,map:r.map,players:r.players,capacity:10,phase:r.match.phase}))}));return;}
    if(!options.publicRoot){res.writeHead(404,headers);res.end(JSON.stringify({error:'NOT_FOUND'}));return;}
    if(pathname==='/'){res.writeHead(302,{Location:'/games/frontline-fps/index.html?online=1'});res.end();return;}
    const root=resolve(options.publicRoot),relative=decodeURIComponent(pathname).replace(/^\/+/,''),file=resolve(root,relative.endsWith('/')?`${relative}index.html`:relative);
    if(!file.startsWith(root+sep)){res.writeHead(403);res.end();return;}
    try {if(!(await stat(file)).isFile())throw Error('not a file');const bytes=await readFile(file);const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.glb':'model/gltf-binary','.wav':'audio/wav','.json':'application/json','.txt':'text/plain'};
      res.writeHead(200,{'Content-Type':mime[extname(file)]??'application/octet-stream','Content-Length':bytes.length,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'});res.end(req.method==='HEAD'?undefined:bytes);
    } catch {res.writeHead(404);res.end();}
  }
  http.on('upgrade',(request,socket,head)=>{
    const origin=request.headers.origin;
    let pathname:string;
    try{pathname=new URL(request.url??'/','http://localhost').pathname;}catch{socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');return;}
    if(closing||pathname!=='/ws'||connections.size>=maxConnections||(origin&&options.origins?.length&&!options.origins.includes(origin))){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
    sockets.handleUpgrade(request,socket,head,ws=>sockets.emit('connection',ws,request));
  });
  const alive=new WeakMap<WebSocket,boolean>();
  sockets.on('connection',ws=>{
    connections.add(ws);alive.set(ws,true);let room:Room|undefined,token='',strikes=0,windowAt=Date.now(),messages=0;
    const peer:Peer={send(value:ServerMessage){if(ws.readyState!==WebSocket.OPEN)return;if(ws.bufferedAmount>256*1024){ws.close(1013,'Slow connection');return;}ws.send(JSON.stringify(value));},close(code,reason){ws.close(code,reason);}};
    const joinDeadline=setTimeout(()=>{if(!room)ws.close(1008,'Join timeout');},options.joinTimeoutMs??10000);joinDeadline.unref();
    ws.on('pong',()=>alive.set(ws,true));ws.on('error',()=>ws.terminate());
    ws.on('message',(bytes,binary)=>{
      if(binary){ws.close(1003,'JSON messages required');return;}
      const now=Date.now();if(now-windowAt>=1000){windowAt=now;messages=0;}if(++messages>120){ws.close(1008,'Rate limit exceeded');return;}
      try {
        const message=parseClientMessage(JSON.parse(bytes.toString()));
        if(message.type==='ping'){peer.send({type:'pong',time:message.time});return;}
        if(message.type==='join'){
          if(room)throw new ProtocolError('ALREADY_JOINED','Already joined.');
          let selected=rooms.get(message.room);
          if(!selected){if(message.token)throw new ProtocolError('SESSION_EXPIRED','Room no longer exists. Join again.');if(rooms.size>=maxRooms)throw new ProtocolError('SERVER_FULL','Server room capacity reached.');selected=new Room(message.room,message.map,Date.now()>>>0);rooms.set(message.room,selected);}
          const joined=selected.join(message,peer);room=selected;token=joined.token;clearTimeout(joinDeadline);room.broadcast();return;
        }
        if(!room)throw new ProtocolError('NOT_JOINED','Join a room first.');
        if(message.type==='input')room.input(token,peer,message.seq,message.command);else if(message.type==='release')room.release(token,peer);else if(message.type==='leave')room.leave(token,peer);else if(message.type==='pause')room.pause(token,peer,message.paused);else room.control(token,peer,message.ai);
      } catch(error){const e=error instanceof ProtocolError?error:new ProtocolError('BAD_JSON','Malformed message.');peer.send({type:'error',code:e.code,message:e.message});if(++strikes>=3||['SESSION_EXPIRED','SERVER_FULL','ROOM_FULL','VERSION_MISMATCH'].includes(e.code))ws.close(1008,e.code);}
    });
    ws.on('close',()=>{clearTimeout(joinDeadline);connections.delete(ws);room?.disconnect(token,peer);});
  });
  function update(){const now=performance.now();accumulator+=now-previous;previous=now;const needed=Math.floor(accumulator/(1000/60)),count=Math.min(needed,8);if(needed>8)droppedMs+=(needed-8)*1000/60;accumulator-=needed*1000/60;
    for(let i=0;i<count;i++){for(const room of rooms.values())room.advance();steps++;if(steps%3===0)for(const room of rooms.values())if(room.players>0)room.broadcast();}
    for(const [id,room] of rooms){room.expire();if(room.emptySince!==null&&Date.now()-room.emptySince>=ttl)rooms.delete(id);}
  }
  return {rooms,http,
    async listen(){await new Promise<void>((done,reject)=>{http.once('error',reject);http.listen(options.port??8787,options.host??'0.0.0.0',()=>{http.off('error',reject);done();});});previous=performance.now();timer=setInterval(update,8);timer.unref();heartbeat=setInterval(()=>{for(const ws of connections){if(!alive.get(ws)){ws.terminate();continue;}alive.set(ws,false);ws.ping();}},15000);heartbeat.unref();const address=http.address();if(!address||typeof address==='string')throw Error('No TCP address');return {port:address.port,url:`http://127.0.0.1:${address.port}`};},
    async close(){if(closing)return;closing=true;clearInterval(timer);clearInterval(heartbeat);for(const room of rooms.values())room.close();
      const force=setTimeout(()=>{for(const ws of connections)ws.terminate();},100);force.unref();await Promise.all([new Promise<void>(done=>http.close(()=>done())),new Promise<void>(done=>sockets.close(()=>done()))]);clearTimeout(force);rooms.clear();},
  };
}
