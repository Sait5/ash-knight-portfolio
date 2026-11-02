import bpy
for o in bpy.data.objects:
    extra = ""
    if o.type == 'MESH':
        extra = f"verts={len(o.data.vertices)} polys={len(o.data.polygons)} mats={[m.name for m in o.data.materials if m]}"
    print("OBJ", o.name, o.type, "parent=", o.parent.name if o.parent else None, "dims=", tuple(round(d,2) for d in o.dimensions), "loc=", tuple(round(v,2) for v in o.matrix_world.translation), extra, "hide=", o.hide_render)
for img in bpy.data.images:
    print("IMG", img.name, img.size[:], img.filepath)
