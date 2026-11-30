"""Blender --background --factory-startup --disable-autoexec --python this.py -- <source-root> <weapon>.

Tabasco's pre-2.5 BLEND files: https://opengameart.org/node/3609 (CC0).
Read rigid mesh data without evaluating obsolete IPO rigs. Export explicit glTF
triangles with split normals, PBR steel/walnut and a measured barrel socket.
"""
import bpy, hashlib, json, math, os, struct, sys
from mathutils import Vector
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
source_root,weapon=sys.argv[sys.argv.index('--')+1:]
config={
 'rifle':('ak47.blend','06800fadab59b5539df5b0d3393e104933a5ce13ce5ba21af9d6e689f1f90225',.96,.61),
 'pistol':('m1911.blend','062b7ed5b6fa76c2222b4477d6c02ccac79f1639385c9c981bf742d96b97bb16',.30,.21),
 'sniper':('dragunov.blend','ccdc960c722b58752cf33cd04f391b7fb9ea9a2352d4299c3605c409d5868eda',1.22,.86)}
original,expected,length,front=config[weapon];source=os.path.join(source_root,original)
with open(source,'rb') as f:source_hash=hashlib.sha256(f.read()).hexdigest()
if source_hash!=expected:raise RuntimeError('Source hash differs: '+original)
bpy.ops.wm.open_mainfile(filepath=source,load_ui=False,use_scripts=False)
obj=bpy.data.objects['Cube'];mesh=obj.data
for polygon in mesh.polygons:polygon.use_smooth=True
mesh.use_auto_smooth=True;mesh.auto_smooth_angle=math.radians(38);mesh.calc_normals_split();mesh.calc_loop_triangles()
def axes(v):
    if weapon=='rifle':return Vector((v.y,v.z,v.x))
    if weapon=='sniper':return Vector((v.x,v.z,-v.y))
    return Vector((-v.x,v.z,v.y))
points=[axes(obj.matrix_world@v.co) for v in mesh.vertices]
lo=min(v.z for v in points);hi=max(v.z for v in points);scale=length/(hi-lo)
tip=[v for v in points if v.z<lo+(hi-lo)*.0002]
mx=(min(v.x for v in tip)+max(v.x for v in tip))*.5;my=(min(v.y for v in tip)+max(v.y for v in tip))*.5
barrel_height={'rifle':.07,'pistol':.08,'sniper':.065}[weapon]
points=[[(v.x-mx)*scale,(v.y-my)*scale+barrel_height,(v.z-lo)*scale-front] for v in points]
normal_matrix=obj.matrix_world.to_3x3().inverted().transposed()
gltf={'asset':{'version':'2.0','generator':'Haiyue Frontline CC0 asset preparation'},'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'name':weapon,'mesh':0}],'meshes':[{'name':weapon,'primitives':[]}],'materials':[],'accessors':[],'bufferViews':[],'buffers':[{}]}
binary=bytearray()
def accessor(values,kind,components):
    while len(binary)%4:binary.append(0)
    offset=len(binary);flat=[n for row in values for n in row];binary.extend(struct.pack('<'+'f'*len(flat),*flat))
    view=len(gltf['bufferViews']);gltf['bufferViews'].append({'buffer':0,'byteOffset':offset,'byteLength':len(flat)*4,'target':34962})
    index=len(gltf['accessors']);gltf['accessors'].append({'bufferView':view,'componentType':5126,'count':len(values),'type':kind,'min':[min(v[i] for v in values) for i in range(components)],'max':[max(v[i] for v in values) for i in range(components)]});return index
for material_index in range(len(mesh.materials)):
    wood=(weapon in ['rifle','pistol'] and material_index==1) or (weapon=='sniper' and material_index in [0,4])
    base=[.17,.055,.021,1] if wood else [.065,.075,.085,1]
    if not wood and material_index==2:base=[.20,.22,.23,1]
    gltf['materials'].append({'name':('Walnut' if wood else 'Steel')+str(material_index),'pbrMetallicRoughness':{'baseColorFactor':base,'metallicFactor':0 if wood else .82,'roughnessFactor':.65 if wood else .34}})
    positions=[];normals=[]
    for triangle in mesh.loop_triangles:
        if triangle.material_index!=material_index:continue
        for index,loop in zip(triangle.vertices,triangle.loops):
            positions.append(points[index]);normals.append(list(axes(normal_matrix@mesh.loops[loop].normal).normalized()))
    if positions:gltf['meshes'][0]['primitives'].append({'attributes':{'POSITION':accessor(positions,'VEC3',3),'NORMAL':accessor(normals,'VEC3',3)},'material':material_index,'mode':4})
gltf['buffers'][0]['byteLength']=len(binary)
header=json.dumps(gltf,separators=(',',':')).encode('utf8');header+=b' '*((-len(header))%4)
data=struct.pack('<III',0x46546c67,2,12+8+len(header)+8+len(binary))+struct.pack('<II',len(header),0x4e4f534a)+header+struct.pack('<II',len(binary),0x004e4942)+binary
output=os.path.join(root,'games/frontline-fps/assets/models');os.makedirs(output,exist_ok=True)
with open(os.path.join(output,weapon+'.glb'),'wb') as f:f.write(data)
metadata={'weapon':weapon,'sourceFile':original,'sourceSha256':source_hash,'displayLength':length,'muzzle':[0,barrel_height,-front],'modifications':'Rigid mesh; transforms baked into metres and -Z forward; legacy materials converted to PBR steel and walnut.'}
metadata_output=os.path.join(root,'artifacts/frontline-assets');os.makedirs(metadata_output,exist_ok=True)
with open(os.path.join(metadata_output,weapon+'-prepared.json'),'w') as f:json.dump(metadata,f,indent=2)
print('Exported',weapon,len(data),metadata,flush=True)
# Old IPO datablocks crash Blender 2.83 during shutdown; all outputs are closed.
sys.stdout.flush();os._exit(0)
