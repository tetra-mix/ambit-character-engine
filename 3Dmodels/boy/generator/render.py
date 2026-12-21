import bpy as b, math, os, json, struct

b.ops.wm.read_factory_settings(use_empty=True)
s = b.context.scene
s.render.use_persistent_data = False
b.context.preferences.filepaths.save_version = 0
s.render.engine = "CYCLES"
s.cycles.samples = int(os.getenv("SPP", "3"))
s.cycles.use_denoising = False
s.cycles.max_bounces = 3
s.view_settings.view_transform = "Standard"
s.world = b.data.worlds.new("Studio")
s.world.use_nodes = True
s.world.node_tree.nodes["Background"].inputs[1].default_value = 0.65
s.world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
b.ops.object.camera_add(location=(0, -10, 0.15), rotation=(math.pi / 2 - 0.015, 0, 0))
s.camera = b.context.object
s.camera.data.type = "ORTHO"
s.camera.data.ortho_scale = 9.42
s.render.resolution_y = int(os.getenv("SIZE", "360"))
s.render.resolution_x = 4 * s.render.resolution_y
for x, y, z, p in [
    (-5, -7, 10, 430),
    (3, -9, 2, 315),
    (0, 6, 9, 650),
    (-1, -7, -2, 185),
]:
    b.ops.object.light_add(type="AREA", location=(x, y, z))
    o = b.context.object
    o.rotation_euler = (-o.location).to_track_quat("-Z", "Y").to_euler()
    o.data.energy = p
    o.data.size = 9
    o.data.color = (1, 0.975, 0.965) if z > 0 else (1, 0.89, 0.86)
b.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -1.012))
floor = b.context.object
floor.visible_diffuse = False
floor.visible_shadow = False
white = b.data.materials.new("Paper")
white.use_nodes = True
nodes = white.node_tree.nodes
links = white.node_tree.links
ao = nodes.new("ShaderNodeAmbientOcclusion")
ao.inputs["Distance"].default_value = 0.40
ao.samples = 8
shadow = nodes.new("ShaderNodeMixRGB")
shadow.inputs[1].default_value = (0.39, 0.25, 0.17, 1)
shadow.inputs[2].default_value = (1, 1, 1, 1)
paper = nodes.new("ShaderNodeEmission")
links.new(ao.outputs["AO"], shadow.inputs[0])
links.new(shadow.outputs[0], paper.inputs[0])
links.new(paper.outputs[0], nodes["Material Output"].inputs[0])
floor.data.materials.append(white)
world = s.world.node_tree
ray = world.nodes.new("ShaderNodeLightPath")
boost = world.nodes.new("ShaderNodeMath")
boost.operation = "ADD"
boost.inputs[1].default_value = 0.62
world.links.new(ray.outputs[0], boost.inputs[0])
world.links.new(boost.outputs[0], world.nodes["Background"].inputs[1])
name = "boy"
b.ops.object.select_all(action="DESELECT")
b.ops.import_scene.gltf(filepath=os.path.abspath(name + "/model.glb"))
obs = list(b.context.selected_objects)
floor.location.z = (
    min(
        (o.matrix_world @ v.co).z
        for o in obs
        if o.type == "MESH"
        for v in o.data.vertices
    )
    - 0.006
)
eyes = [
    o.data.shape_keys.key_blocks["Blink"]
    for o in obs
    if o.type == "MESH" and o.data.shape_keys
]
for frame, expected in [(1, 0), (32, 1), (40, 0)]:
    s.frame_set(frame)
    assert len(eyes) == 4 and all(abs(k.value - expected) < 0.01 for k in eyes)
s.frame_set(32 if os.getenv("BLINK") else 1)
s.frame_end = 60
for o in obs:
    if o.type != "MESH":
        continue
    o.parent = None
    if o.name.startswith(("Eye.", "Glint.", "blush")):
        o.visible_shadow = False
    o.active_material.node_tree.nodes["Principled BSDF"].inputs[
        "Specular IOR Level"
    ].default_value = 0.02
    if o.name == "hair":
        mat = o.active_material.node_tree.nodes["Principled BSDF"]
        mat.inputs["Specular IOR Level"].default_value = 0.36
    for f in o.data.polygons:
        f.use_smooth = True

if os.getenv("EDIT") or os.getenv("FRONT"):
    s.camera.data.ortho_scale = 2.72
    s.render.resolution_x = s.render.resolution_y
    if os.getenv("EDIT"):
        s.render.resolution_x = s.render.resolution_y = 1024
        s.cycles.samples = 64
        # Use the GLB palette in Blender's solid viewport, including materials with vertex colors.
        with open("boy/model.glb", "rb") as file:
            file.seek(12)
            size, _ = struct.unpack("<II", file.read(8))
            gltf = json.loads(file.read(size))
        colors = {
            m["name"]: m["pbrMetallicRoughness"]["baseColorFactor"]
            for m in gltf["materials"]
        }
        for o in obs:
            if o.type == "MESH":
                o.color = colors[o.active_material.name]
        b.ops.object.select_all(action="DESELECT")
        b.context.view_layer.objects.active = b.data.objects["face"]
        for area in b.context.screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.shading.color_type = "OBJECT"
                space.region_3d.view_perspective = "CAMERA"
                space.overlay.show_floor = False
                space.overlay.show_extras = False
                space.overlay.show_axis_x = False
                space.overlay.show_axis_y = False
                space.overlay.show_cursor = False
        b.ops.wm.save_as_mainfile(
            filepath=os.path.abspath("boy/SoftBoy.blend"), compress=True
        )
    else:
        s.render.filepath = os.path.abspath("boy/front.png")
        b.ops.render.render(write_still=True)
else:
    angles = [90, 135, 180] if os.getenv("BACK") else [0, 42, 82]
    if os.getenv("REVERSE"):
        angles = [-36, -85, -134]
    for o in obs:
        if o.type != "MESH":
            continue
        for i, angle in enumerate(angles):
            a = o if i == 0 else o.copy()
            if i:
                s.collection.objects.link(a)
            a.location.x = (i - 1) * (s.camera.data.ortho_scale / 3)
            a.rotation_mode = "XYZ"
            a.rotation_euler.z = math.radians(angle)
    output = (
        "blink"
        if os.getenv("BLINK")
        else (
            "back"
            if os.getenv("BACK")
            else "reverse" if os.getenv("REVERSE") else "preview"
        )
    )
    s.render.filepath = os.path.abspath(f"boy/{output}.png")
    b.ops.render.render(write_still=True)
