import bpy, math, random
from math import *
from mathutils import Vector, noise
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
def lin(h):
    h=h.lstrip('#'); c=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    return tuple((x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4) for x in c)+(1,)
def mat(name,col,rough=.5,metal=0,sheen=0,coat=0,trans=0,sss=0,bump=None,ior=1.5):
    m=bpy.data.materials.get(name)
    if m: return m
    m=bpy.data.materials.new(name); m.use_nodes=True
    nt=m.node_tree; b=next((n for n in nt.nodes if n.type=='BSDF_PRINCIPLED'),None)
    s=b.inputs; s['Base Color'].default_value=lin(col); s['Roughness'].default_value=rough; s['Metallic'].default_value=metal
    s['Sheen Weight'].default_value=sheen; s['Coat Weight'].default_value=coat; s['Coat Roughness'].default_value=.12
    s['Transmission Weight'].default_value=trans; s['Subsurface Weight'].default_value=sss; s['IOR'].default_value=ior
    if sss: s['Subsurface Radius'].default_value=(.1,.05,.04); s['Subsurface Scale'].default_value=.3
    if bump:
        sc,st=bump; n=nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value=sc; n.inputs['Detail'].default_value=6
        t=nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(t.outputs['Object'],n.inputs['Vector'])
        u=nt.nodes.new('ShaderNodeBump'); u.inputs['Strength'].default_value=st; u.inputs['Distance'].default_value=.02
        nt.links.new(n.outputs[0],u.inputs['Height']); nt.links.new(u.outputs[0],s['Normal'])
    m.diffuse_color=lin(col)
    return m
def obj(name,verts,faces,m=None,smooth=True):
    me=bpy.data.meshes.new(name); me.from_pydata(verts,[],faces); me.update()
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o)
    if m: me.materials.append(m)
    if smooth:
        for p in me.polygons: p.use_smooth=True
    return o
def ringsurf(name,rows,n,fn,m,closed=False):
    """fn(row,theta)->xyz ; rows of rings"""
    v=[];f=[]
    for r in rows:
        for i in range(n): v.append(fn(r,2*pi*i/n))
    k=len(rows)
    for j in range(k-1 if not closed else k):
        for i in range(n):
            a=j*n+i;b=j*n+(i+1)%n;c=((j+1)%k)*n+(i+1)%n;d=((j+1)%k)*n+i
            f.append((d,c,b,a))
    return obj(name,v,f,m)
def lathe(name,prof,m,n=96,smooth=True):
    return ringsurf(name,prof,n,lambda p,t:(p[0]*cos(t),p[0]*sin(t),p[1]),m)
def rounded(prof,r=.03,seg=5):
    """round the corners of an open 2D profile"""
    out=[prof[0]]
    for a,b,c in zip(prof,prof[1:],prof[2:]):
        A,B,C=Vector(a),Vector(b),Vector(c); u=(A-B);w=(C-B); q=min(r,u.length*.48,w.length*.48)
        p0=B+u.normalized()*q;p2=B+w.normalized()*q
        for i in range(seg+1):
            t=i/seg; out.append(tuple(p0*(1-t)**2+B*2*t*(1-t)+p2*t*t))
    return out+[prof[-1]]
def box(name,size,loc=(0,0,0),bev=.03,m=None,seg=4):
    x,y,z=[s/2 for s in size]
    o=obj(name,[(sx*x,sy*y,sz*z) for sx in(-1,1) for sy in(-1,1) for sz in(-1,1)],
      [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],m)
    o.location=loc
    if bev: bevel(o,bev,seg)
    return o
def bevel(o,w,seg=4):
    b=o.modifiers.new('b','BEVEL'); b.width=w; b.segments=seg; b.limit_method='ANGLE'; b.angle_limit=.6; b.harden_normals=False
    o.modifiers.new('wn','WEIGHTED_NORMAL')
def slab(name,w,d,h,r,m,bev=.04,seg=10):
    pts=[]
    for cx,cy,a0 in((w/2-r,d/2-r,0),(-w/2+r,d/2-r,90),(-w/2+r,-d/2+r,180),(w/2-r,-d/2+r,270)):
        for i in range(seg+1):
            a=radians(a0+90*i/seg); pts.append((cx+r*cos(a),cy+r*sin(a)))
    return prism(name,pts,h,m,bev)
def prism(name,pts,h,m,bev=.02,seg=4):
    n=len(pts); v=[(x,y,0) for x,y in pts]+[(x,y,h) for x,y in pts]
    f=[tuple(reversed(range(n))),tuple(range(n,2*n))]+[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]
    o=obj(name,v,f,m)
    if bev: bevel(o,bev,seg)
    return o
def group(name,objs,loc=(0,0,0),rot=(0,0,0),s=1):
    e=bpy.data.objects.new(name,None); bpy.context.collection.objects.link(e)
    for o in objs:
        if o.parent is None: o.parent=e
    e.location=loc; e.rotation_euler=[radians(a) for a in rot]; e.scale=(s,)*3
    return e
def area(loc,target,size,power,col='#ffffff',sizey=None):
    l=bpy.data.lights.new('a','AREA'); l.size=size; l.energy=power; l.color=lin(col)[:3]
    if sizey: l.shape='RECTANGLE'; l.size_y=sizey
    o=bpy.data.objects.new('a',l); bpy.context.collection.objects.link(o); o.location=loc
    o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); return o
def camera(loc,target,lens=50,shift=(0,0)):
    c=bpy.data.cameras.new('c'); o=bpy.data.objects.new('c',c); bpy.context.collection.objects.link(o); c.lens=lens; c.shift_x,c.shift_y=shift
    o.location=loc; o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); bpy.context.scene.camera=o; return o
def world(col,strength):
    w=bpy.data.worlds.new('w'); bpy.context.scene.world=w; w.use_nodes=True
    b=w.node_tree.nodes['Background']; b.inputs[0].default_value=lin(col); b.inputs[1].default_value=strength
def render(path,w,h,samples=96,view='Standard',transparent=False):
    s=bpy.context.scene; s.render.engine='CYCLES'; s.cycles.device='CPU'; s.cycles.samples=samples; s.cycles.use_denoising=True
    s.cycles.use_adaptive_sampling=True; s.cycles.adaptive_threshold=.03; s.cycles.max_bounces=6
    s.render.resolution_x=w; s.render.resolution_y=h; s.render.film_transparent=transparent
    s.view_settings.view_transform=view; s.render.filepath=path; s.render.image_settings.file_format='PNG'
    bpy.ops.render.render(write_still=True)
