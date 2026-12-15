"""Import a native YDD and expose face-corner UV coordinates for the editor."""
import json
import os
import sys
from pathlib import Path

import bpy

sys.path.insert(0, os.environ["MOOPING_SOLLUMZ_PARENT"])
sys.path.insert(0, os.environ["MOOPING_PYTHON_PACKAGES"])
import Sollumz


def main():
    input_path = Path(sys.argv[-2])
    output_path = Path(sys.argv[-1])
    bpy.ops.preferences.addon_enable(module="Sollumz")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    result = bpy.ops.sollumz.import_assets(
        directory=str(input_path.parent), files=[{"name": input_path.name}],
        use_custom_settings=True,
    )
    if "FINISHED" not in result:
        raise RuntimeError("Sollumz could not import YDD")

    positions, uvs, faces = [], [], []
    vertex_map = {}
    mesh_objects = sorted((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: o.name)
    for obj in mesh_objects:
        mesh = obj.data
        mesh.calc_loop_triangles()
        layer = mesh.uv_layers.active
        for tri in mesh.loop_triangles:
            v_indices, uv_indices = [], []
            for vertex_index, loop_index in zip(tri.vertices, tri.loops):
                key = (obj.name, vertex_index)
                if key not in vertex_map:
                    vertex_map[key] = len(positions)
                    world = obj.matrix_world @ mesh.vertices[vertex_index].co
                    positions.append([float(c) for c in world])
                v_indices.append(vertex_map[key])
                if layer is not None:
                    uv_indices.append(len(uvs))
                    uvs.append([float(c) for c in layer.data[loop_index].uv])
            faces.append({
                "v": v_indices, "vt": uv_indices if layer is not None else None,
                "material": mesh.materials[mesh.polygons[tri.polygon_index].material_index].name if mesh.materials and mesh.materials[mesh.polygons[tri.polygon_index].material_index] else "",
                "sourceRef": {"object": obj.name, "loops": [int(x) for x in tri.loops]},
            })
    if not faces:
        raise RuntimeError("YDD contains no editable mesh faces")
    result = {
        "name": input_path.stem, "positions": positions, "uvs": uvs,
        "faces": faces, "source": "", "sourceName": input_path.name,
        "assetType": "ydd", "meshCount": len(mesh_objects),
    }
    output_path.write_text(json.dumps(result), encoding="utf-8")
    print("MOOPING_IMPORT " + json.dumps({"meshes": len(mesh_objects), "faces": len(faces)}))


if __name__ == "__main__":
    main()
