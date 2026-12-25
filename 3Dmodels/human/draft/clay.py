"""Hair in the Soft Boy's vocabulary: a numpy port of boy/generator/sculpt.cpp. Units: 160 = 1."""
import numpy as np
from skimage.measure import marching_cubes
CELL=2.5
A=lambda *v:np.array(v,float)
unit=lambda v:v/np.linalg.norm(v)
def ring(ang,y,r,dz=-8):
    a=np.radians(ang);return A(r*np.sin(a),y,r*np.cos(a)+dz)
class Clay:
    def __init__(s,half=(262,250,222),mid=(0,-10,0)):
        s.lo=A(*mid)-half; s.n=(2*A(*half)/CELL).astype(int)+1
        s.ax=[s.lo[k]+np.arange(s.n[k])*CELL for k in range(3)]
        s.f=np.full(s.n,99.,'f4')
    def box(s,lo,hi):
        i=[slice(max(0,int((lo[k]-s.lo[k])/CELL)),min(s.n[k],int((hi[k]-s.lo[k])/CELL)+2)) for k in range(3)]
        g=np.stack(np.meshgrid(*[s.ax[k][i[k]] for k in range(3)],indexing='ij'),-1)
        return tuple(i),g
    def mix(s,i,b,k):
        a=s.f[i];h=np.maximum(0,k-np.abs(a-b));s.f[i]=np.minimum(a,b)-h*h/(4*k)
    def cap(s,grow=0,line=53):
        c=A(0,0,-8);i,g=s.box(c-190,c+190);p=g-c;x,y,z=np.moveaxis(p,-1,0)
        d=(np.sqrt((x/(151+grow))**2+(y/(143+grow))**2+(z/(144+grow))**2)-1)*149
        f=(.99*z-line-y-.00105*x*x-.00095*y*y)*.71
        h=np.maximum(0,29-np.abs(d-f));s.mix(i,np.maximum(d,f)+h*h/(4*29),10);return s
    def ball(s,c,r,k=8):
        c=A(*c);r=A(*r) if np.ndim(r) else A(r,r,r);i,g=s.box(c-r-k-3,c+r+k+3)
        s.mix(i,(np.linalg.norm((g-c)/r,axis=-1)-1)*r.min(),k);return s
    def lock(s,a,m,b,w,d,n,taper=.45,k=6):
        a,m,b,n=map(lambda v:A(*v),(a,m,b,n));ax=unit(b-a);u=unit(np.cross(ax,n));v=np.cross(u,ax)
        L=np.linalg.norm(b-a)/2;c=(a+b)/2;bend=m-c;bend=bend-ax*(bend@ax)
        e=np.abs(ax)*L+np.abs(u)*w*1.5+np.abs(v)*d*1.5+np.abs(bend)+k
        i,g=s.box(c-e,c+e);p=g-c;t=p@ax/L;q=p-bend*np.maximum(0,1-t*t)[...,None]
        z=1-taper*np.clip(t,-1,1)
        s.mix(i,(np.sqrt(t*t+(q@u/(w*z))**2+(q@v/(d*z))**2)-1)*min(L,w,d),k);return s
    def sweep(s,knots,n,depth,k):
        K=np.array(knots,float);n=unit(A(*n));asp=1/depth**2-1;P=[]
        for m in range(1,len(K)-1):
            a=K[0] if m==1 else (K[m-1]+K[m])/2;b=K[m];c=K[-1] if m==len(K)-2 else (K[m]+K[m+1])/2
            t=np.linspace(0,1,14)[:,None];P.append(a*(1-t)**2+2*b*t*(1-t)+c*t*t)
        P=np.vstack(P);r=P[:,3].max()+k+4
        i,g=s.box(P[:,:3].min(0)-r,P[:,:3].max(0)+r);best=np.full(g.shape[:3],99.,'f4')
        for q in P:
            e=g-q[:3];h=e@n;best=np.minimum(best,(np.sqrt((e*e).sum(-1)+asp*h*h)-q[3])*depth)
        s.mix(i,best,k);return s
    def both(s,f):
        f(1);f(-1);return s
    def mesh(s,count=16000):
        import trimesh,fast_simplification
        from scipy.ndimage import gaussian_filter
        f=gaussian_filter(np.clip(s.f,-12,12),.55)
        v,t,_,_=marching_cubes(f,0,spacing=(CELL,)*3);v=v+s.lo
        m=trimesh.Trimesh(v,t);
        if m.volume<0:m.invert()
        trimesh.smoothing.filter_taubin(m,iterations=8)
        v,t=fast_simplification.simplify(m.vertices.astype('f4'),m.faces.astype('i4'),target_count=min(count,len(m.faces)-1),agg=4)
        return v.astype(float)/160,t
# the boy's own groups
def nape(h):
    h.lock((-46,-8,-54),(-17,-82,-91),(8,-146,-35),46,32,(0,-.4,-1),.37,9)
    def f(s):
        for a in [((7*s,91,-74),(50*s,-7,-137),(36*s,-141,-57),57,29,(.3*s,0,-1),.49,11),((60*s,73,-64),(104*s,-26,-98),(77*s,-145,-26),51,27,(s,0,-.68),.5,8),((101*s,46,-40),(130*s,-40,-36),(104*s,-116,39),47,25,(s,0,0),.43,10),((58*s,101,-33),(121*s,29,-79),(134*s,-58,-83),45,25,(s,0,-.7),.46,10),((14*s,123,-34),(88*s,60,-116),(120*s,-26,-106),46,23,(.58*s,0,-1),.48,7),((-16*s,127,-28),(53*s,111,-106),(93*s,38,-142),39,21,(.4*s,.45,-1),.34,7)]:h.lock(*a)
    h.both(f)
    for a in [((-57,124,-15),(-46,78,-131),(49,-23,-155),46,24,(0,.4,-1),.39,7),((-14,106,-66),(18,15,-144),(84,-58,-139),41,23,(.25,.3,-1),.42,8),((-57,86,-60),(-76,4,-137),(-29,-83,-143),47,23,(-.5,.3,-1),.45,8),((15,65,-67),(-8,-31,-144),(22,-102,-122),41,21,(0,.2,-1),.52,9)]:h.lock(*a)
def temples(h,flick=True):
    def f(s):
        for a in [((101*s,21,-51),(138*s,-17,19),(142*s,-49,50),38,20,(s,0,0),.42,10),((95*s,58,0),(137*s,-6,51),(137*s,-62,68),30,17,(s,0,.4),.58,8),((94*s,76,9),(148*s,13,2),(148*s,-57,-22),46,19,(s,0,0),.38,8),((60*s,104,41),(128*s,34,73),(152*s,-24,33),41,26,(s,.15,.6),.40,12)]:h.lock(*a)
        h.sweep([(102*s,50,68,27),(130*s,7,78,24),(131*s,-24,86,18),(134*s,-49,76,9)],(s,0,.4),.77,10)
        if flick:
            h.sweep([(77*s,82,63,23),(115*s,69,61,29),(136*s,43,49,33),(153*s,24,23,29),(166*s,5,-10,16),(181*s,-1,-30,5)],(s,.12,.2),.77,6)
            h.sweep([(35*s,116,29,20),(83*s,105,44,28),(111*s,91,37,30),(139*s,76,20,23),(163*s,62,-14,5)],(s,.55,.4),.76,6)
    h.both(f)
def crown(h):
    h.both(lambda s:h.lock((56*s,102,55),(114*s,70,24),(147*s,19,-11),39,19,(s,.4,0),.34,12))
    for a in [([(-73,95,-9,24),(-64,114,6,18),(-34,127,14,22),(18,120,17,21)],(-.25,1,0),.8,13),([(-17,103,-39,29),(24,122,-38,23),(55,127,-20,15),(76,120,-2,5)],(0,1,0),.8,8),([(-96,86,18,27),(-75,107,57,27),(-41,119,72,21),(4,99,75,18)],(-.5,1,.4),.82,13),([(-65,105,29,24),(-41,132,14,25),(-9,137,2,27),(25,133,-12,23),(58,115,-24,20)],(0,1,0),.83,10)]:h.sweep(*a)
def zf(x,y,o=0):  # front of the cap, a little proud of the forehead
    return -8+(150+o)*np.sqrt(np.maximum(.05,1-(x/(158+o))**2-(y/(152+o))**2))
def bang(h,x0,x1,tip,r=38,o=8,top=104,k=7,end=9,bow=0):
    ys=[top,72,40,(40+tip)/2-4,tip];xs=np.interp([0,.3,.6,.85,1],[0,1],[x0,x1])+bow*np.sin(np.pi*np.array([0,.3,.6,.85,1]))
    rr=[r*.8,r*1.05,r,r*.78,end]
    h.sweep([(x,y,zf(x,y,o)-(22 if i==0 else 10),q) for i,(x,y,q) in enumerate(zip(xs,ys,rr))],(x1/140,.12,1),.8,k)
def curtain(h,angs,end,r1,w=58,d=30,mid=0,rm=158,taper=.25,k=8,top=100,rt=78,yr=None):
    for a in angs:
        n=ring(a,0,1,0);h.lock(ring(a,top,rt),ring(a,mid,rm+14),ring(a,end,r1),w,d,n,taper,k)
def lobes(h,angs,end=30,r=158,w=30,k=7):
    for a in angs:
        p=[ring(a,126,20),ring(a,132,72),ring(a,98,122),ring(a,60,r-8),ring(a,end,r)]
        h.sweep([(*q,x) for q,x in zip(p,(w*.6,w*.9,w*1.1,w*.8,7))],ring(a,.6,1,0),.72,k)
