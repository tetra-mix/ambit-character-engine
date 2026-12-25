import json,subprocess,os,struct,math
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import numpy as np
S=Path('/tmp/soft')
# the boy, turned
b=open('/home/user/ambit-character-engine/3Dmodels/boy/model.glb','rb').read();n=struct.unpack_from('<I',b,12)[0];base=json.loads(b[20:20+n]);blob=b[28+n:]
for t in(0,-40,180):
    d=json.loads(json.dumps(base));a=math.radians(t)/2;c=d['scenes'][0]['nodes'];d['scenes'][0]['nodes']=[len(d['nodes'])];d['nodes'].append(dict(name='Root',rotation=[0,math.sin(a),0,math.cos(a)],children=c))
    j=json.dumps(d).encode();j+=b' '*(-len(j)%4);o=S/f'boy_{t}';o.mkdir(exist_ok=True,parents=True)
    (o/'model.glb').write_bytes(struct.pack('<4sIIII',b'glTF',2,28+len(j)+len(blob),len(j),0x4E4F534A)+j+struct.pack('<II',len(blob),0x4E4942)+blob)
    json.dump(dict(packageVersion=1,kind='character',id='boy',model='./model.glb',config=dict(version=4)),open(o/'character.json','w'))
ids=['boy']+[f'p{i}' for i in range(6)]
json.dump([dict(id=f'{i}_{t}') for i in ids for t in(0,-40,180)],open(S/'l.json','w'))
Z=int(os.environ.get('SIZE',300))
subprocess.run(['node','shoot.mjs',S/'l.json',S,'/tmp/eng/package/dist'],check=True,env={**os.environ,'SIZE':str(Z),'PLAYWRIGHT':'/opt/node-tools'})
im=Image.new('RGB',(7*Z,3*Z),'#f6f3ef')
for x,i in enumerate(ids):
    for y,t in enumerate((0,-40,180)):
        q=Image.open(S/f'{i}_{t}.png').convert('RGBA');im.paste(q,(x*Z,y*Z),q)
im.save('/tmp/soft/draft.png')
