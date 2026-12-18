import bpy as B, mathutils as M, numpy as np
from math import *
B.ops.wm.read_factory_settings(use_empty=True)
S=B.context.scene
S.render.engine='CYCLES'
S.cycles.samples=3
S.render.use_persistent_data=True
S.cycles.use_denoising=False
S.view_settings.view_transform='Standard'
S.world=B.data.worlds.new('Paper')
S.world.color=(1,1,1)
def rgb(h):
 return tuple(((int(h[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4))+(1,)
def mat(h):
 m=B.data.materials.get(h)
 if m:return m
 m=B.data.materials.new(h);m.use_nodes=True
 n=m.node_tree.nodes;l=m.node_tree.links
 e=n.new('ShaderNodeEmission')
 if h=='Coat':
  a=n.new('ShaderNodeVertexColor');a.layer_name='Color'
  l.new(a.outputs[0],e.inputs[0])
 else:e.inputs[0].default_value=m.diffuse_color=rgb(h)
 l.new(e.outputs[0],n.get('Material Output').inputs[0])
 return m
def coat(name):
 B.ops.wm.obj_import(filepath=B.path.abspath('//'+name+'.obj') if B.data.filepath else __import__('os').path.abspath(name+'.obj'),forward_axis='Y',up_axis='Z')
 o=B.context.object;o.name=name;d=o.data
 d.materials.clear();d.materials.append(mat('Coat'))
 arr=np.empty(len(d.vertices)*3,'f');d.vertices.foreach_get('co',arr)
 x,z,y=arr.reshape(-1,3).T;x=abs(x);z=-z;y=758-y
 if name=='Head':
  # Shape the temples and round out the lower cheeks.
  mask=np.exp(-((y-776)/225)**6)*np.clip(z/80,0,1)
  factor=np.interp(x,[0,80,125,171,215,270,330,405,510],[1,1,.996,.934,.852,.773,.71,.71,.83])
  z*=1-mask*(1-factor)
  arr.reshape(-1,3)[:,1]=-z
  arr.reshape(-1,3)[:,0]*=1-.038*np.exp(-((y-765)/39)**2)+.034*np.exp(-((y-860)/60)**2)
  # Match both orthographic silhouettes along a gently convex eye surface.
  ax=np.abs(arr.reshape(-1,3)[:,0])
  def falloff(distance,width):
   u=np.clip(distance/width,0,1)
   return 1-u*u*(3-2*u)
  dx=ax-171
  pad=falloff(np.abs(dx)-46,85)*falloff(np.abs(y-746)-115,110)*np.clip(z/160,0,1)
  surface=341-.85*dx-.0011*dx**2
  arr.reshape(-1,3)[:,1]=-(z*(1-pad)+surface*pad)
  d.vertices.foreach_set('co',arr);d.update()
  b=np.where(x<307,662+136*np.maximum(0,1-((x-210)/np.where(x<210,210,169))**2)**.83,750+128*((np.maximum(x-307,0)/184)**.8))
  b=np.where(z>0,b,873+61*np.sin(np.arctan2(-z,x)*4.1))
  stripes=((x/57)**2+((y-351)/228)**4<1)|(((x-137+.23*(y-460))/53)**2+((y-382)/174)**4<1)
  stripes=np.where(z>0,stripes,(((z+210-.23*(y-480))/56)**2+((y-440)/246)**4<1)|(((z+361-.17*(y-480))/43)**2+((y-458)/238)**4<1))
  colors=np.where((y>b)[:,None],rgb('FBF1E9'),np.where(stripes[:,None],rgb('766867'),rgb('A39392')))
  t=(y-476)/281
  a=(x-333)/1.10+64*t;c=-arr.reshape(-1,3)[:,1]+44*t
  u=a*.79-c*.613;v=a*.613+c*.79
  ear=105*((u/(179+30*t-26*t*t))**2+(v/(139+12*t-18*t*t))**2+t*t-1)
  # Suppress tabby markings over the transition to the ear.
  weight=np.clip(1-np.sqrt(np.maximum(0,ear)/19.5)*.5,0,1)
  weight*=y<730
  pink=(((u+37)/(110+25*t))**2+((y-495)/204)**2<1)&(v>0)&(weight>.52)
  fade=np.clip(weight*2.6,0,1)[:,None]
  colors=colors*(1-fade)+fade*rgb('A39392')
  colors=colors*(1-weight[:,None])+weight[:,None]*rgb('938382')
  colors[pink]=rgb('FFD4C7')
 d.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT').data.foreach_set('color',colors.astype('f').ravel())
 return o
head=coat('Head')
def depth(x,y):
 p=head.ray_cast((x,-700,758-y),(0,1,0))
 assert p[0],(x,y)
 return -p[1].y
def mesh(name,v,f,h):
 d=B.data.meshes.new(name);d.from_pydata(v,[],f);d.update()
 o=B.data.objects.new(name,d);S.collection.objects.link(o);d.materials.append(mat(h))
 return o
def patch(name,cx,cy,w,r,h,offset,stem=0,blink=False):
 v=[];f=[];closed=[]
 for j in range(1+24):
  for i in range(96):
   a=i*pi/48;u=cos(a);b=sin(a);k=j/24
   x=cx+k*w*u;y=cy+k*(r*b+stem*tanh(24*b))
   if blink:
    # Keep eyelid endpoints vertical in profile throughout the blink.
    dx=abs(x)-171
    eye_z=341-.85*dx-.0011*dx**2
    v.append((x,-eye_z-offset,758-y))
   else:v.append((x,-depth(x,y)-offset,758-y))
   if blink:
    yy=746+(y-746)*.084+9*u*u*k*k
    closed.append((x,-eye_z-(offset if stem else 1),758-yy))
   if j:
    m=j*96+i;n=j*96+(i+1)%96
    f.append((m-96,n-96,n,m) if j>1 else (0,n,m))
 o=mesh(name,v,f,h)
 if blink:
  o.shape_key_add(name='Basis');key=o.shape_key_add(name='Blink')
  for p,q in zip(key.data,closed):p.co=q
  for frame,value in [(1,0),(28,0),(31,1),(33,1),(37,0),(60,0)]:
   key.value=value;key.keyframe_insert('value',frame=frame)
for side,s in [('L',1),('R',-1)]:
 patch('Eye.'+side,s*171,746,44,44,'29231F',4,69,True)
 patch('Glint.'+side,s*171+3,671,20,20,'FFFFFF',7,0,True)
 patch('Blush.'+side,s*263,896,65,38,'FBC5AC',2)
 for i,(x,y,ex,ey,bend) in enumerate([(376,899,558,901,-72),(365,945,535,990,-38),(355,995,463,1052,-15)]):
  c=B.data.curves.new('Whisker','CURVE');c.dimensions='3D';c.bevel_depth=10;c.bevel_resolution=4;c.use_fill_caps=True
  p=c.splines.new('POLY');p.points.add(40)
  for j,pt in enumerate(p.points):
   t=j/40;pt.co=(s*(x+t*(ex-x)),-(depth(x,y)+16-175*t),758-y-t*(ey-y)-bend*t*(1-t),1)
   if j in (0,40):
    B.ops.mesh.primitive_uv_sphere_add(radius=10,location=pt.co.xyz);B.context.object.data.materials.append(mat('776B6A'))
  o=B.data.objects.new('Whisker.'+side+str(i),c);S.collection.objects.link(o);c.materials.append(mat('776B6A'))
B.ops.mesh.primitive_uv_sphere_add(segments=80,ring_count=48)
o=B.context.object;o.name='Nose';o.data.materials.append(mat('835F5C'))
for p in o.data.vertices:
 x,y,z=p.co;p.co=(x*(43+21*z),-457+29*y,758-873+35*z)
import os
B.ops.object.select_all(action='DESELECT')
for o in list(S.objects):
 if o.type=='CURVE':o.select_set(True);B.context.view_layer.objects.active=o
B.ops.object.convert(target='MESH')
for o in S.objects:
 o.scale*=.002;o.location*=.002
S.frame_end=60;S.frame_set(1)
B.ops.object.camera_add();cam=S.camera=B.context.object;cam.data.type='ORTHO';cam.data.ortho_scale=2.51
S.render.resolution_x=S.render.resolution_y=800
def view(angle):
 cam.location=(6*sin(angle),-6*cos(angle),.26)
 cam.rotation_euler=(pi/2,0,angle)
view(0)
for area in B.context.screen.areas:
 if area.type=='VIEW_3D':
  area.spaces.active.region_3d.view_perspective='CAMERA'
  area.spaces.active.shading.type='RENDERED'
  area.spaces.active.overlay.show_overlays=False
import bpy as b,os,math
from mathutils import Vector
s=b.context.scene
s.render.use_persistent_data=True
s.cycles.samples=16;s.cycles.max_bounces=2
s.cycles.use_denoising=False
s.render.resolution_x=s.render.resolution_y=600
for o in list(s.objects):
 if o.type!='MESH':continue
 d=o.data
 import numpy as np
 d.polygons.foreach_set('use_smooth',np.ones(len(d.polygons),dtype=bool))
 if o.name.startswith(('Eye','Glint','Blush')):o.visible_shadow=False
 if o.name in ['Head','Ear','Nose','Eye.L']:
  p=min(d.vertices,key=lambda v:v.co.y);print(o.name,p.normal[:],flush=True)
for m in b.data.materials:
 if not m.use_nodes:continue
 n=m.node_tree.nodes;l=m.node_tree.links
 e=next((a for a in n if a.type=='EMISSION'),None)
 if not e:continue
 p=next(a for a in n if a.type=='BSDF_PRINCIPLED')
 c=e.inputs[0]
 if c.is_linked:l.new(c.links[0].from_socket,p.inputs[0])
 else:p.inputs[0].default_value=c.default_value
 p.inputs['Roughness'].default_value={'29231F':.36,'835F5C':.54}.get(m.name,.83)
 p.inputs['Specular IOR Level'].default_value=.23
 l.new(p.outputs[0],next(a for a in n if a.type=='OUTPUT_MATERIAL').inputs[0]);n.remove(e)
s.world.use_nodes=True
n=s.world.node_tree.nodes;l=s.world.node_tree.links
bg=n.get('Background');path=n.new('ShaderNodeLightPath');mix=n.new('ShaderNodeMixRGB')
mix.inputs[1].default_value=(.47,.46,.51,1);mix.inputs[2].default_value=(1,1,1,1)
l.new(path.outputs[0],mix.inputs[0]);l.new(mix.outputs[0],bg.inputs[0])
def light(name,pos,size,power,color):
 d=b.data.lights.new(name,'AREA');d.shape='DISK';d.size=size;d.energy=power;d.color=color
 o=b.data.objects.new(name,d);s.collection.objects.link(o);o.location=pos;o.rotation_euler=(Vector((0,0,.15))-o.location).to_track_quat('-Z','Y').to_euler()
light('Softbox',(-3,-4,5),5,320,(1,.93,.85))
light('Edge',(2,2,3),3,175,(1,.84,.74))
light('Fill',(3,-3,1),4,72,(.87,.92,1))
def render(name,a):
 s.camera.location=(6*math.sin(a),-6*math.cos(a),.26);s.camera.rotation_euler=(math.pi/2,0,a)
 s.render.filepath=os.path.abspath(name+'.png');b.ops.render.render(write_still=True)
s.use_nodes=True
n=s.node_tree.nodes;l=s.node_tree.links
src=n.get('Render Layers')
flt=n.new('CompositorNodeBilateralblur');flt.sigma_color=.19;flt.sigma_space=3;flt.iterations=2
for socket in flt.inputs:l.new(src.outputs[0],socket)
l.new(flt.outputs[0],n.get('Composite').inputs[0])
b.ops.wm.save_as_mainfile(filepath=os.path.abspath('SoftCat.blend'),compress=True)
b.ops.export_scene.gltf(filepath=os.path.abspath('Cat.glb'),export_animation_mode='SCENE',export_vertex_color='ACTIVE',export_normals=True)
exec(open('merge.py').read(),{})
render('Right',-math.pi/2)
render('Front',0)
render('Turn',-.66)
