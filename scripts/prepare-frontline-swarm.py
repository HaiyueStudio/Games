"""Blender --background --factory-startup --disable-autoexec --python this.py -- <source-directory>.

Guillaume "GuieA_7" Englert's Spider and Scorpion, CC BY-SA 4.0.
Converted GLBs retain that license; see assets/models/LICENSE-Swarm.txt.
"""
import bpy, hashlib, json, math, os, sys
from mathutils import Vector

root=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
source_root=sys.argv[sys.argv.index('--')+1]
output=os.path.join(root,'games/frontline-fps/assets/models')
config=[('spider','Spider',1.9,0,'a81c745c7ed93901832c63ee96f20a43a9587b71f2f51d72cb637d8b7988038b','fb931c22219387d8a4de8655eae42c64b9baf5a8b7de806a8d0cb8627bcd5d3b','https://opengameart.org/node/77428'),
        ('scorpion','Scorpion',3.1,math.pi,'5b13f82ce7faaa43887531901969fc25acc4a9042a9533d511a4cd71d040f0d2','63908b77329051db8e4ceb27a3944821f552a7e2ef2f77773d98e652afbda87b','https://opengameart.org/content/scorpion-3d')]
sha=lambda path:hashlib.sha256(open(path,'rb').read()).hexdigest()
import struct
from mathutils import Matrix
records=[]
for name,folder,length,rotation,blend_hash,image_hash,url in config:
    source=os.path.join(source_root,name,folder,name+'.blend');image_path=os.path.join(source_root,name,folder,name+'.png')
    assert sha(source)==blend_hash and sha(image_path)==image_hash,'Source differs from recorded original'
    print('SWARM_OPEN',name,flush=True)
    bpy.ops.wm.open_mainfile(filepath=source,load_ui=False,use_scripts=False)
    arm=next(o for o in bpy.context.scene.objects if o.type=='ARMATURE')
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
    original={label:bpy.data.actions[label] for label in ['idle','walk','attack','die']}
    for track in arm.animation_data.nla_tracks:track.mute=True
    arm.animation_data.action=original['idle'];bpy.context.scene.frame_set(1);bpy.context.view_layer.update();dg=bpy.context.evaluated_depsgraph_get()
    vertices=[o.matrix_world@v.co for o in meshes for v in o.evaluated_get(dg).data.vertices]
    lo=[min(v[i] for v in vertices) for i in range(3)];hi=[max(v[i] for v in vertices) for i in range(3)]
    scale=length/(hi[1]-lo[1]);cx=(hi[0]+lo[0])/2;cy=(hi[1]+lo[1])/2
    yup=Matrix(((1,0,0,0),(0,0,1,0),(0,-1,0,0),(0,0,0,1)))
    convert=yup@Matrix.Rotation(rotation,4,'Z')@Matrix.Scale(scale,4)@Matrix.Translation((-cx,-cy,-lo[2]))
    bones=list(arm.data.bones);ids={b.name:i for i,b in enumerate(bones)}
    gltf={'asset':{'version':'2.0','generator':'Haiyue Blender skeleton baking','copyright':'Guillaume "GuieA_7" Englert; CC BY-SA 4.0; '+url+'; format/axis/material conversion and animation baking by HaiyueStudio; derived model CC BY-SA 4.0.'},'scene':0,'scenes':[{'nodes':[]}],'nodes':[],'meshes':[],'skins':[],'materials':[{'name':name+' chitin','pbrMetallicRoughness':{'baseColorTexture':{'index':0},'metallicFactor':.08,'roughnessFactor':.78}}],'textures':[{'source':0}],'images':[],'accessors':[],'bufferViews':[],'buffers':[{}],'animations':[]}
    binary=bytearray()
    def view(data,target=None):
        while len(binary)%4:binary.append(0)
        index=len(gltf['bufferViews']);gltf['bufferViews'].append({'buffer':0,'byteOffset':len(binary),'byteLength':len(data),**({'target':target} if target else {})});binary.extend(data);return index
    def accessor(values,kind,component=5126,target=None):
        n={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[kind]
        flat=[v for row in values for v in row];data=struct.pack('<'+('f' if component==5126 else 'H')*len(flat),*flat)
        index=len(gltf['accessors']);gltf['accessors'].append({'bufferView':view(data,target),'componentType':component,'count':len(values),'type':kind,**({'min':[min(row[i] for row in values) for i in range(n)],'max':[max(row[i] for row in values) for i in range(n)]} if kind in ['SCALAR','VEC3'] else {})});return index
    def trs(matrix):
        pos,rot,size=matrix.decompose();rot.normalize();return list(pos),[rot.x,rot.y,rot.z,rot.w],list(size)
    world={b.name:convert@arm.matrix_world@b.matrix_local for b in bones}
    for bone in bones:
        local=world[bone.parent.name].inverted()@world[bone.name] if bone.parent else world[bone.name]
        pos,rot,size=trs(local);gltf['nodes'].append({'name':bone.name,'translation':pos,'rotation':rot,'scale':size,**({'children':[ids[b.name] for b in bone.children]} if bone.children else {})})
        if not bone.parent:gltf['scenes'][0]['nodes'].append(ids[bone.name])
    inverse=accessor([[world[b.name].inverted()[r][c] for c in range(4) for r in range(4)] for b in bones],'MAT4')
    gltf['skins'].append({'joints':list(range(len(bones))),'inverseBindMatrices':inverse})
    for obj in meshes:
        mesh=obj.data;mesh.calc_normals_split();mesh.calc_loop_triangles();uv=mesh.uv_layers.active.data
        points=[];normals=[];coords=[];joints=[];weights=[];matrix=convert@obj.matrix_world;normal_matrix=matrix.to_3x3().inverted().transposed()
        for triangle in mesh.loop_triangles:
            for loop_id in triangle.loops:
                loop=mesh.loops[loop_id];vertex=mesh.vertices[loop.vertex_index]
                influences=sorted([(ids[obj.vertex_groups[g.group].name],g.weight) for g in vertex.groups if obj.vertex_groups[g.group].name in ids],key=lambda pair:-pair[1])[:4] or [(0,1)]
                total=sum(w for j,w in influences);js=[j for j,w in influences];ws=[w/total for j,w in influences]
                points.append(list(matrix@vertex.co));normals.append(list((normal_matrix@loop.normal).normalized()));coords.append([uv[loop_id].uv.x,1-uv[loop_id].uv.y]);joints.append(js+[0]*(4-len(js)));weights.append(ws+[0]*(4-len(ws)))
        attributes={key:accessor(data,kind,component,34962) for key,data,kind,component in [('POSITION',points,'VEC3',5126),('NORMAL',normals,'VEC3',5126),('TEXCOORD_0',coords,'VEC2',5126),('JOINTS_0',joints,'VEC4',5123),('WEIGHTS_0',weights,'VEC4',5126)]}
        mid=len(gltf['meshes']);gltf['meshes'].append({'name':name,'primitives':[{'attributes':attributes,'material':0}]});nid=len(gltf['nodes']);gltf['nodes'].append({'name':name,'mesh':mid,'skin':0});gltf['scenes'][0]['nodes'].append(nid)
    gltf['images'].append({'bufferView':view(open(image_path,'rb').read()),'mimeType':'image/png','name':name+' original texture'})
    for label,title in [('idle','Idle'),('walk','Walk'),('attack','Attack'),('die','Death')]:
        arm.animation_data.action=original[label];start,end=original[label].frame_range;frames=list(range(math.floor(start),math.ceil(end)+1));times=accessor([[(frame-frames[0])/25] for frame in frames],'SCALAR')
        channels={b.name:{'translation':[],'rotation':[],'scale':[]} for b in bones}
        for frame in frames:
            bpy.context.scene.frame_set(frame);bpy.context.view_layer.update();dg=bpy.context.evaluated_depsgraph_get();evaluated=arm.evaluated_get(dg)
            poses={b.name:convert@evaluated.matrix_world@evaluated.pose.bones[b.name].matrix for b in bones}
            for bone in bones:
                local=poses[bone.parent.name].inverted()@poses[bone.name] if bone.parent else poses[bone.name]
                pos,rot,size=trs(local)
                for path,value in [('translation',pos),('rotation',rot),('scale',size)]:channels[bone.name][path].append(value)
        animation={'name':title,'samplers':[],'channels':[]}
        for bone in bones:
            for path,values in channels[bone.name].items():
                output_id=accessor(values,'VEC4' if path=='rotation' else 'VEC3');sid=len(animation['samplers']);animation['samplers'].append({'input':times,'output':output_id,'interpolation':'LINEAR'});animation['channels'].append({'sampler':sid,'target':{'node':ids[bone.name],'path':path}})
        gltf['animations'].append(animation)
    gltf['buffers'][0]['byteLength']=len(binary)
    while len(binary)%4:binary.append(0)
    encoded=json.dumps(gltf,separators=(',',':')).encode('utf8')
    while len(encoded)%4:encoded+=b' '
    glb=struct.pack('<III',0x46546c67,2,12+8+len(encoded)+8+len(binary))+struct.pack('<II',len(encoded),0x4e4f534a)+encoded+struct.pack('<II',len(binary),0x004e4942)+binary
    destination=os.path.join(output,'swarm-'+name+'.glb');open(destination,'wb').write(glb)
    records.append({'path':'models/swarm-'+name+'.glb','author':'Guillaume "GuieA_7" Englert','source':url,'license':'CC-BY-SA-4.0','licenseUrl':'https://creativecommons.org/licenses/by-sa/4.0/','sourceSha256':blend_hash,'textureSha256':image_hash,'bytes':len(glb),'sha256':sha(destination),'bones':len(bones),'normalizedLength':length,'animations':['Idle','Walk','Attack','Death'],'modifications':'Embedded original PNG; PBR material; metre/axis normalization; original IK sampled at 25 Hz into glTF joint TRS. Derived model retains CC BY-SA 4.0.'})
    print('SWARM_EXPORTED',name,len(glb),flush=True)
with open(os.path.join(root,'games/frontline-fps/assets/swarm-provenance.json'),'w',encoding='utf8') as handle:json.dump({'schemaVersion':1,'license':'CC-BY-SA-4.0','generator':'scripts/prepare-frontline-swarm.py','files':records},handle,indent=2,ensure_ascii=False)
