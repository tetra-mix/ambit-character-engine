import struct,json
with open('Cat.glb','rb') as f:
 f.seek(12);n,t=struct.unpack('<II',f.read(8));j=json.loads(f.read(n));data=f.read()
clip=dict(name='Blink',channels=[],samplers=[])
for a in j['animations']:
 for c in a['channels']:
  c['sampler']+=len(clip['samplers'])
  clip['channels'].append(c)
 clip['samplers']+=a['samplers']
assert len(clip['channels'])==4
j['animations']=[clip]
b=json.dumps(j).encode();b+=b' '*(-len(b)%4)
open('SoftCat.glb','wb').write(struct.pack('<4sIIII',b'glTF',2,20+len(b)+len(data),len(b),t)+b+data)
