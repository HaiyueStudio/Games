import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const hook=registerHooks({resolve(specifier,context,next){return next(/\/(frontline-fps|session)\//.test(context.parentURL??'')&&specifier.startsWith('.')&&!/\.[a-z]+$/i.test(specifier)?`${specifier}.ts`:specifier,context);}});
const {createMatch,tick,moveFighter,grounded,STEP,WEAPONS,eye,visible,obstructed,rayBox}=await import('../frontline-fps/rules/model.ts');
const {GRENADE_TYPES,SMOKE_SECONDS,MAX_SMOKES,smokeObscuration,flashOpacity}=await import('../frontline-fps/rules/utilities.ts');
const {UtilityEffects}=await import('../frontline-fps/rendering/UtilityEffects.ts');
const {swarmDifficulty,spawnBug,raySwarm,weakPoint,hurtBug,MAX_SWARM_ENEMIES,MAX_SWARM_ELITES}=await import('../frontline-fps/rules/swarm.ts');
const {MAPS}=await import('../frontline-fps/maps/maps.ts');
const {CHARACTER_IDS,FIGHTER_CHARACTERS}=await import('../frontline-fps/rendering/characters.ts');
const {CharacterPose,WORLD_GRIPS}=await import('../frontline-fps/rendering/CharacterPose.ts');
const {StairCamera}=await import('../frontline-fps/rendering/StairCamera.ts');
const {FirstPersonArms}=await import('../frontline-fps/rendering/FirstPersonArms.ts');
const {isPreferences}=await import('../frontline-fps/rules/preferences.ts');
const {instantiateModel}=await import('../frontline-fps/rendering/modelInstances.ts');
const {crosshairRects,collapsePose,MUZZLES,sniperRecoil,scopeGeometry,explosionShake}=await import('../frontline-fps/rendering/combatVisuals.ts');
const {capturesGameKey,GAME_KEY_CODES}=await import('../frontline-fps/input/keyboard.ts');
const {CombatAudio}=await import('../frontline-fps/audio/CombatAudio.ts');
const {ExplosionEffects}=await import('../frontline-fps/rendering/ExplosionEffects.ts');
const {HUD_COLORS,fighterColor,scoreRows,shortName}=await import('../frontline-fps/ui/presentation.ts');
const {COMBAT_CUES,CUE_SECONDS,audibleEvent,synthesizeCue}=await import('../frontline-fps/audio/cues.ts');hook.deregister();
const {Entity,CartesianTransform3D,Mesh3D,createBox3D,PbrMaterial}=await import('@haiyue/engine');
const {GuiImageBatch}=await import('@haiyue/engine/gui');
const {loadGltfModel,disposeGltfModel,applyGltfAnimationClip}=await import('@haiyue/extensions/gltf');
function controlled(map='ice-arena',teamSize=1){const m=createMatch(map,42,teamSize);m.phase='playing';for(const p of m.fighters){p.controller='external';p.protection=0;}return m;}
function step(m,n,commands=new Map()){for(let i=0;i<n;i++)tick(m,commands);}
function duel(m){const a=m.fighters[0],b=m.fighters.at(-1);a.pos={x:0,y:0,z:10};a.yaw=0;b.pos={x:0,y:0,z:4};b.yaw=Math.PI;return [a,b];}

test('the outpost is cooperative, preserves the full five-minute objective, and cannot win by the PvP kill goal',()=>{
  const m=controlled('swarm-outpost',5);assert.equal(m.mode,'swarm');assert.equal(m.fighters.length,10);assert.ok(m.fighters.every(p=>p.team===0));assert.equal(m.remaining,300);assert.equal(m.swarm.paths.length,6);assert.ok(m.swarm.paths.every(p=>p.length>1));
  m.scores[0]=100;m.swarm.nextSpawn=m.swarm.nextElite=1000;tick(m);assert.equal(m.phase,'playing');
  m.time=300-STEP;m.remaining=STEP;tick(m);assert.equal(m.phase,'finished');assert.equal(m.winner,0);assert.ok(m.swarm.core.hp>0);
});
test('the swarm director ramps up batches, cadence and capacity, introduces elites and remains bounded',()=>{
  const early=swarmDifficulty(0),late=swarmDifficulty(270);assert.ok(late.batch>early.batch&&late.interval<early.interval&&late.cap>early.cap);
  const m=controlled('swarm-outpost');m.swarm.nextSpawn=0;tick(m);assert.equal(m.swarm.spawned,1);assert.equal(m.swarm.enemies[0].kind,'crawler');
  m.time=270;m.swarm.nextSpawn=m.swarm.nextElite=0;tick(m);assert.ok(m.swarm.enemies.some(e=>e.kind==='elite'));assert.ok(m.swarm.spawned>=5);
  for(let i=0;i<100;i++)spawnBug(m,i%3===0?'elite':'crawler',i%6);assert.equal(m.swarm.enemies.length,MAX_SWARM_ENEMIES);assert.equal(m.swarm.enemies.filter(e=>e.kind==='elite').length,MAX_SWARM_ELITES);
});
test('actual hitscan distinguishes the visible elite weak sac from armor, while walls still stop both',()=>{
  const m=controlled('swarm-outpost'),p=m.fighters[0],e=spawnBug(m,'elite',0);e.pos={x:0,y:0,z:0};e.yaw=Math.PI;e.age=2;p.pos={x:0,y:0,z:11};p.yaw=0;p.weapon='sniper';p.protection=100;
  const weak=weakPoint(e).pos;p.pitch=Math.atan2(weak.y-eye(p).y,p.pos.z-weak.z);const before=e.hp;tick(m,new Map([[0,{fire:true}]]));const weakDamage=before-e.hp;assert.ok(weakDamage>250);assert.ok(m.events.some(e=>e.kind==='hit'&&e.enemy!==undefined&&e.weakpoint));
  e.pos={x:0,y:0,z:0};e.yaw=Math.PI;e.hp=e.maxHp;p.cooldown=0;p.recoil=0;p.pitch=Math.atan2(.5-eye(p).y,11);tick(m,new Map([[0,{fire:true}]]));const armorDamage=e.maxHp-e.hp;assert.ok(armorDamage>0&&weakDamage>armorDamage*20);
  e.hp=e.maxHp;p.cooldown=0;m.map={...m.map,blocks:[{x:0,y:2,z:5,w:8,h:4,d:.5,kind:'wall',solid:true}]};tick(m,new Map([[0,{fire:true}]]));assert.equal(e.hp,e.maxHp);
});
test('insects damage the reactor, cause a loss at zero durability and stop with the paused simulation',()=>{
  const m=controlled('swarm-outpost');for(const p of m.fighters)p.pos={x:35,y:0,z:35};const e=spawnBug(m,'elite',0);e.pos={x:0,y:0,z:17};m.swarm.core.hp=1;tick(m);assert.equal(m.phase,'finished');assert.equal(m.winner,1);assert.equal(m.swarm.core.hp,0);
  const n=controlled('swarm-outpost');spawnBug(n,'crawler');n.phase='paused';const before=JSON.stringify({...n,nav:null});step(n,180);assert.equal(JSON.stringify({...n,nav:null}),before);
});
test('outpost supply stations replenish bounded ammunition and medical supplies on a cooldown',()=>{
  const m=controlled('swarm-outpost'),p=m.fighters[0];p.pos={x:7,y:0,z:18.8};p.hp=20;p.armor=0;p.ammo.rifle.reserve=0;p.grenades=0;p.smokeGrenades=0;m.time=25;tick(m);assert.equal(p.ammo.rifle.reserve,120);assert.equal(p.hp,50);assert.equal(p.armor,20);assert.equal(p.grenades,1);assert.equal(p.smokeGrenades,1);
  p.ammo.rifle.reserve=3;tick(m);assert.equal(p.ammo.rifle.reserve,3);step(m,1200);assert.equal(p.ammo.rifle.reserve,120);assert.ok(p.hp<=100&&p.armor<=50&&p.grenades<=2);
});
test('an outpost guard can turn toward a rear melee hit without firing before looking',()=>{
  const m=controlled('swarm-outpost'),[guard,teammate]=m.fighters;
  m.map={...m.map,blocks:[]};m.swarm.nextSpawn=m.swarm.nextElite=1000;
  Object.assign(guard,{controller:'ai',pos:{x:-10,y:0,z:8},yaw:0});
  teammate.pos={x:18,y:0,z:24};
  const enemy=spawnBug(m,'crawler',0);enemy.pos={x:-10,y:0,z:9.1};enemy.yaw=0;
  tick(m);
  assert.ok(guard.hp<100&&guard.hitBearing,'a successful enemy attack provides a rear bearing');
  assert.equal(guard.ammo.rifle.clip,30);
  step(m,12);
  assert.ok(Math.abs(guard.yaw)>.8,'the guard abandons its normal heading to investigate the hit');
  assert.equal(guard.ammo.rifle.clip,30,'the guard still cannot see the target during the turn');
  for(let i=0;i<65&&guard.ammo.rifle.clip===30;i++)tick(m);
  assert.ok(guard.ammo.rifle.clip<30,'the guard fires once the enemy is in view');
});
test('converted creature assets retain attribution, texture/animation data and independent animated skin palettes',async()=>{
  const base=new URL('../frontline-fps/assets/',import.meta.url),provenance=JSON.parse(readFileSync(new URL('swarm-provenance.json',base)));assert.equal(provenance.files.length,2);
  assert.match(readFileSync(new URL('models/LICENSE-Swarm.txt',base),'utf8'),/Guillaume.*GuieA_7/);
  for(const file of provenance.files){
    const bytes=readFileSync(new URL(file.path,base));assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);assert.equal(file.license,'CC-BY-SA-4.0');const json=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));assert.deepEqual(json.animations.map(a=>a.name),['Idle','Walk','Attack','Death']);assert.ok(json.images[0].bufferView>=0&&json.skins[0].joints.length>20);
    const url='data:model/gltf-binary;base64,'+bytes.toString('base64'),a=await loadGltfModel(url,{assetManager:null});let b;
    try{b=await loadGltfModel(url,{assetManager:null});const geometries=root=>[...(root.getComponent(Mesh3D)?[root.getComponent(Mesh3D).geometry]:[]),...root.children.flatMap(geometries)],ga=geometries(a.root),gb=geometries(b.root),digest=g=>createHash('sha256').update(Buffer.from(g.skinning.jointMatrices.buffer)).digest('hex');assert.ok(ga.length>0&&ga.every(g=>g.skinning));const original=gb.map(digest);applyGltfAnimationClip(a.animationClips.find(c=>c.name==='Walk'),.24);assert.ok(ga.some((g,i)=>digest(g)!==original[i]));assert.deepEqual(gb.map(digest),original);assert.ok(ga.every(g=>g.skinning.jointMatrices.every(Number.isFinite)));}finally{disposeGltfModel(a);if(b)disposeGltfModel(b);}
  }
});

test('utility selection consumes the correct finite inventory and shares a throw cooldown',()=>{
  const m=controlled(),p=m.fighters[0];
  tick(m,new Map([[0,{grenadeKind:'flash',grenade:true}]]));assert.equal(p.flashbangs,1);assert.equal(p.grenades,2);assert.equal(m.grenades[0].kind,'flash');
  tick(m,new Map([[0,{grenadeKind:'smoke',grenade:true}]]));assert.equal(p.smokeGrenades,1);assert.equal(m.grenades.length,1);
  p.grenadeCooldown=0;tick(m,new Map([[0,{grenade:true}]]));assert.equal(m.grenades[1].kind,'smoke');assert.equal(p.smokeGrenades,0);
  p.grenadeCooldown=0;tick(m,new Map([[0,{grenade:true}]]));assert.equal(m.grenades.length,2);
});

test('flashbangs blind both teams and their owner; facing, walls, recovery and respawn affect exposure without damage',()=>{
  const m=controlled(),[a,b]=duel(m);a.armor=b.armor=0;
  const burst=()=>{m.grenades.push({id:++m.serial,owner:a.id,kind:'flash',pos:{x:0,y:1.57,z:6},vel:{x:0,y:0,z:0},fuse:.001});tick(m);};
  burst();assert.ok(a.flash>4&&b.flash>4);assert.equal(flashOpacity(a),1);assert.equal(a.hp,100);assert.equal(b.hp,100);assert.equal(m.blasts.length,0);assert.equal(m.events.at(-1).kind,'flashbang');
  a.flash=a.flashStrength=0;a.yaw=Math.PI;burst();assert.ok(a.flash>0&&a.flash<1);assert.ok(flashOpacity(a)<.2);
  a.flash=a.flashStrength=0;a.yaw=0;m.map={...m.map,blocks:[{x:0,y:2.5,z:8,w:6,h:5,d:.3,solid:true,kind:'wall'}]};burst();assert.equal(a.flash,0);
  step(m,300);assert.equal(flashOpacity(b),0);a.alive=false;a.respawn=0;a.flash=3;a.flashStrength=1;a.flashbangs=0;a.smokeGrenades=0;tick(m);assert.equal(a.flash,0);assert.equal(a.flashbangs,2);assert.equal(a.smokeGrenades,1);
});

test('smoke grows, obscures intersecting sight lines and the interior, blocks AI targeting but permits bullets, then expires',()=>{
  const m=controlled(),[a,b]=duel(m);a.controller='ai';a.think=1;a.target=b.id;a.reaction=0;
  m.smokes.push({id:1,pos:{x:0,y:.1,z:7},age:1.3});
  assert.ok(smokeObscuration(m,eye(a),eye(b))>.99);
  assert.equal(smokeObscuration(m,{x:10,y:1.5,z:10},{x:10,y:1.5,z:0}),0);
  assert.equal(smokeObscuration(m,{x:0,y:9,z:10},{x:0,y:9,z:0}),0);
  assert.ok(smokeObscuration(m,{x:0,y:1.5,z:7},{x:0,y:1.5,z:8})>.8);
  tick(m);assert.equal(a.ammo.rifle.clip,30,'AI cannot aim/fire through opaque smoke');
  a.controller='external';a.yaw=0;tick(m,new Map([[a.id,{fire:true}]]));assert.ok(b.hp<100,'smoke is concealment and does not stop bullets');
  m.smokes[0].age=SMOKE_SECONDS-.001;tick(m);assert.equal(m.smokes.length,0);
  a.cooldown=0;a.controller='ai';a.target=b.id;a.reaction=0;a.think=1;tick(m);assert.equal(a.ammo.rifle.clip,28,'AI sees the target after the cloud expires');
});

test('smoke deployment is nonlethal, bounded and frozen with flash countdowns while paused',()=>{
  const m=controlled(),p=m.fighters[0];
  for(let i=0;i<MAX_SMOKES+3;i++)m.grenades.push({id:++m.serial,owner:p.id,kind:'smoke',pos:{...p.pos,y:1},vel:{x:0,y:0,z:0},fuse:.001});
  tick(m);assert.equal(m.smokes.length,MAX_SMOKES);assert.equal(m.grenades.length,0);assert.equal(p.hp,100);p.flash=2;p.flashStrength=1;m.phase='paused';const before=JSON.stringify(m.smokes);step(m,180);assert.equal(JSON.stringify(m.smokes),before);assert.equal(p.flash,2);
});

test('a bot patrols without tracking a flank, and turns only after a real hit from behind',()=>{
  const m=controlled(),[bot,attacker]=m.fighters;
  m.map={...m.map,blocks:[]};
  Object.assign(bot,{pos:{x:0,y:0,z:0},yaw:0,controller:'ai',path:[{x:0,y:0,z:-15}]});
  attacker.pos={x:7,y:0,z:1};
  step(m,8);
  assert.equal(bot.target,-1,'an exposed opponent to the side is outside the cone');
  attacker.pos={x:0,y:0,z:8};
  step(m,8);
  assert.equal(bot.target,-1);
  assert.equal(bot.yaw,0);

  tick(m,new Map([[attacker.id,{yaw:Math.PI/2,fire:true}]]));
  assert.equal(bot.hitBearing,undefined,'a missed shot carries no damage cue');
  assert.equal(bot.hp,100);
  attacker.cooldown=0;
  tick(m,new Map([[attacker.id,{yaw:0,pitch:-.042,fire:true}]]));
  assert.ok(bot.hp<100&&bot.hitBearing,'the actual hit provides an incoming direction');
  tick(m);
  assert.ok(Math.abs(bot.yaw)>0&&Math.abs(bot.yaw)<.1,'the bot starts a turn instead of snapping around');
  assert.equal(bot.target,-1,'a damage direction alone cannot identify the attacker');
  assert.equal(bot.ammo.rifle.clip,30);
  for(let i=0;i<95&&bot.ammo.rifle.clip===30;i++)tick(m);
  assert.equal(bot.target,attacker.id,'after turning, the visible opponent can be acquired');
  assert.ok(bot.ammo.rifle.clip<30,'the bot returns fire after seeing the opponent');
});

test('opaque cover hides even a previously acquired opponent and prevents firing at a rear damage cue',()=>{
  const m=controlled(),[bot,attacker]=m.fighters;
  const wall={x:0,y:1.5,z:-4,w:12,h:3,d:.4,kind:'wall',solid:true};
  m.map={...m.map,blocks:[]};
  Object.assign(bot,{pos:{x:0,y:0,z:0},yaw:0,controller:'ai',path:[{x:0,y:0,z:-15}]});
  attacker.pos={x:0,y:0,z:-7};
  tick(m);
  assert.equal(bot.target,attacker.id,'the same opponent can be acquired in open sight');
  m.map.blocks=[wall];
  bot.reaction=0;
  step(m,15);
  assert.equal(bot.target,-1,'the acquired target is cleared as soon as the wall blocks sight');
  assert.equal(bot.ammo.rifle.clip,30);

  m.map.blocks=[];
  attacker.pos={x:0,y:0,z:8};
  tick(m,new Map([[attacker.id,{yaw:0,pitch:-.048,fire:true}]]));
  assert.ok(bot.hitBearing);
  m.map.blocks=[{...wall,z:4}];
  attacker.pos={x:2,y:0,z:9};
  step(m,40);
  assert.ok(Math.abs(bot.yaw)>2.8,'the bot turns toward the old impact direction');
  assert.equal(bot.target,-1,'the direction cue does not expose the new position behind cover');
  assert.equal(bot.ammo.rifle.clip,30,'no shot is fired without a visible target');
});

test('persistent utility rendering uses bounded reusable slots and clears on reset/dispose',()=>{
  const entities=[],effects=new UtilityEffects({add:e=>entities.push(e)}),m=controlled();
  m.smokes=Array.from({length:MAX_SMOKES},(_,i)=>({id:i,pos:{x:i,y:.1,z:0},age:2}));effects.sync(m,0,0);assert.equal(effects.snapshot().clouds,MAX_SMOKES);assert.equal(effects.snapshot().sprites,MAX_SMOKES*48);
  for(let i=0;i<30;i++)effects.receive({kind:'flashbang',actor:0,pos:{x:0,y:1,z:0}},0);effects.sync(m,0,0);assert.equal(effects.snapshot().flashes,6);
  effects.reset();assert.equal(effects.snapshot().sprites,0);assert.equal(effects.snapshot().flashes,0);effects.dispose();effects.dispose();assert.ok(entities.every(e=>e.disabled));
});

test('maps expose clear provenance labels, safe spawns and engine NavMesh routes',()=>{
  for(const map of Object.values(MAPS)){
    const m=createMatch(map.id);assert.equal(m.fighters.length,10);
    for(const spawn of map.spawns.flat())assert.equal(obstructed(map,spawn),false,`${map.id} spawn`);
    for(const route of map.routes)assert.equal(obstructed(map,route),false,`${map.id} route ${JSON.stringify(route)}`);
    for(const start of map.spawns.flat())for(const route of map.routes){const path=m.nav.findPath([start.x,start.y,start.z],[route.x,route.y,route.z],{radius:.32});assert.equal(path.status,'complete',`${map.id}: connected route ${JSON.stringify(route)}`);assert.ok(Math.abs(path.resolvedTarget[1]-route.y)<.01,'navigation resolves the actual fighting level');}
  }
});
test('Dust stairs can be walked in both directions, and jumping from the terrace uses its support height',()=>{
  const m=controlled('dust-route'),p=m.fighters[0];p.pos={x:29.5,y:0,z:-2.8};p.yaw=0;
  for(let i=0;i<120;i++)moveFighter(m.map,p,{forward:1},STEP);
  assert.ok(p.pos.z<-12);assert.equal(p.pos.y,1.8);assert.equal(grounded(m.map,p),true);
  moveFighter(m.map,p,{jump:true},STEP);assert.ok(p.vy>5);let apex=p.pos.y;
  for(let i=0;i<65;i++){moveFighter(m.map,p,{},STEP);apex=Math.max(apex,p.pos.y);}
  assert.ok(apex>2.7&&apex<2.85);assert.equal(p.pos.y,1.8);assert.equal(grounded(m.map,p),true);
  for(let i=0;i<120;i++)moveFighter(m.map,p,{forward:-1},STEP);
  assert.ok(p.pos.z>-4);assert.equal(p.pos.y,0);
});
test('the first-person camera smooths both Dust staircases without changing jumps or carrying offsets into another view',()=>{
  const m=controlled('dust-route');
  for(const [x,start,end,top] of [[29.5,-2.8,-11,1.8],[11,1.2,-5.1,1.44]]){
    for(const renderHz of [30,60,120]){
      const player={...m.fighters[0],pos:{x,y:0,z:start},weapon:'pistol'},camera=new StairCamera();
      camera.setMap(m.map);
      const dt=1/renderHz;
      let renderTime=0, simulationTime=0, previousY=eye(player).y, maxChange=0, maxRawChange=0;
      camera.update(m.map,player,0);
      const render=command=>{
        renderTime+=dt;
        const raw=player.pos.y;
        while(simulationTime+STEP<=renderTime+1e-7){moveFighter(m.map,player,command,STEP);simulationTime+=STEP;}
        const offset=camera.update(m.map,player,dt),y=eye(player).y+offset;
        maxRawChange=Math.max(maxRawChange,Math.abs(player.pos.y-raw));
        maxChange=Math.max(maxChange,Math.abs(y-previousY));
        if(command.forward)assert.ok((y-previousY)*command.forward>-.001,'camera does not bounce in the opposite direction between treads');
        previousY=y;
        return offset;
      };
      for(let i=0;i<renderHz*2&&player.pos.z>end;i++)render({forward:1,sprint:true});
      assert.ok(Math.abs(player.pos.y-top)<.001,'collision still reaches the exact platform height');
      for(let i=0;i<renderHz/2;i++)render({});
      assert.ok(Math.abs(previousY-eye(player).y)<.001,'camera settles at the actual eye height on the terrace');
      for(let i=0;i<renderHz*2&&player.pos.z<start;i++)render({forward:-1,sprint:true});
      assert.equal(player.pos.y,0);
      for(let i=0;i<renderHz/2;i++)render({});
      assert.ok(Math.abs(previousY-eye(player).y)<.001,'camera settles again after going down');
      assert.ok(maxRawChange>=.17&&maxChange<.115,`${renderHz} Hz: physical rise ${maxRawChange}, visible rise ${maxChange}`);

      moveFighter(m.map,player,{jump:true},STEP);
      assert.ok(player.vy>5&&player.pos.y>.09);
      assert.equal(camera.update(m.map,player,STEP),0,'jump height is visible immediately');
      for(let i=0;i<90;i++){moveFighter(m.map,player,{},STEP);assert.equal(camera.update(m.map,player,STEP),0,'landing is not treated as a step');}
      let offset=0;
      for(let i=0;i<45&&offset===0;i++){moveFighter(m.map,player,{forward:1},STEP);offset=camera.update(m.map,player,STEP);}
      assert.ok(offset<-.1,'first tread produces the expected camera correction');
      assert.equal(camera.update(m.map,{...player,id:1},STEP),0,'changing the viewed fighter clears the previous stair correction');
    }
  }
});
test('Dust boxes require jumping, support stable landings, and allow a second elevated jump without air jumps',()=>{
  const m=controlled('dust-route'),p=m.fighters[0];p.pos={x:3.1,y:0,z:26};p.yaw=0;
  for(let i=0;i<60;i++)moveFighter(m.map,p,{forward:1},STEP);
  assert.ok(p.pos.z>24.8);assert.equal(p.pos.y,0);
  moveFighter(m.map,p,{jump:true,forward:1},STEP);
  for(let i=0;i<13;i++)moveFighter(m.map,p,{forward:1},STEP);
  const vy=p.vy;moveFighter(m.map,p,{jump:true},STEP);assert.ok(p.vy<vy,'jump does not reset upward velocity in the air');
  for(let i=0;i<55;i++)moveFighter(m.map,p,{},STEP);
  assert.equal(p.pos.y,.7);assert.equal(grounded(m.map,p),true);
  p.yaw=-Math.atan2(1,1.5);moveFighter(m.map,p,{jump:true,forward:1},STEP);
  for(let i=0;i<18;i++)moveFighter(m.map,p,{forward:1},STEP);
  for(let i=0;i<55;i++)moveFighter(m.map,p,{},STEP);
  assert.equal(p.pos.y,1.4);assert.equal(grounded(m.map,p),true);
});
test('a crouched player cannot stand or jump through a low solid ceiling',()=>{
  const m=controlled(),p=m.fighters[0],map={...m.map,blocks:[{x:12,y:1.5,z:10,w:4,h:.4,d:4,kind:'wall',solid:true}]};
  p.pos={x:12,y:0,z:10};p.crouch=true;
  for(let i=0;i<30;i++){moveFighter(map,p,{jump:i===0},STEP);assert.equal(p.crouch,true);assert.ok(p.pos.y+1.2<=1.301);}
  p.pos={x:12,y:0,z:6};moveFighter(map,p,{},STEP);assert.equal(p.crouch,false);
});
test('automatic rifle cadence, empty magazines and finite reserve reload',()=>{
  const m=controlled(),p=m.fighters[0];p.yaw=Math.PI/2;
  step(m,60,new Map([[0,{fire:true}]]));assert.equal(p.ammo.rifle.clip,21);
  step(m,180,new Map([[0,{fire:true}]]));assert.equal(p.ammo.rifle.clip,0);
  tick(m,new Map([[0,{reload:true}]]));assert.ok(p.reload>2);
  const reserve=p.ammo.rifle.reserve;step(m,Math.ceil(WEAPONS.rifle.reload/STEP)+1);assert.equal(p.ammo.rifle.clip,30);assert.equal(p.ammo.rifle.reserve,reserve-30);
});
test('weapon switches interrupt reload, preserve ammunition, and have draw delay',()=>{
  const m=controlled(),p=m.fighters[0];p.ammo.rifle.clip=3;tick(m,new Map([[0,{reload:true}]]));
  tick(m,new Map([[0,{weapon:'pistol',fire:true}]]));assert.equal(p.reload,0);assert.equal(p.ammo.rifle.clip,3);assert.equal(p.ammo.pistol.clip,12);assert.ok(p.switching>0);
  step(m,23,new Map([[0,{fire:true}]]));assert.equal(p.ammo.pistol.clip,11);
  tick(m,new Map([[0,{weapon:'sniper'}]]));assert.equal(p.weapon,'sniper');assert.equal(p.ammo.sniper.clip,5);
});
test('hitscan is occluded, records headshots and cannot damage teammates or protected spawns',()=>{
  const m=controlled(),[a,b]=duel(m);a.weapon='sniper';a.pitch=0;
  tick(m,new Map([[0,{fire:true,aim:true}]]));assert.equal(b.alive,false);assert.equal(a.kills,1);assert.equal(m.scores[0],1);assert.ok(m.events.some(e=>e.kind==='kill'&&e.headshot));
  const n=controlled();const [c,d]=duel(n);c.pos={x:-7,y:0,z:13};d.pos={x:-7,y:0,z:0};assert.equal(visible(n.map,eye(c),eye(d)),false);tick(n,new Map([[0,{fire:true}]]));assert.equal(d.hp,100);
  const q=controlled();const [e,f]=duel(q);f.protection=1;tick(q,new Map([[0,{fire:true}]]));assert.equal(f.hp,100);f.protection=0;f.team=e.team;e.cooldown=0;tick(q,new Map([[0,{fire:true}]]));assert.equal(f.hp,100);
});
test('wall impacts identify the actual contact face and body hits carry a blood origin above the feet',()=>{
  const m=controlled(),p=m.fighters[0];p.pos={x:-7,y:0,z:13};tick(m,new Map([[0,{fire:true,yaw:0,pitch:0}]]));
  const impact=m.events.find(e=>e.kind==='impact');assert.ok(impact);assert.deepEqual(impact.normal,{x:0,y:0,z:1});assert.ok(Math.abs(impact.pos.z-9.5)<.001);assert.ok(impact.pos.y>1.5);
  assert.equal(m.traces[0].actor,p.id);assert.equal(m.traces[0].weapon,'rifle');assert.ok(m.traces[0].id>0);assert.equal(m.events.some(e=>e.kind==='hit'),false);
  const n=controlled(),[a,b]=duel(n);tick(n,new Map([[0,{fire:true,yaw:0,pitch:-.065}]]));
  const hit=n.events.find(e=>e.kind==='hit');assert.equal(hit.victim,b.id);assert.ok(hit.pos.y>1&&hit.pos.y<1.5);assert.ok(hit.direction.z<-.9);assert.equal(n.events.some(e=>e.kind==='impact'),false);assert.ok(a.hit>0);
});

test('crosshair has equal gaps, arm lengths and mirrored edges at even, odd and portrait sizes',()=>{
  for(const [w,h] of [[1280,800],[1279,799],[800,1280]]){const [top,bottom,left,right]=crosshairRects(w,h);assert.equal(top.y+top.height+bottom.y,h);assert.equal(left.x+left.width+right.x,w);assert.equal(top.x+top.width/2,w/2);assert.equal(left.y+left.height/2,h/2);assert.equal(top.height,bottom.height);assert.equal(left.width,right.width);}
});

test('HUD colors and scoreboard order are relative to the local team, with a separate current-player color and bounded Unicode names',()=>{
  const m=createMatch('ice-arena'),local=m.fighters[5];assert.equal(fighterColor(local,local),HUD_COLORS.self);assert.equal(fighterColor(m.fighters[6],local),HUD_COLORS.ally);assert.equal(fighterColor(m.fighters[0],local),HUD_COLORS.enemy);
  const rows=scoreRows(m,local);assert.ok(rows.slice(0,5).every(f=>f.team===local.team));assert.equal(new Set(rows.map(f=>f.id)).size,10);
  assert.equal(shortName('ALICE'),'ALICE');assert.equal(shortName('ABCDEFGHIJKLMNOP'),'ABCDEFGHIJKLMNOP');const long=shortName('友军名称一二三四五六七八九十');assert.ok(long.endsWith('…'));assert.ok([...long].length<=10);
});

test('generated HUD atlas retains transparent RGBA, square icon UVs and its recorded image generation prompt and hash',()=>{
  const base=new URL('../frontline-fps/assets/ui/',import.meta.url),record=JSON.parse(readFileSync(new URL('provenance.json',base))),file=record.files[0],bytes=readFileSync(new URL(file.path,base));
  assert.equal(record.mode,'built-in image_gen');assert.match(record.prompt,/transparent.*HUD|HUD.*transparent/);assert.equal(bytes.length,file.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);assert.equal(bytes.readUInt32BE(16),file.width);assert.equal(bytes.readUInt32BE(20),file.height);assert.equal(bytes[25],6);
  for(const uv of Object.values(file.uv)){
    const batch=new GuiImageBatch();batch.addImage({source:{width:file.width,height:file.height},uv,x:0,y:0,width:36,height:36,color:[1,1,1,1]});batch.rebuild();
    const group=batch.groups[0],stride=group.vertexData.length/group.vertexCount,u=[],v=[];for(let i=0;i<group.vertexCount;i++){u.push(group.vertexData[i*stride+2]);v.push(group.vertexData[i*stride+3]);}
    assert.ok(Math.abs((Math.max(...u)-Math.min(...u))*file.width-(Math.max(...v)-Math.min(...v))*file.height)<.01,'Engine batch actually samples a square icon, rather than stretching the shield');assert.ok(Math.min(...u)>=0&&Math.max(...u)<=1&&Math.min(...v)>=0&&Math.max(...v)<=1);
  }
  assert.ok(file.uv.health[0]+file.uv.health[2]<file.uv.armor[0]);
});

test('sniper shot produces a strong shoulder kick and fully settles before the next round',()=>{
  const m=controlled(),p=m.fighters[0];p.weapon='sniper';p.yaw=Math.PI/2;
  assert.equal(sniperRecoil(WEAPONS.sniper.interval-p.cooldown).pitch,0);
  tick(m,new Map([[0,{fire:true}]]));const initial=sniperRecoil(WEAPONS.sniper.interval-p.cooldown);
  assert.ok(initial.pitch>.06&&initial.back>.14&&initial.barrel>.17);
  step(m,3);const peak=sniperRecoil(WEAPONS.sniper.interval-p.cooldown);assert.ok(peak.pitch>.075);
  step(m,9);const returning=sniperRecoil(WEAPONS.sniper.interval-p.cooldown);assert.ok(returning.pitch>0&&returning.pitch<peak.pitch);
  step(m,18);assert.ok(p.cooldown>0);assert.deepEqual(sniperRecoil(WEAPONS.sniper.interval-p.cooldown),{pitch:0,back:0,barrel:0,roll:0});
  assert.equal(p.ammo.sniper.clip,4);assert.equal(sniperRecoil(-1).pitch,0);
});

test('scope aperture stays circular and graduated crosshair stays centred and mirrored across aspect ratios',()=>{
  for(const [w,h] of [[1280,800],[1279,799],[800,1280],[2560,1080]]){
    const {lens,surround,reticle}=scopeGeometry(w,h),cx=w/2,cy=h/2;
    assert.equal(lens.width,lens.height);assert.ok(Math.abs(lens.x+lens.width/2-cx)<1e-8);assert.ok(Math.abs(lens.y+lens.height/2-cy)<1e-8);
    const contains=(r,x,y)=>x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height;
    for(const [x,y] of [[0,0],[w-1,0],[0,h-1],[w-1,h-1]])assert.ok(surround.some(r=>contains(r,x,y)));
    assert.ok(surround.every(r=>!contains(r,cx,cy)));
    for(const r of reticle){const mirrored=reticle.find(q=>Math.abs(q.x-(w-r.x-r.width))<1e-8&&Math.abs(q.y-(h-r.y-r.height))<1e-8&&Math.abs(q.width-r.width)<1e-8&&Math.abs(q.height-r.height)<1e-8);assert.ok(mirrored,'every mark has a symmetric counterpart');}
    assert.ok(reticle[0].width>lens.width*.9&&reticle[1].height>lens.height*.9);
  }
});

test('game key capture protects crouch chords while preserving text editing, inactive pages and Escape',()=>{
  for(const code of ['KeyW','KeyA','KeyS','KeyD','KeyR','ArrowUp','ArrowLeft','ControlRight'])assert.equal(capturesGameKey(code,true,true,false),true);
  assert.equal(capturesGameKey('KeyA',true,true,true),false);assert.equal(capturesGameKey('KeyS',false,true,false),false);assert.equal(capturesGameKey('KeyD',true,false,false),false);assert.equal(GAME_KEY_CODES.includes('Escape'),false);
});

test('original WAV cues are reproducible, non-silent PCM with tapered edges and recorded asset integrity',()=>{
  const base=new URL('../frontline-fps/assets/audio/',import.meta.url),provenance=JSON.parse(readFileSync(new URL('provenance.json',base))),hashes=new Set();
  const manifest=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url))).entries.find(e=>e.id==='frontline-fps');
  assert.equal(provenance.license,'MIT');assert.equal(provenance.files.length,COMBAT_CUES.length);
  for(const file of provenance.files){
    const bytes=readFileSync(new URL(file.path,base));assert.equal(bytes.length,file.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);hashes.add(file.sha256);
    assert.ok(manifest.assets.includes(`frontline-fps/assets/audio/${file.path}`));assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WAVE');assert.equal(bytes.readUInt16LE(20),1);assert.equal(bytes.readUInt16LE(22),1);assert.equal(bytes.readUInt32LE(24),44100);assert.equal(bytes.readUInt16LE(34),16);assert.equal(bytes.length,44+Math.ceil(file.duration*44100)*2);
    let energy=0,peak=0;for(let i=44;i<bytes.length;i+=2){const s=bytes.readInt16LE(i)/32768;energy+=s*s;peak=Math.max(peak,Math.abs(s));}assert.ok(Math.sqrt(energy/((bytes.length-44)/2))>.02);assert.ok(peak>.8&&peak<.89);assert.equal(bytes.readInt16LE(44),0);assert.ok(Math.abs(bytes.readInt16LE(bytes.length-2))<100);
  }
  assert.equal(hashes.size,COMBAT_CUES.length);assert.ok(CUE_SECONDS.explosion>2&&CUE_SECONDS.sniper>CUE_SECONDS.rifle*2);
  for(const cue of COMBAT_CUES)assert.deepEqual(synthesizeCue(cue,8000),synthesizeCue(cue,8000));
  for(const [file,sha] of Object.entries(provenance.sourceFingerprints))assert.equal(createHash('sha256').update(readFileSync(new URL(`../../${file}`,import.meta.url))).digest('hex'),sha);
});

test('combat sounds distinguish all weapons, pan by camera direction, attenuate with distance and identify the actual damage victim',()=>{
  const listener={id:0,pos:{x:0,y:1.5,z:0},yaw:0},event={kind:'shot',actor:5,pos:{x:5,y:1.5,z:0},weapon:'rifle'};
  for(const weapon of ['rifle','pistol','sniper'])assert.equal(audibleEvent({...event,weapon},listener).cue,weapon);
  const near=audibleEvent(event,listener),far=audibleEvent({...event,pos:{x:50,y:1.5,z:0}},listener);assert.ok(near.volume>far.volume);assert.ok(near.pan>0);assert.ok(audibleEvent({...event,pos:{x:-5,y:1.5,z:0}},listener).pan<0);
  assert.ok(Math.abs(audibleEvent(event,{...listener,yaw:Math.PI/2}).pan)<.00001);assert.equal(audibleEvent({...event,actor:0},listener).pan,0);
  assert.equal(audibleEvent({...event,kind:'hit',victim:1,pos:{...listener.pos}},listener),null);assert.equal(audibleEvent({...event,kind:'hit',victim:0},listener).cue,'hurt');
  assert.equal(audibleEvent({...event,kind:'impact'},listener).cue,'impact');assert.equal(audibleEvent({...event,kind:'explosion'},listener).cue,'explosion');assert.equal(audibleEvent({...event,pos:{x:200,y:0,z:0}},listener),null);
});

test('nearby explosions shake the view briefly, distant blasts do not, and overlapping impulses remain bounded',()=>{
  const listener={x:0,y:1.57,z:0},blast={pos:{x:0,y:.1,z:-3},age:0};
  const near=explosionShake([blast],listener,.2);assert.ok(near.strength>.7);assert.ok(Math.abs(near.pitch)>.005);assert.equal(explosionShake([{...blast,pos:{x:50,y:0,z:0}}],listener,.2).strength,0);assert.equal(explosionShake([{...blast,age:.5}],listener,.2).strength,0);assert.equal(explosionShake(Array(20).fill(blast),listener,.2).strength,1);
});

test('explosion pool creates valid Engine particles, reuses six slots, fades fire before smoke and fully resets',()=>{
  const entities=[],effects=new ExplosionEffects({add(entity){entities.push(entity);}});
  try{
    for(let i=0;i<12;i++)effects.emit({x:i,y:.1,z:0},0);
    effects.update(0);let state=effects.snapshot();assert.equal(state.lights,6);assert.equal(state.rings.length,6);assert.ok(state.fireParticles>0&&state.debrisParticles>0);assert.equal(state.smokeParticles,0,'smoke must not obscure the initial flash');assert.ok(state.fireParticles<=state.capacity.fire&&state.smokeParticles<=state.capacity.smoke&&state.debrisParticles<=state.capacity.debris);
    for(let i=1;i<=60;i++)effects.update(i/60);state=effects.snapshot();assert.equal(state.lights,0);assert.equal(state.rings.length,0);assert.equal(state.fireParticles,0);assert.ok(state.smokeParticles>0);
    for(let i=61;i<=180;i++)effects.update(i/60);state=effects.snapshot();assert.equal(state.smokeParticles+state.debrisParticles,0);
    effects.emit({x:0,y:0,z:0},4);effects.reset();state=effects.snapshot();assert.equal(state.fireParticles+state.smokeParticles+state.debrisParticles+state.lights+state.rings.length,0);
  }finally{effects.dispose();for(const entity of entities)entity.destroy();}
});

test('audio teardown safely settles pending resume and suspend without reopening a closed context',async()=>{
  const previous=globalThis.AudioContext;let instance,count=0;
  class FakeAudioContext {
    state='suspended';sampleRate=6000;destination={};pending=[];
    constructor(){instance=this;count++;}
    createGain(){return {gain:{value:1},connect(){},disconnect(){}};}
    createBuffer(_channels,length){return {getChannelData:()=>new Float32Array(length)};}
    resume(){return new Promise((_resolve,reject)=>this.pending.push(reject));}
    suspend(){return new Promise((_resolve,reject)=>this.pending.push(reject));}
    close(){this.state='closed';for(const reject of this.pending)reject(new DOMException('AudioContext is closed.','InvalidStateError'));return Promise.resolve();}
  }
  globalThis.AudioContext=FakeAudioContext;
  try{const audio=new CombatAudio(),resuming=audio.unlock();audio.pause();audio.dispose();audio.dispose();await assert.doesNotReject(resuming);await audio.unlock();await Promise.resolve();assert.equal(instance.state,'closed');assert.equal(count,1);}finally{if(previous===undefined)delete globalThis.AudioContext;else globalThis.AudioContext=previous;}
});

test('death pose eases from standing to a grounded horizontal body and resets on respawn',()=>{
  const start=collapsePose({id:5,alive:false,respawn:3}),middle=collapsePose({id:5,alive:false,respawn:2.7}),end=collapsePose({id:5,alive:false,respawn:2});
  assert.equal(start.pitch,0);assert.ok(middle.pitch>0&&middle.pitch<Math.PI/2);assert.equal(end.pitch,Math.PI/2);assert.ok(end.hip<.3);assert.equal(collapsePose({id:5,alive:true,respawn:0}).hip,.82);
  assert.equal(collapsePose({id:5,alive:false,crouch:true,respawn:3}).hip,.42);
});

test('locomotion normalizes diagonals, collides with walls, jumps and falls to support',()=>{
  const a=controlled(),b=controlled();a.fighters[0].pos={x:-14,y:0,z:12};b.fighters[0].pos={x:-14,y:0,z:12};
  step(a,30,new Map([[0,{forward:1}]]));step(b,30,new Map([[0,{forward:1,strafe:1}]]));
  assert.ok(Math.abs(Math.hypot(b.fighters[0].pos.x+14,b.fighters[0].pos.z-12)-2.65)<.02);
  const c=controlled(),p=c.fighters[0];p.pos={x:-7,y:0,z:13};step(c,300,new Map([[0,{forward:1}]]));assert.ok(p.pos.z>=9.5+.32);
  tick(c,new Map([[0,{jump:true}]]));assert.ok(p.pos.y>0);step(c,120);assert.equal(p.pos.y,0);assert.equal(obstructed(c.map,p.pos),false);
});
test('grenades consume inventory once, bounce, explode with cover and team filtering',()=>{
  const m=controlled(),[a,b]=duel(m);a.yaw=Math.PI/2;a.grenadeCooldown=0;tick(m,new Map([[0,{grenade:true}]]));assert.equal(a.grenades,1);assert.equal(m.grenades.length,1);
  const g=m.grenades[0];g.pos={x:0,y:.11,z:5};g.vel={x:0,y:-1,z:0};g.fuse=.03;tick(m);assert.ok(g.pos.y>=.1);step(m,3);assert.equal(m.grenades.length,0);assert.ok(b.hp<100);assert.equal(a.hp,100);assert.equal(m.blasts.length,1);
  const n=controlled();const [c,d]=duel(n);d.pos={x:-7,y:0,z:0};n.grenades.push({id:1,owner:c.id,pos:{x:-7,y:1,z:12},vel:{x:0,y:0,z:0},fuse:.001});tick(n);assert.equal(d.hp,100);
});
test('death respawns with replenished supplies and bounded spawn protection',()=>{
  const m=controlled(),[a,b]=duel(m);a.weapon='sniper';tick(m,new Map([[0,{fire:true}]]));assert.equal(b.alive,false);
  step(m,182);assert.equal(b.alive,true);assert.equal(b.hp,100);assert.equal(b.deaths,1);assert.equal(b.grenades,2);assert.ok(b.protection>1.9);
});
test('time and score terminate matches; pause freezes authoritative state',()=>{
  const m=controlled();m.phase='paused';const before=JSON.stringify({...m,nav:null});step(m,120,new Map([[0,{fire:true,forward:1}]]));assert.equal(JSON.stringify({...m,nav:null}),before);
  m.phase='playing';m.remaining=STEP;tick(m);assert.equal(m.phase,'finished');assert.equal(m.winner,'draw');
  const n=controlled();duel(n);n.goal=1;n.fighters[0].weapon='sniper';tick(n,new Map([[0,{fire:true}]]));assert.equal(n.phase,'finished');assert.equal(n.winner,0);
});
test('seeded 5v5 AI battles are deterministic, navigate and produce kills on both maps',()=>{
  for(const id of Object.keys(MAPS)){
    const a=createMatch(id,1234),b=createMatch(id,1234);a.phase=b.phase='playing';a.goal=b.goal=200;
    a.fighters[0].controller=b.fighters[0].controller='ai';
    for(let i=0;i<5400;i++){tick(a);tick(b);}
    assert.deepEqual(a.fighters,b.fighters);assert.deepEqual(a.scores,b.scores);assert.ok(a.scores[0]+a.scores[1]>2,`${id}: AI combat makes progress`);
    assert.ok(a.fighters.every(p=>Number.isFinite(p.pos.x)&&!obstructed(a.map,p.pos)),`${id}: AI stays on traversable space`);
    assert.ok(a.traces.length<48);assert.ok(a.grenades.length<=20);assert.ok(a.feed.length<=5);
  }
});
test('slab intersections handle parallel rays and finite limits',()=>{
  const box={x:0,y:1,z:0,w:2,h:2,d:2,solid:true,kind:'wall'};
  assert.equal(rayBox({x:0,y:1,z:5},{x:0,y:0,z:-1},box,10),4);
  assert.equal(rayBox({x:3,y:1,z:5},{x:0,y:0,z:-1},box),null);
  assert.equal(rayBox({x:0,y:1,z:5},{x:0,y:0,z:-1},box,3),null);
});
test('saved settings accept valid totals and reject corrupt maps, flags and statistics',()=>{
  const good={map:'dust-route',muted:false,ai:true,matches:2,wins:1,kills:18};assert.equal(isPreferences(good),true);
  for(const bad of [null,{}, {...good,map:'de_dust2'},{...good,wins:3},{...good,kills:NaN},{...good,muted:0},{...good,matches:-1}])assert.equal(isPreferences(bad),false);
});
test('weapon instances preserve nested meshes and isolate component transforms and teardown',()=>{
  const template=new Entity('gltf root').addComponent(new CartesianTransform3D()),mesh=new Mesh3D(createBox3D(),new PbrMaterial());
  template.addChild(new Entity('weapon mesh').addComponent(new CartesianTransform3D({position:[.1,.2,.3]})).addComponent(mesh));
  const a=instantiateModel(template),b=instantiateModel(template);
  assert.equal(a.children.length,1);assert.equal(b.children.length,1);
  assert.notEqual(a.getComponent(CartesianTransform3D),template.getComponent(CartesianTransform3D));
  assert.notEqual(a.children[0].getComponent(CartesianTransform3D),b.children[0].getComponent(CartesianTransform3D));
  assert.notEqual(a.children[0].getComponent(Mesh3D),mesh);
  assert.equal(a.children[0].getComponent(Mesh3D).geometry,mesh.geometry);
  a.getComponent(CartesianTransform3D).setPosition(20,0,0);assert.equal(template.getComponent(CartesianTransform3D).position[0],0);assert.equal(b.getComponent(CartesianTransform3D).position[0],0);
  a.destroy();assert.equal(template.children[0].destroyed,false);assert.equal(b.children[0].destroyed,false);b.destroy();template.destroy();
});
test('vendored models retain the CC0 license, source and SHA256 integrity',()=>{
  const base=new URL('../frontline-fps/assets/',import.meta.url),provenance=JSON.parse(readFileSync(new URL('provenance.json',base)));
  assert.equal(provenance.license,'CC0-1.0');assert.match(readFileSync(new URL('models/LICENSE-Kenney.txt',base),'utf8'),/Creative Commons Zero/);
  for(const asset of provenance.files){
    const bytes=readFileSync(new URL(asset.path,base));assert.equal(bytes.length,asset.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256);if(!asset.path.endsWith('.glb'))continue;assert.equal(bytes.readUInt32LE(0),0x46546c67);
    const muzzle=MUZZLES[asset.path.split('/').at(-1).replace('.glb','')];if(!muzzle)continue;
    const jsonLength=bytes.readUInt32LE(12),gltf=JSON.parse(bytes.toString('utf8',20,20+jsonLength)),accessors=gltf.meshes.flatMap(m=>m.primitives.map(p=>gltf.accessors[p.attributes.POSITION])),front=Math.min(...accessors.map(a=>a.min[2])),vertices=[];
    assert.ok(Math.abs(muzzle[2]-front)<.001,`${asset.path}: barrel front across every material primitive`);
    for(const accessor of accessors){assert.equal(accessor.componentType,5126);const view=gltf.bufferViews[accessor.bufferView];for(let i=0;i<accessor.count;i++){const offset=28+jsonLength+(view.byteOffset??0)+(accessor.byteOffset??0)+i*(view.byteStride??12),z=bytes.readFloatLE(offset+8);if(z<front+.0002)vertices.push([bytes.readFloatLE(offset),bytes.readFloatLE(offset+4)]);}}
    assert.ok(vertices.length>0);for(const axis of [0,1]){const values=vertices.map(p=>p[axis]),centre=(Math.min(...values)+Math.max(...values))/2;assert.ok(Math.abs(muzzle[axis]-centre)<.003,`${asset.path}: muzzle centred on barrel geometry`);}
    if(!asset.path.endsWith('pistol.glb')){const ys=vertices.map(p=>p[1]);assert.ok(Math.max(...ys)-Math.min(...ys)<.07,`${asset.path}: narrow barrel cap faces forward, rather than the tall butt plate`);}
  }
});
test('nine HD character files preserve original textures, animation, provenance and independent skin palettes',async()=>{
  const base=new URL('../frontline-fps/assets/',import.meta.url),p=JSON.parse(readFileSync(new URL('goldsrc-provenance.json',base)));
  assert.equal(p.files.length,9);assert.equal(FIGHTER_CHARACTERS.length,10);assert.deepEqual([...new Set(FIGHTER_CHARACTERS)],CHARACTER_IDS);assert.equal(p.license,'not specified by source pack');assert.ok(readFileSync(new URL(p.credits,base)).length>10000);
  const geometries=root=>[...(root.getComponent(Mesh3D)?[root.getComponent(Mesh3D).geometry]:[]),...root.children.flatMap(geometries)];
  const digest=g=>createHash('sha256').update(Buffer.from(g.skinning.jointMatrices.buffer)).digest('hex');
  for(const f of p.files){
    const bytes=readFileSync(new URL(f.path,base));assert.equal(bytes.length,f.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),f.sha256);
    const j=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));assert.ok(j.images.length>0&&j.images.every(i=>i.bufferView>=0));assert.ok(j.skins[0].joints.length>=20);assert.ok(j.nodes.filter(n=>'skin'in n).every(n=>!j.nodes.some(p=>p.children?.includes(j.nodes.indexOf(n)))));
    const url='data:model/gltf-binary;base64,'+bytes.toString('base64'),a=await loadGltfModel(url,{assetManager:null});let b;
    try{
      for(const name of ['Idle','Walk','Run','Crouch','CrouchWalk','Jump','Death','RifleAim','RifleFire','RifleReload'])assert.ok(a.animationClips.some(c=>c.name===name),f.character+': '+name);
      const ga=geometries(a.root);assert.ok(ga.length>0&&ga.every(g=>g.skinning));const before=ga.map(digest);
      if(f.character==='arctic')b=await loadGltfModel(url,{assetManager:null});const gb=b?geometries(b.root):[],other=gb.map(digest);
      applyGltfAnimationClip(a.animationClips.find(c=>c.name==='Walk'),.24);assert.ok(ga.some((g,i)=>digest(g)!==before[i]));assert.deepEqual(gb.map(digest),other);
      applyGltfAnimationClip(a.animationClips.find(c=>c.name==='Crouch'),.1);assert.ok(ga.every(g=>g.skinning.jointMatrices.every(Number.isFinite)));
    }finally{disposeGltfModel(a);if(b)disposeGltfModel(b);}
  }
});

test('all nine characters retain leg gait while both hands grip every weapon in standing and crouching movement',async()=>{
  const {Transform3D}=await import('@haiyue/engine/components'),{vec3,mat4}=await import('wgpu-matrix');
  for(const name of CHARACTER_IDS){
    const bytes=readFileSync(new URL(`../frontline-fps/assets/models/goldsrc/${name}.glb`,import.meta.url)),model=await loadGltfModel('data:model/gltf-binary;base64,'+bytes.toString('base64'),{assetManager:null});
    try{
      const targets=new Map(model.animationClips[0].channels.map(c=>[c.target.entity.name,c.target]));
      applyGltfAnimationClip(model.animationClips.find(c=>c.name==='Walk'),7/30);
      const foot=targets.get('Bip01 L Foot').entity.getComponent(Transform3D),walkingFoot=Array.from(foot.worldMatrix);
      const rig=new CharacterPose(model);
      for(const weapon of ['rifle','pistol','sniper'])for(const crouch of [false,true])for(const moving of [false,true])for(const pitch of [-.5,0,.5]){
        rig.update({alive:true,moving,crouch,weapon,pitch,reload:0,muzzle:0},.25);
        const s=rig.snapshot();assert.equal(s.holding,'RifleAim');assert.equal(s.locomotion,crouch?(moving?'CrouchWalk':'Crouch'):moving?'Walk':'Idle');
        const palms={};for(const [side,label] of [['right','R'],['left','L']])palms[side]=vec3.transformMat4([2.5,-.4,0],targets.get(`Bip01 ${label} Hand`).transform.worldMatrix);
        for(const side of ['right','left'])assert.ok(vec3.distance(palms[side],vec3.transformMat4(WORLD_GRIPS[weapon][side],rig.weaponMatrix))<.01,`${name} ${weapon} ${crouch} ${moving} ${pitch}: ${side} palm touches the weapon`);
        if(pitch===0)for(const label of ['L','R']){
          const wrist=targets.get(`Bip01 ${label} Hand`).transform.worldMatrix;
          const elbow=targets.get(`Bip01 ${label} Forearm`).transform.worldMatrix;
          const forearm=vec3.subtract(mat4.getTranslation(wrist),mat4.getTranslation(elbow));
          const fingers=vec3.transformMat4Upper3x3([1,0,0],wrist);
          assert.ok(vec3.angle(forearm,fingers)<Math.PI/3,`${name} ${weapon} ${label}: the wrist stays within a natural bend while holding the weapon`);
        }
        assert.ok(Math.abs(palms.left[0]-palms.right[0])<.15,'arms cannot return to the gait T-pose');assert.ok(rig.weaponMatrix.every(Number.isFinite));
        if(!crouch&&moving)assert.ok(foot.worldMatrix.every((v,i)=>Math.abs(v-walkingFoot[i])<.0001),'upper-body grip must not overwrite lower-body gait');
      }
      rig.update({alive:true,moving:true,crouch:false,weapon:'rifle',pitch:0,reload:1.2,muzzle:0},.8);assert.equal(rig.snapshot().holding,'RifleReload');assert.ok(rig.snapshot().rightError<.01,'reload keeps the weapon in the right hand');
      const body=new Entity('translated player').addComponent(new CartesianTransform3D().setPosition(7,2,-5).setRotation(0,1.1,0)),hips=new Entity('hips').addComponent(new CartesianTransform3D().setPosition(0,.82,0)),frame=new Entity('model').addComponent(new CartesianTransform3D().setPosition(0,-.82,0));body.addChild(hips);hips.addChild(frame);frame.addChild(model.root);
      rig.update({alive:true,moving:true,crouch:true,weapon:'pistol',pitch:.2,reload:0,muzzle:0},.9);
      const world=mat4.multiply(body.getComponent(Transform3D).localMatrix,mat4.multiply(hips.getComponent(Transform3D).localMatrix,frame.getComponent(Transform3D).localMatrix)),weaponWorld=mat4.multiply(world,rig.weaponMatrix);
      const right=vec3.transformMat4([2.5,-.4,0],targets.get('Bip01 R Hand').transform.worldMatrix);assert.ok(vec3.distance(right,vec3.transformMat4(WORLD_GRIPS.pistol.right,weaponWorld))<.01,'world movement and hip offsets keep the weapon attached');
    }finally{disposeGltfModel(model);}
  }
});

test('first person uses each current HD character forearms, original textures and live skinning without copying torso or changing world meshes',async()=>{
  for(const name of CHARACTER_IDS){
    const bytes=readFileSync(new URL(`../frontline-fps/assets/models/goldsrc/${name}.glb`,import.meta.url)),model=await loadGltfModel('data:model/gltf-binary;base64,'+bytes.toString('base64'),{assetManager:null});let arms;
    try{
      const skins=model.animationClips[0].skinnedPrimitives,originalIndices=skins.map(s=>Array.from(s.geometry.indices)),pose=new CharacterPose(model);arms=new FirstPersonArms(model,name);
      const sourceMeshes=new Map();const visit=e=>{const mesh=e.getComponent(Mesh3D);if(mesh)sourceMeshes.set(mesh.geometry,mesh);e.children.forEach(visit);};visit(model.root);
      const state=arms.snapshot();assert.equal(state.character,name);assert.ok(state.skinned&&state.textured&&state.meshes>0&&state.triangles>100);
      assert.ok(state.triangles<originalIndices.reduce((n,a)=>n+a.length/3,0)/2,'first person renders an arm subset, excluding the torso and head');
      for(const child of arms.root.children){
        const mesh=child.getComponent(Mesh3D),source=skins.find(s=>s.geometry.skinning.weights===mesh.geometry.skinning.weights);assert.ok(source);assert.equal(mesh.material,sourceMeshes.get(source.geometry).material,'the current character original sleeve and glove textures are retained');
        for(const index of mesh.geometry.indices){
          let weight=0;for(let j=0;j<4;j++){const vertex=index*4+j,target=source.jointTargets[source.geometry.skinning.joints[vertex]];for(let e=target?.entity;e&&e!==model.root;e=e.parent)if(/^Bip01 [LR] Forearm$/.test(e.name)){weight+=source.geometry.skinning.weights[vertex];break;}}
          assert.ok(weight>.5,'every rendered vertex belongs to a forearm, hand or finger');
        }
      }
      let before;
      for(const weapon of ['rifle','pistol','sniper']){
        pose.update({alive:true,moving:true,crouch:false,weapon,pitch:.4,reload:0,muzzle:0},.25);arms.sync(pose.weaponMatrix);
        for(const child of arms.root.children){const geometry=child.getComponent(Mesh3D).geometry,source=skins.find(s=>s.geometry.skinning.weights===geometry.skinning.weights);assert.deepEqual(geometry.skinning.jointMatrices,source.geometry.skinning.jointMatrices);assert.notEqual(geometry.skinning.jointMatrices,source.geometry.skinning.jointMatrices,'view palette storage cannot mutate the world character');}
        const palette=arms.root.children[0].getComponent(Mesh3D).geometry.skinning.jointMatrices.slice();if(before)assert.notDeepEqual(palette,before,'switching weapons changes the actual first person skin pose');before=palette;
      }
      pose.update({alive:true,moving:false,crouch:true,weapon:'sniper',pitch:0,reload:1,muzzle:0},1);arms.sync(pose.weaponMatrix);assert.notDeepEqual(arms.root.children[0].getComponent(Mesh3D).geometry.skinning.jointMatrices,before,'reload updates the visible hand skeleton');
      assert.deepEqual(skins.map(s=>Array.from(s.geometry.indices)),originalIndices,'extracting view arms never removes triangles from the world character');
      arms.dispose();assert.equal(arms.snapshot().meshes,0);
    }finally{arms?.dispose();disposeGltfModel(model);}
  }
});

test('retained CC0 SWAT palettes remain independent for reuse in other scenes',async()=>{
  const bytes=readFileSync(new URL('../frontline-fps/assets/models/soldier.glb',import.meta.url)),url='data:model/gltf-binary;base64,'+bytes.toString('base64'),a=await loadGltfModel(url,{assetManager:null});let b;
  try{
    b=await loadGltfModel(url,{assetManager:null});assert.deepEqual(a.animationClips.map(c=>c.name),['Idle','Walk','Crouch','CrouchWalk']);assert.deepEqual(a.materialVariants,['Alpha','Bravo']);
    const geometries=root=>{const result=[];const visit=e=>{const mesh=e.getComponent(Mesh3D);if(mesh)result.push(mesh.geometry);for(const c of e.children)visit(c);};visit(root);return result;},ga=geometries(a.root),gb=geometries(b.root),digest=geometry=>{const m=geometry.skinning.jointMatrices;return createHash('sha256').update(Buffer.from(m.buffer,m.byteOffset,m.byteLength)).digest('hex');};
    assert.ok(ga.length>=4);assert.equal(ga.length,gb.length);assert.ok(ga.every((geometry,i)=>geometry.skinning&&geometry!==gb[i]&&geometry.skinning.jointMatrices!==gb[i].skinning.jointMatrices));
    const original=gb.map(digest);applyGltfAnimationClip(a.animationClips.find(c=>c.name==='Walk'),.2);assert.ok(ga.some((geometry,i)=>digest(geometry)!==original[i]),'walk changes the actual skin matrices uploaded to the GPU');assert.deepEqual(gb.map(digest),original,'another fighter retains its own pose');
    applyGltfAnimationClip(a.animationClips.find(c=>c.name==='Crouch'),0);assert.ok(ga.every(geometry=>geometry.skinning.jointMatrices.every(Number.isFinite)),'crouch produces finite GPU skin palettes');
  }finally{disposeGltfModel(a);if(b)disposeGltfModel(b);}
});
