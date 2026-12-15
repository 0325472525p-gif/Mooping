"""Read a Blender project directly while preserving its rig as the source asset."""
import json,os,sys
from pathlib import Path
import bpy
project=Path(__file__).resolve().parents[1]
sys.path.insert(0,os.environ.get('MOOPING_SOLLUMZ_PARENT',str(project/'work'/'sollumz-2.9.1')))
sys.path.insert(0,os.environ.get('MOOPING_PYTHON_PACKAGES',str(project/'work'/'python-packages')))
import Sollumz

def main():
    source=Path(sys.argv[-2]);target=Path(sys.argv[-1])
    bpy.ops.preferences.addon_enable(module='Sollumz')
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    with bpy.data.libraries.load(str(source),link=False) as (src,dst):dst.objects=src.objects
    for obj in dst.objects:
        if obj:bpy.context.collection.objects.link(obj)
    arms=[o for o in bpy.data.objects if o.type=='ARMATURE']
    meshes=sorted([o for o in bpy.data.objects if o.type=='MESH'],key=lambda o:o.name)
    if not arms:raise RuntimeError('Blender file has no Armature (bones)')
    if not meshes:raise RuntimeError('Blender file has no mesh')
    if len(arms)!=1:raise RuntimeError('One armature per Blender file is supported')
    arm=arms[0]
    weighted=0;total=0
    for obj in meshes:
        if not obj.vertex_groups:raise RuntimeError('Mesh '+obj.name+' has no bone vertex groups')
        for vertex in obj.data.vertices:
            total+=1
            if vertex.groups:weighted+=1
    dictionaries=[o for o in bpy.data.objects if str(getattr(o,'sollum_type',''))=='sollumz_drawable_dictionary']
    positions=[];uvs=[];faces=[];vertex_map={}
    for obj in meshes:
        mesh=obj.data;mesh.calc_loop_triangles();layer=mesh.uv_layers.active
        for tri in mesh.loop_triangles:
            vertices=[];texcoords=[]
            for vi,li in zip(tri.vertices,tri.loops):
                key=(obj.name,int(vi))
                if key not in vertex_map:
                    vertex_map[key]=len(positions)
                    world=obj.matrix_world@mesh.vertices[vi].co
                    positions.append([float(v) for v in world])
                vertices.append(vertex_map[key])
                if layer:
                    texcoords.append(len(uvs));uvs.append([float(v) for v in layer.data[li].uv])
            poly=mesh.polygons[tri.polygon_index]
            material=mesh.materials[poly.material_index] if poly.material_index<len(mesh.materials) else None
            faces.append({'v':vertices,'vt':texcoords if layer else None,'material':material.name if material else '', 'object':obj.name,'sourceRef':{'object':obj.name,'loops':[int(v) for v in tri.loops]}})
    if len(faces)>200000:raise RuntimeError('Model exceeds 200000 triangles')
    repair_available=len(meshes)==1 and meshes[0].name=='SKEL_ROOT' and len(meshes[0].data.vertices)==15989 and len(arm.data.bones)==128 and meshes[0].vertex_groups.get('SKEL_Spine1') is not None
    info={'autoRepairAvailable':repair_available,'bones':len(arm.data.bones),'weightedVertices':weighted,'totalVertices':total,'unweightedVertices':total-weighted,'sollumzReady':len(dictionaries)==1,'armature':arm.name}
    asset_name=dictionaries[0].name if len(dictionaries)==1 else source.stem
    result={'name':asset_name,'positions':positions,'uvs':uvs,'faces':faces,'source':'','sourceName':source.name,'assetType':'blend','meshCount':len(meshes),'rigInfo':info}
    target.write_text(json.dumps(result),encoding='utf8')
    print('MOOPING_IMPORT_BLEND '+json.dumps({'meshes':len(meshes),'faces':len(faces),**info}),flush=True)
if __name__=='__main__':main()
