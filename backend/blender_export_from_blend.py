"""Export edited SKEL_ROOT OBJ UVs through the original rigged Sollumz Blender asset."""
import base64
import io
import json
import os
import sys
import traceback
from pathlib import Path
from collections import Counter
from mathutils.kdtree import KDTree

import bpy
sys.path.insert(0, os.environ['MOOPING_SOLLUMZ_PARENT'])
sys.path.insert(0, os.environ['MOOPING_PYTHON_PACKAGES'])
from PIL import Image
from szio import VPath
from szio.gta5 import try_load_asset
import Sollumz

def main():
    source_blend=Path(sys.argv[-3]);input_path=Path(sys.argv[-2]);output=Path(sys.argv[-1]);output.mkdir(parents=True,exist_ok=True)
    data=json.loads(input_path.read_text(encoding='utf8'));mesh=data['mesh'];name=data['name']
    bpy.ops.preferences.addon_enable(module='Sollumz')
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    with bpy.data.libraries.load(str(source_blend),link=False) as (src,dst):dst.objects=src.objects
    for loaded in dst.objects:
        if loaded:bpy.context.collection.objects.link(loaded)
    obj=next(o for o in bpy.data.objects if o.type=='MESH')
    arm=next(o for o in bpy.data.objects if o.type=='ARMATURE')
    dictionary=next(o for o in bpy.data.objects if str(o.sollum_type)=='sollumz_drawable_dictionary')
    original=obj.data
    if len(original.vertices)!=len(mesh['positions']) or len(mesh['faces'])!=25631 or len(arm.data.bones)!=128:
        raise RuntimeError('Edited OBJ does not match the supplied rigged model')
    for i,position in enumerate(mesh['positions']):
        ref=original.vertices[i].co
        if max(abs(position[0]-ref.x),abs(position[1]-ref.z),abs(position[2]+ref.y))>0.0001:
            raise RuntimeError('Edited OBJ geometry differs from the supplied rig at vertex '+str(i))
    weights=[[(g.group,g.weight) for g in vertex.groups] for vertex in original.vertices]
    group_names=[g.name for g in obj.vertex_groups]
    materials=list(original.materials)
    new_mesh=bpy.data.meshes.new('SKEL_ROOT_high_edited')
    verts=[(p[0],-p[2],p[1]) for p in mesh['positions']]
    new_mesh.from_pydata(verts,[],[face['v'] for face in mesh['faces']]);new_mesh.update()
    for mat in materials:new_mesh.materials.append(mat)
    names=['sqmod','Material.003','Material','Material.002','Material.001']
    material_index={n:i for i,n in enumerate(names)}
    for polygon,face in zip(new_mesh.polygons,mesh['faces']):polygon.material_index=material_index.get(face.get('material','sqmod'),0)
    uv_layer=new_mesh.uv_layers.new(name='UVMap 0')
    uv_secondary=new_mesh.uv_layers.new(name='UVMap 1')
    for polygon,face in zip(new_mesh.polygons,mesh['faces']):
        for corner,loop_index in enumerate(polygon.loop_indices):
            coord=mesh['uvs'][face['vt'][corner]]
            uv_layer.data[loop_index].uv=coord
            uv_secondary.data[loop_index].uv=coord
    new_mesh.uv_layers.active=uv_layer
    new_mesh.color_attributes.new(name='Color 1',type='BYTE_COLOR',domain='CORNER')
    obj.data=new_mesh
    for group_name in group_names:obj.vertex_groups.new(name=group_name)
    obj.sz_lods.get_lod('sollumz_high').mesh=new_mesh
    for vi,groups in enumerate(weights):
        for group_index,weight in groups:obj.vertex_groups[group_index].add([vi],weight,'REPLACE')
    if any(not v.groups for v in new_mesh.vertices):raise RuntimeError('Rig weights were lost while applying UV')
    dictionary.name=name
    texture_name=name+'_diffuse';texture_data=data.get('texture')
    if texture_data:
        raw=base64.b64decode(texture_data.split(',',1)[1],validate=True)
        with Image.open(io.BytesIO(raw)) as image:rgba=image.convert('RGBA')
    else:rgba=Image.new('RGBA',(2048,2048),(255,255,255,255))
    png=output/(texture_name+'.png');dds=output/(texture_name+'.dds')
    rgba.save(png);rgba.save(dds,pixel_format='DXT5')
    image=bpy.data.images.load(str(dds));image.name=texture_name
    for mat in new_mesh.materials:
        if not mat or not mat.node_tree:continue
        nodes=[node for node in mat.node_tree.nodes if node.name=='DiffuseSampler']
        if not nodes:raise RuntimeError('Game material is missing DiffuseSampler: '+mat.name)
        for node in nodes:node.image=image
    txd=bpy.context.scene.sz_txds.new_texture_dictionary(name);txd.new_texture(image)
    result=bpy.ops.sollumz.export_assets(directory=str(output),direct_export=True,use_custom_settings=True,target_formats={'NATIVE'},target_versions={'GEN8'},limit_to_selected=False,export_ytds=True)
    if 'FINISHED' not in result:raise RuntimeError('Sollumz export failed')
    for extension in ['ydd','ytd']:
        file=output/(name+'.'+extension)
        if not file.is_file() or file.stat().st_size<128 or try_load_asset(VPath(str(file))) is None:
            raise RuntimeError('Could not verify exported '+extension)
    expected=Counter((round(mesh['uvs'][idx][0],4),round(mesh['uvs'][idx][1],4)) for face in mesh['faces'] for idx in face['vt'])
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    imported=bpy.ops.sollumz.import_assets(directory=str(output),files=[{'name':name+'.ydd'}],use_custom_settings=True)
    if 'FINISHED' not in imported:raise RuntimeError('Cannot reimport YDD')
    actual=Counter((round(loop.uv[0],4),round(loop.uv[1],4)) for imported_obj in bpy.data.objects if imported_obj.type=='MESH' for layer in [imported_obj.data.uv_layers.active] if layer is not None for loop in layer.data)
    def max_nearest(first,second):
        tree=KDTree(len(second))
        for i,(u,v) in enumerate(second):tree.insert((u,v,0),i)
        tree.balance()
        return max(tree.find((u,v,0))[2] for u,v in first)
    distance=max(max_nearest(expected,actual),max_nearest(actual,expected))
    if abs(sum(expected.values())-sum(actual.values()))>max(12,int(sum(expected.values())*0.001)) or distance>0.0005:
        raise RuntimeError('YDD UV round trip mismatch: loops='+str(sum(expected.values()))+'/'+str(sum(actual.values()))+', max UV distance='+str(distance))
    imported_arms=[o for o in bpy.data.objects if o.type=='ARMATURE']
    if len(imported_arms)!=1 or len(imported_arms[0].data.bones)!=128:raise RuntimeError('YDD rig did not survive export')
    print('MOOPING_RESULT '+json.dumps({'uv_verified':True,'rig_verified':True,'bones':128}))

if __name__=='__main__':
    try:main()
    except Exception:traceback.print_exc();sys.exit(1)
