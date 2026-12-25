import numpy as np,json,os,subprocess,math,sys
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import glb,hair,soft
from shape import patch,ellipse,stroke
from clay import *
from scipy.interpolate import LinearNDInterpolator
face=soft.head();HV=face.vertices/160;HF=face.faces
vis=HV[HV[:,2]>.25];front=LinearNDInterpolator(vis[:,:2],vis[:,2])
def occ(parts,samples=160):
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene
    sc=EmbreeScene();[TriangleMesh(sc,np.array(v,'f4'),np.array(f,'i4')) for v,f in parts];out=[]
    for v,f in parts:
        n=glb.normals(v,f);st=(v+.006*n).astype('f4');b=np.zeros(len(v))
        for i in range(samples):
            h=(i+.5)*2/samples-1;r=math.sqrt(1-h*h);d=np.array([r*np.cos(2.399963*i),h,r*np.sin(2.399963*i)],'f4');w=n@d
            on=np.flatnonzero(w>0);b[on]+=w[on]*(sc.run(st[on],np.tile(d,(len(on),1)))>=0)
        out.append(hair.blur(np.clip(b*4/samples,0,1),f,2))
    return out
def lay(x,y,l):
    z=front(x,y);e=.01;gx=(front(x+e,y)-front(x-e,y))/(2*e);gy=(front(x,y+e)-front(x,y-e))/(2*e)
    n=np.stack([-gx,-gy,np.ones_like(gx)],-1);n/=np.linalg.norm(n,axis=-1,keepdims=True)
    return np.stack([x,y,z],-1)+n*l[:,None]
def capsule(w,h):
    a=np.linspace(0,np.pi,24);u=np.c_[w*np.cos(a),h-w+w*np.sin(a)];return np.vstack([u,-u])
def eyes(kind):
    P=[('EyeLine',*patch(capsule(.0744,.1925),.006,puff=.006)),('Glint',*patch(ellipse(0,.106,.0385,.0385),.016,count=24))]
    if kind=='lash':
        for p in ([(.055,.135),(.1,.155),(.135,.195)],[(.066,.07),(.112,.08),(.15,.105)]):P.append(('EyeLine',*stroke(p,.03,.008,12,taper=(1,.45))))
    if kind=='oval':P=[('EyeLine',*patch(ellipse(0,0,.098,.165),.006,puff=.006)),('Glint',*patch(ellipse(-.015,.075,.043,.043),.016,count=24))]
    if kind=='round':P=[('EyeLine',*patch(ellipse(0,-.01,.108,.125),.006,puff=.006)),('Glint',*patch(ellipse(-.016,.045,.041,.041),.016,count=24))]
    if kind=='smile':P=[('EyeLine',*stroke([(-.12,-.045),(-.07,.04),(0,.072),(.07,.04),(.12,-.045)],.058,.008,30,taper=(.8,.8)))]
    if kind=='dot':P=[('EyeLine',*patch(ellipse(0,-.02,.085,.095),.006,puff=.006)),('Glint',*patch(ellipse(-.012,.02,.033,.033),.016,count=24))]
    return P
def person(name,make,color,eye,skin='#ffdecd'):
    h=Clay();make(h);v,f=h.mesh(16000)
    ears=[]
    for s in(-1,1):
        for b in(False,True):
            m=soft.ear(s,b);ears.append((m.vertices/160,m.faces))
    parts=[(v,f),(HV,HF),*ears];o=occ(parts);N=[]
    warm=lambda v:np.clip(.5-.46*v[:,1],0,1)[:,None]
    sheen=np.clip((v[:,1]-.05)*1.3,0,1)
    hs=((1-.62*o[0])*(1-.28*warm(v)[:,0])+.18*sheen)/1.18
    N.append(dict(name='Hair',material='Hair',position=v,faces=f,shade=hs))
    N.append(dict(name='Head',material='Skin',position=HV,faces=HF,shade=(1-o[1][:,None]*[.38,.46,.53])*(1-warm(HV)*[.008,.055,.10])))
    for i,(p,g) in enumerate(ears):
        if i%2:
            q=p*160;u=.8*(np.abs(q[:,0])-136)-.6*(q[:,2]-41);t=np.exp(-1.9*(((u-1)/12)**2+((q[:,1]+73)/14)**2))
            sh=(1-o[i+2][:,None]*[.12,.16,.17])*(1-t[:,None]*[.01,.21,.135])
        else: sh=1-o[i+2][:,None]*[.19,.26,.30]
        N.append(dict(name=f'ear{i}',material='EarInner' if i%2 else 'Skin',position=p,faces=g,shade=sh))
    for s in(1,-1):
        for j,(m,xy,l,g) in enumerate([*eyes(eye)]):
            if s<0 and m=='Glint':xy=xy*[1,1]
            w=xy*[s,1]+[s*.3656,-.35625];
            N.append(dict(name=f'e{s}{j}',material=m,position=lay(*w.T,l),faces=g if s>0 else g[:,::-1]))
        xy,l,g=patch(ellipse(0,0,.1044,.0644),.006,puff=.004);w=xy*[s,1]+[s*.5,-.606]
        N.append(dict(name=f'c{s}',material='Cheek',position=lay(*w.T,l),faces=g if s>0 else g[:,::-1]))
    glb.COLORS.update(Hair=color,Skin=skin,EyeLine='#110f10')
    return N
def save(N,folder,turn):
    a=math.radians(turn);R=np.array([[math.cos(a),0,math.sin(a)],[0,1,0],[-math.sin(a),0,math.cos(a)]])
    folder.mkdir(parents=True,exist_ok=True)
    glb.write(folder/'model.glb',[{**n,'position':n['position']@R.T} for n in N])
    json.dump(dict(packageVersion=1,kind='character',id=folder.name,model='./model.glb',config=dict(version=4)),open(folder/'character.json','w'))
# ---- six hair styles
def bob(h):
    h.cap();curtain(h,(86,117,148,180,-148,-117,-86),-134,128,w=60,d=32,taper=-.05,k=10,mid=-20,rm=144)
    lobes(h,(62,100,140,180,-140,-100,-62),end=20)
    h.both(lambda s:h.lock((96*s,70,44),(150*s,-30,62),(124*s,-138,64),44,27,(s,0,.4),.05,10))
    for a in [(-40,-108,-20,36,-8),(-16,-44,-12,37,-4),(6,18,-14,37,2),(26,78,-14,37,6),(40,124,-26,32,8)]:bang(h,a[0],a[1],a[2],a[3],bow=a[4])
def buns(h):
    h.cap();nape_soft(h)
    h.both(lambda s:(h.ball((112*s,132,-14),(56,54,56),5),h.sweep([(70*s,150,10,10),(112*s,150,50,15),(158*s,130,20,13),(160*s,118,-30,6)],(s*.4,.5,1),.8,5)))
    h.both(lambda s:h.sweep([(84*s,70,84,22),(122*s,30,86,22),(134*s,-20,86,17),(128*s,-68,84,7)],(s,0,.5),.8,8))
    for a in [(-30,-88,-10,40,-8),(-4,-14,-20,42,-4),(26,70,-10,40,6)]:bang(h,*a[:4],bow=a[4])
def nape_soft(h):
    curtain(h,(78,115,150,180,-150,-115,-78),-98,134,w=54,d=27,taper=.3,k=10,rm=146)
def center(h):
    h.cap(line=48);nape(h);temples(h,False)
    def f(s):
        h.sweep([(6*s,122,50,26),(26*s,104,112,36),(66*s,62,140,40),(100*s,18,134,34),(130*s,-22,112,10)],(.5*s,.2,1),.8,6)
        h.sweep([(10*s,128,20,24),(60*s,118,72,34),(112*s,76,84,36),(146*s,24,60,28),(168*s,-14,22,7)],(s,.3,.5),.78,6)
    h.both(f);crown(h)
def curly(h):
    h.cap();n=74
    for i in range(n):
        y=1-2*(i+.5)/n;r=np.sqrt(1-y*y);a=i*2.399963;d=A(r*np.sin(a),y,r*np.cos(a));p=d*A(140,134,134)+A(0,4,-8)
        if p[1]>(.86*p[2]-62) and p[1]>-104:h.ball(p,40+5*np.sin(i*7.),5)
    for x,y in((-92,36),(-48,20),(0,32),(46,16),(92,34)):h.ball((x,y,zf(x,y,0)-14),34,5)
def long(h):
    h.cap();curtain(h,(84,108,132,156,180,-156,-132,-108,-84),-196,136,w=58,d=34,mid=-30,rm=150,taper=-.12,k=10)
    lobes(h,(66,100,140,180,-140,-100,-66),end=10)
    h.both(lambda s:h.sweep([(80*s,90,70,24),(124*s,40,84,28),(142*s,-40,80,27),(140*s,-130,66,24),(128*s,-190,56,9)],(s,0,.5),.8,8))
    for a in [(-18,-116,-24,40,-14),(-4,-62,-6,40,-10),(8,-8,4,34,-4),(16,60,-4,40,8),(26,114,-24,40,12)]:bang(h,*a[:4],bow=a[4])
def pigtails(h):
    h.cap();nape_soft(h)
    def f(s):
        h.ball((146*s,-34,-26),(22,22,22),4)
        (h.lock((146*s,-18,-26),(216*s,-62,-16),(186*s,-158,-4),44,42,(0,0,1),.12,7),h.lock((160*s,-40,0),(212*s,-92,16),(172*s,-160,20),28,26,(0,0,1),.3,8))
        h.sweep([(84*s,72,82,22),(120*s,34,88,24),(136*s,-10,84,18),(136*s,-44,78,7)],(s,0,.5),.8,8)
    h.both(f);lobes(h,(80,130,180,-130,-80),end=20)
    for a in [(30,-112,-14,38,-14),(34,-60,-4,40,-14),(40,-4,2,36,-10),(40,64,2,38,6),(44,112,-16,36,8)]:bang(h,*a[:4],bow=a[4])
CAST=[('ミオ',long,'#4a3a3c','lash'),('ソウ',center,'#8a6650','pill'),('ヒナ',buns,'#e79aa2','oval'),('ユキ',bob,'#5b6f9c','pill'),('コタ',curly,'#a8653f','smile'),('アン',pigtails,'#e0ad62','round')]
def job(i):
    n=person(*CAST[i])
    for t in(0,-40,180):save(n,Path(f'/tmp/soft/p{i}_{t}'),t)
if __name__=='__main__':
    only=[int(x) for x in sys.argv[1:]] or range(6)
    with ProcessPoolExecutor(4) as p:list(p.map(job,only))
