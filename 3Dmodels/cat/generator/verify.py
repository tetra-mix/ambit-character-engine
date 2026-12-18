import bpy as b,os,struct,json
with open('SoftCat.glb','rb') as f:
 f.seek(12);n,t=struct.unpack('<II',f.read(8));j=json.loads(f.read(n))
print(j['materials'][0],j['meshes'][0]['primitives'][0]['attributes'])
assert not 'KHR_materials_unlit' in j.get('extensionsUsed',[])
b.ops.wm.read_factory_settings(use_empty=True)
b.ops.import_scene.gltf(filepath=os.path.abspath('SoftCat.glb'))
s=b.context.scene
for frame in [1,32,40]:
 s.frame_set(frame)
 v=[o.data.shape_keys.key_blocks[1].value for o in s.objects if o.type=='MESH' and o.data.shape_keys]
 print(frame,v)
 assert len(v)==4 and all(abs(i-int(frame==32))<.01 for i in v)
