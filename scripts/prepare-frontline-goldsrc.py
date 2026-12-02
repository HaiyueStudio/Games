"""Convert the locally downloaded CS HD Players Pack to animated glTF 2.0.

Blender --background --factory-startup --disable-autoexec --python this.py --
  <local-experiment-directory> <character-name>
Original credits are retained; the MOD pack does not specify a redistribution license.
"""
import bpy, hashlib, json, math, os, re, shutil, struct, sys

def normalize_gltf(path):
    """Keep skinned meshes at scene root; all posing/units belong to the joints.

    glTF skinning ignores a mesh node's own transforms. Blender 2.83 leaves
    these nodes under the armature, which produces validator warnings.
    Moving only the mesh nodes leaves the joint hierarchy and bind poses intact.
    """
    raw=open(path,'rb').read();length=struct.unpack_from('<I',raw,12)[0]
    doc=json.loads(raw[20:20+length]);tail=raw[20+length:]
    for node in doc['nodes']:
        if node.get('name')=='GoldSrc metres and forward axis':node['rotation']=[0,1,0,0]
    for i,node in enumerate(doc['nodes']):
        if 'mesh' not in node or 'skin' not in node:continue
        for parent in doc['nodes']:
            if i in parent.get('children',[]):parent['children'].remove(i)
        for scene in doc['scenes']:
            if i not in scene['nodes']:scene['nodes'].append(i)
        for key in ['matrix','translation','rotation','scale']:node.pop(key,None)
    for mesh in doc['meshes']:
        for primitive in mesh['primitives']:
            for accessor in primitive['attributes'].values():doc['bufferViews'][doc['accessors'][accessor]['bufferView']]['target']=34962
            if 'indices' in primitive:doc['bufferViews'][doc['accessors'][primitive['indices']]['bufferView']]['target']=34963
    encoded=json.dumps(doc,separators=(',',':')).encode();encoded+=b' '*((-len(encoded))%4)
    open(path,'wb').write(struct.pack('<4sII',b'glTF',2,20+len(encoded)+len(tail))+struct.pack('<II',len(encoded),0x4e4f534a)+encoded+tail)

repo=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
source,name=sys.argv[sys.argv.index('--')+1:][:2]
names=['urban','gign','gsg9','sas','vip','arctic','guerilla','leet','terror']
assert name in names
tools=os.path.join(source,'tools/source-tools/Artfunkel-BlenderSourceTools-5d35769')
sys.path.insert(0,tools)
import io_scene_valvesource
io_scene_valvesource.register()
folder=os.path.join(source,'decompiled',name)
mdl=os.path.join(source,'pack/cstrike/models/player',name,name+'.mdl')
raw=open(mdl,'rb').read();assert raw[:4]==b'IDST' and struct.unpack_from('<i',raw,4)[0]==10
count,offset=struct.unpack_from('<ii',raw,164)
sequences={}
for i in range(count):
    start=offset+i*176;label=raw[start:start+32].split(b'\0')[0].decode('ascii')
    sequences[label]={'fps':struct.unpack_from('<f',raw,start+32)[0]}
items=json.load(open(os.path.join(source,'previews/preview-assets.json')))
textures={t['name'].lower():t for item in items if item['name']==name for t in item['textures']}
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
qc=open(os.path.join(folder,name+'.qc')).read();parts=[]
for label,body in re.findall(r'\$bodygroup\s+"([^"]+)"\s*\{([^}]+)\}',qc):
    choices=re.findall(r'^\s*studio\s+"([^"]+)"',body,re.M)
    if choices and not re.search(r'^\s*blank\s*$',body,re.M):parts.append(choices[0])
assert parts,'No visible bodygroups'
arm=None
for part in parts:
    if arm:
        bpy.ops.object.select_all(action='DESELECT');arm.select_set(True);bpy.context.view_layer.objects.active=arm
    bpy.ops.import_scene.smd(filepath=os.path.join(folder,part+'.smd'),doAnim=False,createCollections=False,append='VALIDATE' if arm else 'NEW_ARMATURE',rotMode='QUATERNION')
    arm=next(o for o in bpy.context.scene.objects if o.type=='ARMATURE')
materials={m for o in bpy.context.scene.objects if o.type=='MESH' for m in o.data.materials if m}
for material in materials:
    key=material.name.lower()
    if key not in textures:key=next((k for k in textures if os.path.splitext(k)[0]==key),None)
    assert key,'Missing texture '+material.name
    t=textures[key];material.use_nodes=True;nodes=material.node_tree.nodes;shader=nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(1,1,1,1);shader.inputs['Metallic'].default_value=0;shader.inputs['Roughness'].default_value=.85
    image=nodes.new('ShaderNodeTexImage');image.image=bpy.data.images.load(t['png'],check_existing=True)
    material.node_tree.links.new(image.outputs['Color'],shader.inputs['Base Color'])
    if t['flags']&64:
        material.node_tree.links.new(image.outputs['Alpha'],shader.inputs['Alpha']);material.blend_method='CLIP';material.alpha_threshold=.5
    material.use_backface_culling=True
clips=[('Idle','idle1','idle1'),('Walk','walk','walk'),('Run','run','run'),('Crouch','crouch_idle','crouch_idle'),('CrouchWalk','crouchrun','crouchrun'),('Jump','jump','jump'),('Death','death1','death1'),('RifleAim','ref_aim_rifle','ref_aim_rifle_blend05'),('RifleFire','ref_shoot_rifle','ref_shoot_rifle_blend05'),('RifleReload','ref_reload_rifle','ref_reload_rifle')]
actions=[];fps=60
rebased=os.path.join(source,'converted/animation-source',name);os.makedirs(rebased,exist_ok=True)
for label,sequence,filename in clips:
    lines=open(os.path.join(folder,name+'_anims',filename+'.smd')).readlines();skeleton=False
    for i,line in enumerate(lines):
        if line.strip()=='skeleton':skeleton=True;continue
        if skeleton and line.strip()=='end':skeleton=False
        fields=line.split()
        if skeleton and len(fields)==7 and fields[0]=='0':
            fields[3]=format(float(fields[3])+(18 if label in ['Crouch','CrouchWalk'] else 36),'.6f');lines[i]='    '+' '.join(fields)+'\n'
    path=os.path.join(rebased,filename+'.smd');open(path,'w').writelines(lines)
    bpy.ops.object.select_all(action='DESELECT');arm.select_set(True);bpy.context.view_layer.objects.active=arm
    bpy.ops.import_scene.smd(filepath=path,doAnim=True,createCollections=False,append='VALIDATE',rotMode='QUATERNION')
    action=arm.animation_data.action;assert action;action.name=label;action.use_fake_user=True;first=action.frame_range[0]
    for curve in action.fcurves:
        for key in curve.keyframe_points:key.co.x=(key.co.x-first)*fps/sequences[sequence]['fps'];key.interpolation='LINEAR'
        curve.update()
    actions.append(action)
for track in list(arm.animation_data.nla_tracks):arm.animation_data.nla_tracks.remove(track)
arm.animation_data.action=None
for action in actions:
    track=arm.animation_data.nla_tracks.new();track.name=action.name;track.strips.new(action.name,0,action)
points=[o.matrix_world@v.co for o in bpy.context.scene.objects if o.type=='MESH' for v in o.data.vertices]
low=min(v.z for v in points);height=max(v.z for v in points)-low;scale=1.75/height
wrapper=bpy.data.objects.new('GoldSrc metres and forward axis',None);bpy.context.scene.collection.objects.link(wrapper)
for obj in list(bpy.context.scene.objects):
    if obj!=wrapper and obj.parent is None:obj.parent=wrapper
wrapper.scale=(scale,scale,scale);wrapper.location.z=-low*scale;wrapper.rotation_euler.z=math.pi
bpy.context.scene.render.fps=fps;bpy.context.scene.frame_set(0)
dest=os.path.join(repo,'games/frontline-fps/assets/models/goldsrc');os.makedirs(dest,exist_ok=True)
output=os.path.join(dest,name+'.glb')
bpy.ops.export_scene.gltf(filepath=output,export_format='GLB',export_animations=True,export_nla_strips=True,export_frame_range=False,export_force_sampling=True,export_yup=True,export_copyright='CS HD Players Pack: original authors credited in Credits.doc. Redistribution license not specified by source pack.')
normalize_gltf(output)
record={'path':'models/goldsrc/'+name+'.glb','character':name,'source':'https://gamer-lab.com/eng/mdl_goldsrc/CS_HD_Players_Pack','sourceSha256':hashlib.sha256(raw).hexdigest(),'license':'not specified by source pack','bytes':os.path.getsize(output),'sha256':hashlib.sha256(open(output,'rb').read()).hexdigest(),'bones':len(arm.data.bones),'animations':[a.name for a in actions],'heightMetres':1.75,'modifications':'SMD to glTF 2.0; embedded original textures; original animation timing retained; standing/crouching hull origins rebased; metres and -Z forward.'}
json.dump(record,open(os.path.join(source,'converted',name+'-game.json'),'w'),indent=2)
records=[os.path.join(source,'converted',item+'-game.json') for item in names]
if all(os.path.isfile(path) for path in records):
    provenance={'schemaVersion':1,'sourcePack':'CS HD Players Pack','source':'https://gamer-lab.com/eng/mdl_goldsrc/CS_HD_Players_Pack','sourcePackSha256':'4019a55b61984bc8a66651492017b8bf44a57463ee1701729f83f832c95b8ff7','authors':['Hybrid','Force2Concern','Laca','Djiesse','Jimmy Jim Jim','Mall_Security'],'license':'not specified by source pack','credits':'models/goldsrc/Credits.doc','generator':'scripts/prepare-frontline-goldsrc.py','files':[json.load(open(path)) for path in records]}
    json.dump(provenance,open(os.path.join(repo,'games/frontline-fps/assets/goldsrc-provenance.json'),'w'),indent=2)
    shutil.copyfile(os.path.join(source,'pack/Credits.doc'),os.path.join(dest,'Credits.doc'))
print('GOLDSRC_EXPORTED',name,record['bytes'],record['bones'],flush=True)
