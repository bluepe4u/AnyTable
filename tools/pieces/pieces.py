from lib import *
import bmesh
def heal(o):
    bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free(); return o
def capped(o,first=None,last=None,n=96):
    bm=bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table(); L=len(bm.verts)
    if first: bm.faces.new([bm.verts[i] for i in range(n)])
    if last: bm.faces.new([bm.verts[i] for i in range(L-n,L)])
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free()
    for p in o.data.polygons:p.use_smooth=True
    return o
# a hand-tuned palette: one ink, one ivory, and the five game colours
INK='#1b1530';RED='#f2402b';YEL='#ffb80f';BLU='#3d39d6';GRN='#0b9a5e';PNK='#ff7db3';SKY='#45bdff';IVO='#fff3dc'
def M(k):
    return {'red':lambda:mat('red',RED,.32,coat=.5),'yel':lambda:mat('yel',YEL,.32,coat=.5),'blu':lambda:mat('blu',BLU,.32,coat=.5),
     'grn':lambda:mat('grn',GRN,.32,coat=.5),'pnk':lambda:mat('pnk',PNK,.32,coat=.5),'sky':lambda:mat('sky',SKY,.32,coat=.5),
     'ivo':lambda:mat('ivo',IVO,.38,coat=.4),'ink':lambda:mat('ink',INK,.35,coat=.4),
     'gold':lambda:mat('gold','#ffb52e',.22,metal=1),'glass':lambda:mat('glass','#ffffff',.02,trans=1,ior=1.45),
     'felt':lambda:mat('felt','#2a2670',.95,sheen=.5),'velvet':lambda:mat('velvet','#c4163c',.85,sheen=1),
     'gemr':lambda:mat('gemr','#ff2d55',.08,coat=1),'gemb':lambda:mat('gemb','#2b6bff',.08,coat=1),'gemg':lambda:mat('gemg','#10c47a',.08,coat=1),
     'moon':lambda:mat('moon','#ffe08a',.45,coat=.2)}[k]()

def hat(fur=False):
    ox,oy=1.13,.97
    def pin(t):
        a=abs(t if t<pi else t-2*pi); return exp(-((a-.62)/.30)**2)
    def crownR(t,u):   # u 0 top .. 1 foot
        return (.80+.22*u**1.1)*(1-.12*pin(t)*(1-u)**1.4)
    def ztop(t): return 1.46+.10*cos(t)-.12*max(0,cos(t))**3
    def fn(r,t):
        k,u=r; c,s=cos(t),sin(t)
        if k=='top':
            R=crownR(t,0)*u; x,y=R*c*ox,R*s*oy
            # teardrop crease running front to back, with a soft rounded shoulder
            z=1.46+.10*(x/.9)-.12*max(0,x/.9)**3*u - .50*exp(-(y/.27)**2)*(1-u**4)*(.72+.28*x) -.0*u
            return (x,y,z+.05*(1-u**6))
        if k=='sh':     # shoulder roll
            a=u*pi/2; q=.11; R=crownR(t,0)+q*sin(a); return (R*c*ox,R*s*oy,ztop(t)-q*(1-cos(a)))
        if k=='side':
            R=crownR(t,u)+.11*(1-u); return (R*c*ox,R*s*oy,(ztop(t)-.11)*(1-u)+.16*u)
        w=.74; R=1.02+w*u; lift=(.30*s*s+.12*max(0,-c)**2)*u**2-.10*max(0,c)**2*u**1.5
        if k=='brim': return (R*c*ox,R*s*oy,.16+lift+.02*u)
        if k=='edge':  # fat rolled edge
            a=pi/2-u*pi*1.0; q=.085; Ro=1.02+w+q*cos(a); li=(.30*s*s+.12*max(0,-c)**2)-.10*max(0,c)**2
            return (Ro*c*ox,Ro*s*oy,.16+li+.02-q+q*sin(a)+.02)
        return (R*c*ox,R*s*oy,.02+lift)
    N=112
    rows=[('top',(i/16)) for i in range(1,17)]+[('sh',i/5) for i in range(1,6)]+[('side',i/12) for i in range(1,13)]+[('brim',i/9) for i in range(1,10)]+[('edge',i/7) for i in range(0,8)]+[('brim2',i/6) for i in range(5,-1,-1)]
    h=capped(ringsurf('hat',rows,N,fn,M('felt')),first=True,last=True,n=N)
    def bf(r,t):
        z,o=r; u=min(1,max(0,(ztop(t)-.11-z)/(ztop(t)-.27))); x,y,_=fn(('side',u),t); L=hypot(x,y); return (x*(1+o/L),y*(1+o/L),z)
    prof=rounded([(.17,-.02),(.17,.065),(.56,.065),(.56,-.02)],.045,6)
    b=ringsurf('hatband',prof[::-1],N,bf,M('red'))
    objs=[h,b]
    for dx,rz in((-.17,8),(.17,-8)):
        o=box('bow',(.32,.10,.36),(dx-.0,-1.07,.36),.06,M('red'),5); o.rotation_euler=(radians(-8),0,radians(rz)); objs.append(o)
    k=box('knot',(.13,.15,.27),(0,-1.09,.36),.055,M('yel'),5); k.rotation_euler=(radians(-8),0,0); objs.append(k)
    return group('Hat',objs)
def spade(s=1,seg=10):
    def bz(p0,p1,p2,p3): return [tuple(p0[k]*(1-t)**3+3*p1[k]*t*(1-t)**2+3*p2[k]*t*t*(1-t)+p3[k]*t**3 for k in(0,1)) for t in[i/seg for i in range(seg+1)]]
    r=bz((0,.62),(.06,.40),(.47,.22),(.47,-.06))+bz((.47,-.06),(.47,-.36),(.14,-.36),(.07,-.16))[1:]+bz((.07,-.16),(.08,-.36),(.12,-.46),(.22,-.56))[1:]
    return [(x*s,y*s) for x,y in reversed(r)][:-1]+[(0,.62*s)]+[(-x*s,y*s) for x,y in r[1:]]
def chip(col='red'):
    R,h=.62,.17
    b=capped(lathe('chip',rounded([(.47,h-.012),(.485,h),(R,h),(R,0),(.40,0)],.03,5),M(col)),first=True,last=True)
    objs=[b]
    for i in range(6):
        a=2*pi*i/6; pts=[]
        for r,sg in((R+.006,1),(.50,-1)):
            for j in range(7):
                q=a+sg*(-.17+.34*j/6)*(1 if r>.55 else 1.0); pts.append((r*cos(q),r*sin(q)))
        o=prism('ins',pts,h+.012,M('ivo'),.02,3); o.location.z=-.006; objs.append(o)
    ring=lathe('ring',rounded([(.40,h-.02),(.40,h+.012),(.435,h+.012),(.435,h-.02)],.01,3),M('ivo')); objs.append(ring)
    sp=prism('sp',spade(.42),.02,M('ivo'),.008,2); sp.location.z=h-.008; objs.append(sp)
    return group('Chip',objs)
def card():
    c=slab('cardb',1.0,1.42,.035,.11,M('ivo'),.012,8); s=prism('cs',spade(.62),.02,M('ink'),.006,2); s.location=(0,0,.027)
    objs=[c,s]
    for sg in(1,-1):
        q=prism('cs2',spade(.17),.02,M('ink'),.004,2); q.location=(-.36*sg,.52*sg,.027); q.rotation_euler.z=0 if sg>0 else pi; objs.append(q)
    return group('Card',objs)
def magnifier():
    ring=ringsurf('mring',[2*pi*i/20 for i in range(20)],80,lambda a,t:((.62+.095*cos(a))*cos(t),(.62+.095*cos(a))*sin(t),.12*sin(a)),M('ink'),closed=True); heal(ring)
    inner=ringsurf('mgold',[2*pi*i/12 for i in range(12)],80,lambda a,t:((.535+.03*cos(a))*cos(t),(.535+.03*cos(a))*sin(t),.075*sin(a)+.03),M('gold'),closed=True); heal(inner)
    lens=lathe('lens',[(.001,.09),(.15,.085),(.3,.068),(.43,.042),(.53,.012),(.53,-.012),(.43,-.042),(.3,-.068),(.15,-.085),(.001,-.09)],M('glass'),72); heal(lens)
    col=capped(lathe('collar',rounded([(.07,0),(.10,0),(.10,.12),(.135,.14),(.135,.24),(.10,.26),(.05,.26)],.02),M('gold'),48),True,True,48)
    hd=capped(lathe('handle',rounded([(.05,.22),(.10,.24),(.155,.62),(.165,.98),(.12,1.13),(.03,1.17)],.09,7),M('yel'),48),True,True,48)
    for o in(col,hd): o.rotation_euler=(0,pi/2,0); o.location=(.69,0,0)
    return group('Magnifier',[ring,inner,lens,col,hd])
def house(wall='red',roof='ink',name='House'):
    w,d,h,p=1.0,1.1,.72,.55; W=M(wall)
    b=obj('hbody',[(x,y,z) for y in(-d/2,d/2) for x,z in((-w/2,0),(w/2,0),(w/2,h),(0,h+p),(-w/2,h))],[(0,1,2,3,4),(9,8,7,6,5)]+[((i+1)%5,i,i+5,(i+1)%5+5) for i in range(5)],W,True); heal(b); bevel(b,.035,4)
    objs=[b]; a=atan2(p,w/2); L=hypot(p,w/2)+.17
    for sg in(-1,1):   # two fat roof slabs meeting at the ridge
        r=box('roof',(L,d+.24,.12),bev=.045,m=M(roof)); r.rotation_euler=(0,sg*a,0)
        r.location=(sg*(cos(a)*L/2-.055),0,h+p+.075-sin(a)*L/2+.02); objs.append(r)
    ch=box('chim',(.2,.2,.42),(.25,.22,h+p+.02),.03,W); cc=box('chc',(.26,.26,.08),(.25,.22,h+p+.24),.025,M('ivo')); objs+=[ch,cc]
    f=-d/2
    # arched door
    dw,dh=.13,.30; arch=[(-dw,0),(dw,0)]+[(dw*cos(q),dh+dw*sin(q)) for q in[pi*i/12 for i in range(13)]]
    def face(pts,th,m,x,z,y=f,bev=.012):
        o=prism('f',pts,th,m,bev,3); o.rotation_euler=(pi/2,0,0); o.location=(x,y+.02,z); return o
    fr=[(x*1.32,(y if y==0 else y*1.10)) for x,y in arch]
    objs+=[face(fr,.045,M('ivo'),-.20,0),face(arch,.065,M(roof),-.20,0)]
    kn=bpy_sphere('kn',.022,(-.12,f-.05,.2),M('gold')); objs.append(kn)
    sq=lambda s:[(-s,-s),(s,-s),(s,s),(-s,s)]
    def win(x,z,s=.115):
        return [face(sq(s*1.32),.045,M('ivo'),x,z),face(sq(s),.055,M('sky'),x,z,bev=.006),face([(-.012,-s),(.012,-s),(.012,s),(-.012,s)],.065,M('ivo'),x,z,bev=0),face([(-s,-.012),(s,-.012),(s,.012),(-s,.012)],.065,M('ivo'),x,z,bev=0)]
    objs+=win(.21,.33); 
    cir=[(.1*cos(2*pi*i/24),.1*sin(2*pi*i/24)) for i in range(24)]
    objs+=[face([(x*1.35,y*1.35) for x,y in cir],.045,M('ivo'),0,.83),face(cir,.055,M('sky'),0,.83,bev=.006)]
    for y in(-.24,.24):   # side windows on the right wall
        for s,th,m in((.15,.045,'ivo'),(.115,.055,'sky')):
            o=prism('f',sq(s),th,M(m),.01,3); o.rotation_euler=(pi/2,0,pi/2); o.location=(w/2-.02,y,.36); objs.append(o)
    return group(name,objs)
def bpy_sphere(name,r,loc,m,sx=(1,1,1),n=28):
    k=n//2; v=[(0,0,r)]; rows=[(r*sin(pi*i/k),r*cos(pi*i/k)) for i in range(1,k)]
    o=capped(ringsurf(name,rows,n,lambda p,t:(p[0]*cos(t)*sx[0],p[0]*sin(t)*sx[1],p[1]*sx[2]),m),True,True,n); o.location=loc; return o
def crown():
    G=M('gold'); n=160; P=5
    def H(t):
        u=(t*P/(2*pi))%1; tri=1-abs(u-.5)*2     # 0 in the valley .. 1 at the tip
        return .40+.62*tri**1.25
    rows=[]
    def fn(r,t):
        side,u=r; h=H(t); z=.05+(h-.05)*u; R=.74+.17*(z/1.0)**1.3
        return ((R+(.045 if side=='o' else -.02))*cos(t),(R+(.045 if side=='o' else -.02))*sin(t),z)
    rr=[('o',i/14) for i in range(15)]+[('i',i/14) for i in range(14,-1,-1)]
    b=ringsurf('cbody',rr,n,fn,G,closed=True); heal(b); sb=b.modifiers.new('b','BEVEL'); sb.width=.018; sb.segments=3; sb.limit_method='ANGLE'; sb.angle_limit=.9
    objs=[b]
    for z,R,q in((.07,.80,.075),(.31,.815,.045)):
        objs.append(heal(ringsurf('cr',[2*pi*i/14 for i in range(14)],96,lambda a,t,R=R,q=q,z=z:((R+q*cos(a))*cos(t),(R+q*cos(a))*sin(t),z+q*sin(a)),G,closed=True)))
    for i in range(P):
        t=2*pi*(i+.5)/P; R=.74+.17*1.03+.02; objs.append(bpy_sphere('ball',.095,(R*cos(t),R*sin(t),1.08),G,n=18))
        objs.append(bpy_sphere('gem',.085,((.835)*cos(t),(.835)*sin(t),.19),M(('gemr','gemb','gemg','gemr','gemb')[i]),(1,1,1.0),18))
        q=2*pi*i/P; objs.append(bpy_sphere('gem2',.045,((.835)*cos(q),(.835)*sin(q),.19),M('ivo'),n=14))
    # plump velvet cap inside
    v=capped(ringsurf('velv',[(sin(pi/2*i/14)) for i in range(1,15)],96,lambda u,t:(.735*u*cos(t),.735*u*sin(t),.12+.52*sqrt(max(0,1-u*u))*(1+.07*cos(5*t)*u)),M('velvet')),True,False); objs.append(v)
    return group('Crown',objs)
def pawn(col='red',name='Pawn'):
    m=M(col)
    p=[(.02,1.42),(.12,1.41),(.21,1.36),(.275,1.27),(.295,1.16),(.275,1.05),(.21,.965),(.155,.94)]
    b=[(.155,.94),(.27,.93),(.29,.895),(.27,.86),(.165,.845),(.155,.78),(.175,.62),(.23,.44),(.33,.27),(.37,.225),(.39,.215),(.44,.20),(.465,.155),(.465,.06),(.43,.015),(.36,0),(.02,0)]
    o=capped(lathe('pawn',p+b[1:],m,64),True,True,64); s=o.modifiers.new('s','SUBSURF'); s.levels=1;s.render_levels=1
    return group(name,[o])
def die():
    b=box('die',(1,1,1),(0,0,.5),.17,M('ivo'),7); objs=[b]
    P={1:[(0,0)],2:[(-1,1),(1,-1)],3:[(-1,1),(0,0),(1,-1)],4:[(-1,-1),(-1,1),(1,-1),(1,1)],5:[(-1,-1),(-1,1),(0,0),(1,-1),(1,1)],6:[(-1,-1),(-1,0),(-1,1),(1,-1),(1,0),(1,1)]}
    F={1:((0,0,1),(1,0,0)),6:((0,0,-1),(1,0,0)),2:((0,-1,0),(1,0,0)),5:((0,1,0),(1,0,0)),3:((1,0,0),(0,1,0)),4:((-1,0,0),(0,1,0))}
    for n,(ax,u) in F.items():
        A=Vector(ax);U=Vector(u);V=A.cross(U)
        for x,y in P[n]:
            r=.15 if n==1 else .095; c=A*.5+U*x*.24+V*y*.24+Vector((0,0,.5))
            s=bpy_sphere('pip',r,c,M('red' if n==1 else 'ink'),(1,1,.16),20); s.rotation_euler=A.to_track_quat('Z','Y').to_euler(); objs.append(s)
    return group('Die',objs)
def tree():
    t=capped(lathe('trunk',[(.07,.3),(.075,.0)],M('ink'),20),True,True,20); o=[t]
    for z,r,h in((.2,.36,.5),(.5,.29,.45),(.78,.21,.42)):
        o.append(capped(lathe('leaf',rounded([(.015,z+h),(r,z+.04),(r-.05,z),(.03,z)],.06,5),M('grn'),40),True,True,40))
    return group('Tree',o)
def moon():
    n=48
    def fn(i,t):
        u=i/n; a=radians(52+256*u); q=.03+.27*sin(pi*u)**.75; r=.62+q*cos(t)*1.0-.05; return (r*cos(a),q*.85*sin(t),r*sin(a))
    m=capped(ringsurf('moon',range(n+1),32,fn,M('moon')),True,True,32)
    return group('Moon',[m])
ALL=dict(Hat=hat,Chip=chip,Card=card,Magnifier=magnifier,House=house,Crown=crown,Pawn=pawn,Die=die,Tree=tree,Moon=moon)
