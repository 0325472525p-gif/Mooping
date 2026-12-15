"""Headless Sollumz export. Called only by the local API after input validation."""
import base64
import io
import json
import os
import sys
import traceback
from collections import Counter
from pathlib import Path

import bpy

addon_parent = Path(os.environ["MOOPING_SOLLUMZ_PARENT"])
packages = Path(os.environ["MOOPING_PYTHON_PACKAGES"])
sys.path.insert(0, str(addon_parent))
sys.path.insert(0, str(packages))

from PIL import Image
from szio import VPath
from szio.gta5 import try_load_asset

import Sollumz
from Sollumz.ydr.shader_materials import create_shader
from Sollumz.sollumz_properties import SollumType
from Sollumz.tools.blenderhelper import create_empty_object


def rig_signature():
    armatures = sorted(
        (tuple(sorted(b.name for b in obj.data.bones))
         for obj in bpy.data.objects if obj.type == "ARMATURE")
    )
    meshes = []
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        groups = {group.index: group.name for group in obj.vertex_groups}
        if not groups:
            continue
        weights = sorted(
            tuple(sorted((groups[g.group], round(g.weight, 4)) for g in vertex.groups))
            for vertex in obj.data.vertices
        )
        meshes.append((tuple(sorted(groups.values())), tuple(weights)))
    return armatures, sorted(meshes)


def rig_equivalent(before, after):
    if before[0] != after[0] or len(before[1]) != len(after[1]):
        return False
    for (before_groups, before_weights), (after_groups, after_weights) in zip(before[1], after[1]):
        if before_groups != after_groups:
            return False
        original = Counter(before_weights)
        exported = Counter(after_weights)
        if set(original) != set(exported):
            return False
        difference = sum(abs(original[key] - exported[key]) for key in original)
        if difference > max(16, int(len(before_weights) * 0.005)):
            return False
    return True


def main():
    source_path = Path(sys.argv[-2])
    output_dir = Path(sys.argv[-1])
    output_dir.mkdir(parents=True, exist_ok=True)
    data = json.loads(source_path.read_text(encoding="utf-8"))
    mesh = data["mesh"]
    name = data["name"]
    texture_data = data.get("texture")
    source_ydd = data.get("sourceYdd")

    bpy.ops.preferences.addon_enable(module="Sollumz")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    uv_coords = mesh["uvs"]
    if source_ydd:
        original = source_path.parent / (name + ".ydd")
        original.write_bytes(base64.b64decode(source_ydd, validate=True))
        imported = bpy.ops.sollumz.import_assets(
            directory=str(original.parent), files=[{"name": original.name}],
            use_custom_settings=True,
        )
        if "FINISHED" not in imported:
            raise RuntimeError("Could not load original YDD")
        objects = {o.name: o for o in bpy.data.objects if o.type == "MESH"}
        for face in mesh["faces"]:
            ref = face.get("sourceRef")
            if not ref or ref["object"] not in objects:
                raise RuntimeError(f"YDD face mapping no longer matches source: {ref}; objects={list(objects)}")
            target = objects[ref["object"]].data
            layer = target.uv_layers.active
            if layer is None:
                layer = target.uv_layers.new(name="UVMap 0")
            for index, loop_index in zip(face["vt"], ref["loops"]):
                layer.data[loop_index].uv = uv_coords[index]
        dictionaries = [o for o in bpy.data.objects if o.sollum_type == SollumType.DRAWABLE_DICTIONARY]
        if len(dictionaries) != 1:
            raise RuntimeError("Expected one drawable dictionary in source YDD")
        dictionaries[0].name = name
        original_rig = rig_signature()
        material = None
    else:
        vertices = mesh["positions"]
        faces = [face["v"] for face in mesh["faces"]]
        blender_mesh = bpy.data.meshes.new(name + "_mesh")
        blender_mesh.from_pydata(vertices, [], faces)
        blender_mesh.update()
        uv_layer = blender_mesh.uv_layers.new(name="UVMap 0")
        for polygon, face in zip(blender_mesh.polygons, mesh["faces"]):
            for corner, loop_index in enumerate(polygon.loop_indices):
                uv_layer.data[loop_index].uv = uv_coords[face["vt"][corner]]
        blender_mesh.color_attributes.new(name="Color 1", type="BYTE_COLOR", domain="CORNER")
        obj = bpy.data.objects.new(name, blender_mesh)
        bpy.context.collection.objects.link(obj)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        material = create_shader("default.sps")
        blender_mesh.materials.append(material)

    texture_name = name + "_diffuse"
    if True:
        image_bytes = base64.b64decode(texture_data.split(",", 1)[1], validate=True) if texture_data else None
        png_path = output_dir / (texture_name + ".png")
        dds_path = output_dir / (texture_name + ".dds")
        if image_bytes:
            with Image.open(io.BytesIO(image_bytes)) as image:
                rgba = image.convert("RGBA")
        else:
            rgba = Image.new("RGBA", (1024, 1024), (255, 255, 255, 255))
        rgba.save(png_path)
        rgba.save(dds_path, pixel_format="DXT5")
        image = bpy.data.images.load(str(dds_path))
        image.name = texture_name
        materials = [material] if material else [m for o in objects.values() for m in o.data.materials if m]
        diffuse_nodes = [n for m in materials if m.node_tree for n in m.node_tree.nodes if n.name == "DiffuseSampler"]
        if not diffuse_nodes:
            raise RuntimeError("No supported DiffuseSampler found in source materials")
        for diffuse in diffuse_nodes:
            diffuse.image = image
        txd = bpy.context.scene.sz_txds.new_texture_dictionary(name)
        txd.new_texture(image)

    if not source_ydd:
        result = bpy.ops.sollumz.converttodrawable()
        if "FINISHED" not in result:
            raise RuntimeError("Sollumz drawable conversion failed")
        drawable = next(o for o in bpy.data.objects if o.sollum_type == SollumType.DRAWABLE)
        dictionary = create_empty_object(SollumType.DRAWABLE_DICTIONARY)
        dictionary.name = name
        drawable.parent = dictionary

    result = bpy.ops.sollumz.export_assets(
        directory=str(output_dir), direct_export=True, use_custom_settings=True,
        target_formats={"NATIVE"}, target_versions={"GEN8"},
        limit_to_selected=False, export_ytds=True,
    )
    if "FINISHED" not in result:
        raise RuntimeError("Sollumz binary export failed")

    expected = [output_dir / (name + ".ydd")]
    expected.append(output_dir / (name + ".ytd"))
    for file in expected:
        if not file.is_file() or file.stat().st_size < 128:
            raise RuntimeError("Expected binary file missing or too small: " + file.name)
        asset = try_load_asset(VPath(str(file)))
        if asset is None:
            raise RuntimeError("Could not reimport " + file.name)
        if file.suffix == ".ytd" and not asset.textures:
            raise RuntimeError("Reimported YTD contains no textures")

    expected_uv = Counter(
        (round(uv_coords[index][0], 4), round(uv_coords[index][1], 4))
        for face in mesh["faces"] for index in face["vt"]
    )
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    result = bpy.ops.sollumz.import_assets(
        directory=str(output_dir), files=[{"name": name + ".ydd"}],
        use_custom_settings=True,
    )
    if "FINISHED" not in result:
        raise RuntimeError("Blender could not reimport exported YDD")
    imported_uv = Counter(
        (round(loop.uv[0], 4), round(loop.uv[1], 4))
        for obj in bpy.data.objects if obj.type == "MESH"
        for layer in [obj.data.uv_layers.active] if layer is not None
        for loop in layer.data
    )
    if imported_uv != expected_uv:
        raise RuntimeError("YDD UV round trip mismatch")
    if source_ydd and not rig_equivalent(original_rig, rig_signature()):
        raise RuntimeError("YDD skeleton or vertex weights changed during round trip")

    print("MOOPING_RESULT " + json.dumps({"files": [p.name for p in expected], "verified": True, "uv_verified": True, "rig_verified": bool(source_ydd)}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
