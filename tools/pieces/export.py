from pieces import *
reset()
for n,f in ALL.items(): f()
dg=bpy.context.evaluated_depsgraph_get()
for g in [o for o in bpy.data.objects if o.type=='EMPTY']:
    # join one piece per material so that the browser draws few objects
    for m in {c.data.materials[0].name for c in g.children}:
        cs=[c for c in g.children if c.data.materials[0].name==m]
        me=bpy.data.meshes.new(m); import bmesh; bm=bmesh.new()
        bpy.context.view_layer.update()
        vs=[];fs=[];ns=[]
        for c in cs:
            e=c.evaluated_get(dg); em=e.to_mesh(); base=len(vs); mw=c.matrix_local; nm=mw.to_3x3().inverted().transposed()
            vs+=[tuple(mw@v.co) for v in em.vertices]
            for p in em.polygons:
                fs.append([base+i for i in p.vertices])
                ns+=[tuple((nm@em.corner_normals[l].vector).normalized()) for l in p.loop_indices]
            e.to_mesh_clear()
        me.from_pydata(vs,[],fs); 
        for p in me.polygons:p.use_smooth=True
        me.normals_split_custom_set(ns); me.materials.append(bpy.data.materials[m])
        o=bpy.data.objects.new(g.name+'_'+m,me); bpy.context.collection.objects.link(o); o['k']=1; o.parent=g
        dg=bpy.context.evaluated_depsgraph_get()
    print(g.name, sum(len(o.data.polygons) for o in g.children if o.get('k')))
for o in list(bpy.data.objects):
    if o.type=='MESH' and not o.get('k'): bpy.data.objects.remove(o)
import os,sys
out=sys.argv[-1] if len(sys.argv)>1 else 'out'; os.makedirs(out,exist_ok=True)
for g in [o for o in bpy.data.objects if o.type=='EMPTY']:
    for o in bpy.data.objects: o.select_set(o==g or o.parent==g)
    bpy.ops.export_scene.gltf(filepath=f'{out}/{g.name.lower()}.glb',use_selection=True,export_apply=False,export_yup=True,export_normals=True,export_texcoords=False,export_materials='EXPORT')
