import { Entity, Mesh3D, PbrMaterial } from '@haiyue/engine';
import { Transform3D } from '@haiyue/engine/components';
import { Geometry3D } from '@haiyue/engine/geometry';
import type { LoadedGltfModel } from '@haiyue/extensions/gltf';
import { mat4, vec3 } from 'wgpu-matrix';

/** Keep the elbow cut below the camera frame while preserving the original wrist and fingers. */
function viewPositions(skin:LoadedGltfModel['animationClips'][number]['skinnedPrimitives'][number]):Float32Array{
  const positions=skin.geometry.positions.slice(),data=skin.geometry.skinning!;
  for(let joint=0;joint<skin.jointTargets.length;joint++){
    const name=skin.jointTargets[joint]?.entity.name;if(!name||!/^Bip01 [LR] Forearm$/.test(name))continue;
    const hand=skin.jointTargets.findIndex(t=>t?.entity.name===name.replace('Forearm','Hand'));if(hand<0)continue;
    const wrist=mat4.getTranslation(mat4.inverse(skin.inverseBindMatrices[hand]!)),elbow=mat4.getTranslation(mat4.inverse(skin.inverseBindMatrices[joint]!)),axis=vec3.subtract(elbow,wrist),lengthSquared=vec3.lengthSq(axis);
    for(let v=0;v<skin.geometry.vertexCount;v++){
      let weight=0;for(let i=0;i<4;i++)if(data.joints[v*4+i]===joint)weight+=data.weights[v*4+i]!;if(!weight)continue;
      const point=positions.subarray(v*3,v*3+3);
      const along=vec3.dot(vec3.subtract(point,wrist),axis)/lengthSquared;
      // Leave the cuff untouched and extend only the sleeve towards the elbow.
      const t=Math.max(0,Math.min(1,(along-.28)/.72));
      const extension=t*t*(3-2*t)*.85*weight;
      for(let i=0;i<3;i++)positions[v*3+i]!+=axis[i]!*extension;
    }
  }
  return positions;
}

/** Draw the current player's textured forearms, sharing the actor's animated skin palette. */
export class FirstPersonArms {
  readonly root=new Entity('HD first person arms').addComponent(new Transform3D());
  readonly character:string;
  private parts:{source:Geometry3D;geometry:Geometry3D;transform:Transform3D;meshMatrix:Float32Array;textured:boolean}[]=[];
  constructor(model:LoadedGltfModel,character:string){
    this.character=character;
    const skins=model.animationClips[0]!.skinnedPrimitives;
    const meshes=new Map<Geometry3D,Mesh3D>();const visit=(e:Entity)=>{const mesh=e.getComponent(Mesh3D);if(mesh)meshes.set(mesh.geometry,mesh);e.children.forEach(visit);};visit(model.root);
    const isArm=(entity:Entity|null):boolean=>{for(let e=entity;e&&e!==model.root;e=e.parent)if(/^Bip01 [LR] Forearm$/.test(e.name))return true;return false;};
    for(const skin of skins){
      const source=skin.geometry,data=source.skinning,mesh=meshes.get(source);if(!data||!mesh)continue;
      const armJoints=new Set(skin.jointTargets.flatMap((target,i)=>target&&isArm(target.entity)?[i]:[]));
      const armVertex=(v:number)=>{let weight=0;for(let i=0;i<4;i++)if(armJoints.has(data.joints[v*4+i]!))weight+=data.weights[v*4+i]!;return weight>.5;};
      const indices:number[]=[];
      for(let i=0;i<(source.indices?.length??source.vertexCount);i+=3){const triangle=[0,1,2].map(n=>source.indices?.[i+n]??i+n);if(triangle.every(armVertex))indices.push(...triangle);}
      if(!indices.length)continue;
      const geometry=new Geometry3D({positions:viewPositions(skin),...(source.normals?{normals:source.normals}:{}),textureCoordinates:[...source.textureCoordinates].map(([set,data])=>({set,data})),textureCoordinateLayout:source.textureCoordinateLayout,indices:new Uint32Array(indices),...(source.cullMode?{cullMode:source.cullMode}:{}),...(source.frontFace?{frontFace:source.frontFace}:{}),skinning:{joints:data.joints,weights:data.weights,jointMatrices:data.jointMatrices.slice()},boundsMode:'dynamic'});
      const transform=new Transform3D();this.root.addChild(new Entity('HD sleeves and gloves').addComponent(transform).addComponent(new Mesh3D(geometry,mesh.material)));
      let meshMatrix=mat4.identity();for(let e:Entity|null=skin.meshEntity;e&&e!==model.root;e=e.parent){const t=e.getComponent(Transform3D);if(t)meshMatrix=mat4.multiply(t.localMatrix,meshMatrix);}
      this.parts.push({source,geometry,transform,meshMatrix,textured:!!geometry.getTextureCoordinates(0)&&mesh.material instanceof PbrMaterial&&!!mesh.material.baseColorTexture});
    }
    if(!this.parts.length)throw Error(`Character ${character} has no skinned forearms`);
  }
  sync(weaponMatrix:Float32Array):void{
    // Cancel the world weapon mount, then use the same 0.75 scale as the view weapon.
    const mount=mat4.multiply(mat4.scaling([.75,.75,.75]),mat4.inverse(weaponMatrix));
    for(const part of this.parts){part.transform.setMatrix(mat4.multiply(mount,part.meshMatrix));part.geometry.updateSkinningMatrices(part.source.skinning!.jointMatrices);}
  }
  snapshot(){return {character:this.character,meshes:this.parts.length,triangles:this.parts.reduce((n,p)=>n+p.geometry.indexCount/3,0),textured:this.parts.every(p=>p.textured),skinned:this.parts.every(p=>!!p.geometry.skinning)};}
  dispose():void{this.root.destroy();this.parts=[];}
}
