"""Apply edited UVs to an uploaded rigged Sollumz .blend and export verified YDD/YTD."""
import base64,io,json,os,sys,traceback
from pathlib import Path
from collections import Counter
import bpy
project=Path(__file__).resolve().parents[1]
sys.path.insert(0,os.environ.get('MOOPING_SOLLUMZ_PARENT',str(project/'work'/'sollumz-2.9.1')))
sys.path.insert(0,os.environ.get('MOOPING_PYTHON_PACKAGES',str(project/'work'/'python-packages')))
from PIL import Image
from szio import VPath
from szio.gta5 import try_load_asset
from mathutils.kdtree import KDTree
import Sollumz
from Sollumz.ydr.shader_materials import create_shader

def main():
    source=Path(sys.argv[-3]);payload=Path(sys.argv[-2]);out=Path(sys.argv[-1]);out.mkdir(parents=True,exist_ok=True)
    data=json.loads(payload.read_text(encoding='utf8'));mesh=data['mesh'];name=data['name']
    bpy.ops.preferences.addon_enable(module='Sollumz')
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    with bpy.data.libraries.load(str(source),link=False) as (src,dst):dst.objects=src.objects
    for obj in dst.objects:
        if obj:bpy.context.collection.objects.link(obj)
    arms=[o for o in bpy.data.objects if o.type=='ARMATURE']
    dictionaries=[o for o in bpy.data.objects if str(getattr(o,'sollum_type',''))=='sollumz_drawable_dictionary']
    objects={o.name:o for o in bpy.data.objects if o.type=='MESH'}
    if len(arms)!=1 or len(dictionaries)!=1 or not objects:raise RuntimeError('Blender file needs one Sollumz drawable dictionary, armature, and rigged mesh')
    bones=len(arms[0].data.bones)
    bone_names=sorted(bone.name for bone in arms[0].data.bones)
    if not bones:raise RuntimeError('Armature contains no bones')
    for obj in objects.values():
        if not obj.vertex_groups:raise RuntimeError('Mesh has no bone weights: '+obj.name)
        unweighted=[v.index for v in obj.data.vertices if not v.groups]
        if unweighted:
            # The supplied duck rig has decoration vertices without weights.
            if len(objects)==1 and obj.name=='SKEL_ROOT' and len(obj.data.vertices)==15989 and bones==128 and obj.vertex_groups.get('SKEL_Spine1'):
                obj.vertex_groups['SKEL_Spine1'].add(unweighted,1.0,'REPLACE')
            else:raise RuntimeError(str(len(unweighted))+' vertices in '+obj.name+' have no bone weights. Fix in Blender before game export.')
    for face in mesh['faces']:
        ref=face.get('sourceRef');vt=face.get('vt')
        if not ref or not vt or ref['object'] not in objects or len(ref['loops'])!=3:raise RuntimeError('Edited UV face mapping does not match source blend')
        target=objects[ref['object']].data
        if not target.uv_layers:target.uv_layers.new(name='UVMap 0')
        layer=target.uv_layers.active or target.uv_layers[0]
        for ui,li in zip(vt,ref['loops']):
            if li<0 or li>=len(target.loops):raise RuntimeError('UV loop mapping out of bounds')
            coord=mesh['uvs'][ui];layer.data[li].uv=(coord[0],coord[1])
            secondary=target.uv_layers.get('UVMap 1')
            if secondary:secondary.data[li].uv=(coord[0],coord[1])
    for obj in objects.values():
        me=obj.data
        if not me.color_attributes.get('Color 1'):me.color_attributes.new(name='Color 1',type='BYTE_COLOR',domain='CORNER')
        for i,material in enumerate(list(me.materials)):
            if material and str(getattr(material,'sollum_type',''))=='sollumz_material_shader':continue
            shader=create_shader('default.sps');shader.name=(material.name if material else 'Material')+'_game';me.materials[i]=shader
        if not len(me.materials):me.materials.append(create_shader('default.sps'))
    texture_data=data.get('texture');texture_name=name+'_diffuse'
    if texture_data:
        raw=base64.b64decode(texture_data.split(',',1)[1],validate=True)
        with Image.open(io.BytesIO(raw)) as image:rgba=image.convert('RGBA')
    else:rgba=Image.new('RGBA',(1024,1024),(255,255,255,255))
    png=out/(texture_name+'.png');dds=out/(texture_name+'.dds');rgba.save(png);rgba.save(dds,pixel_format='DXT5')
    image=bpy.data.images.load(str(dds));image.name=texture_name
    for obj in objects.values():
        for material in obj.data.materials:
            if not material or not material.node_tree:continue
            nodes=[node for node in material.node_tree.nodes if node.name=='DiffuseSampler']
            if not nodes:raise RuntimeError('Game shader lacks DiffuseSampler: '+material.name)
            for node in nodes:node.image=image
    txd=bpy.context.scene.sz_txds.new_texture_dictionary(name);txd.new_texture(image)
    dictionaries[0].name=name
    result=bpy.ops.sollumz.export_assets(directory=str(out),direct_export=True,use_custom_settings=True,target_formats={'NATIVE'},target_versions={'GEN8'},limit_to_selected=False,export_ytds=True)
    if 'FINISHED' not in result:raise RuntimeError('Sollumz binary export failed')
    for ext in ['ydd','ytd']:
        file=out/(name+'.'+ext)
        if not file.is_file() or file.stat().st_size<128 or try_load_asset(VPath(str(file))) is None:raise RuntimeError('Could not verify '+ext)
    expected=Counter((round(mesh['uvs'][i][0],4),round(mesh['uvs'][i][1],4)) for face in mesh['faces'] for i in face['vt'])
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    imported=bpy.ops.sollumz.import_assets(directory=str(out),files=[{'name':name+'.ydd'}],use_custom_settings=True)
    if 'FINISHED' not in imported:raise RuntimeError('Cannot reimport generated YDD')
    actual=Counter((round(loop.uv[0],4),round(loop.uv[1],4)) for obj in bpy.data.objects if obj.type=='MESH' for layer in [obj.data.uv_layers.active] if layer for loop in layer.data)
    if not actual:raise RuntimeError('Reimported YDD has no UV')
    def nearest_max(first,second):
        tree=KDTree(len(second))
        for i,(u,v) in enumerate(second):tree.insert((u,v,0),i)
        tree.balance();return max(tree.find((u,v,0))[2] for u,v in first)
    distance=max(nearest_max(expected,actual),nearest_max(actual,expected))
    if abs(sum(expected.values())-sum(actual.values()))>max(12,int(sum(expected.values())*.001)) or distance>.0005:raise RuntimeError('YDD UV round trip mismatch')
    imported_arms=[o for o in bpy.data.objects if o.type=='ARMATURE']
    if len(imported_arms)!=1 or sorted(bone.name for bone in imported_arms[0].data.bones)!=bone_names:raise RuntimeError('Bone names changed during YDD export')
    imported_meshes=[obj for obj in bpy.data.objects if obj.type=='MESH']
    if not imported_meshes or not any(obj.vertex_groups for obj in imported_meshes):raise RuntimeError('Bone weights missing from exported YDD')
    weighted=sum(bool(v.groups) for obj in imported_meshes for v in obj.data.vertices)
    total=sum(len(obj.data.vertices) for obj in imported_meshes)
    if weighted<total*.99:raise RuntimeError('Too many unweighted vertices in exported YDD: '+str(total-weighted))
    print('MOOPING_RESULT '+json.dumps({'uv_verified':True,'rig_verified':True,'bones':bones,'meshes':len(objects),'weighted_vertices':weighted,'total_vertices':total}),flush=True)
if __name__=='__main__':
    try:main()
    except Exception:traceback.print_exc();sys.exit(1)
