# Blender: sample the posed knight into point clouds for the ash site.
# blender -b "knight(b3_6).blend" --python export_points.py -- <out_dir>
# Writes <name>.bin per target + points.json (bbox for de-quantising).
# Layout per target, N points: int16 pos[N*3] | int8 normal[N*3] | uint8 lum[N] | uint8 kind[N]
# kind: 0 armour, 1 cloak, 2 sword, 3 visor glow
import bpy, sys, json, os
import numpy as np

N = 150000
out_dir = sys.argv[sys.argv.index("--") + 1]
os.makedirs(out_dir, exist_ok=True)
rng = np.random.default_rng(7)

depsgraph = bpy.context.evaluated_depsgraph_get()
_img_cache = {}


def base_image(mat):
    if mat is None or not mat.use_nodes:
        return None
    for n in mat.node_tree.nodes:
        if n.type == 'TEX_IMAGE' and n.image and 'BaseColor' in n.image.name:
            return n.image
    return None


def image_lum(img):
    if img.name not in _img_cache:
        w, h = img.size
        px = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)
        _img_cache[img.name] = (0.2126 * px[..., 0] + 0.7152 * px[..., 1] + 0.0722 * px[..., 2])
    return _img_cache[img.name]


def gather():
    """All triangles of the visible knight in world space (Blender Z-up)."""
    tris, normals, uvs, lum_imgs, kinds = [], [], [], [], []
    for ob in bpy.data.objects:
        if ob.type != 'MESH' or ob.name == 'roses':
            continue
        ev = ob.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        mw = np.array(ev.matrix_world)
        nv = len(me.vertices)
        co = np.empty(nv * 3, np.float32); me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
        nt = len(me.loop_triangles)
        vi = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get('vertices', vi)
        li = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get('loops', li)
        mi = np.empty(nt, np.int32); me.loop_triangles.foreach_get('material_index', mi)
        uv_layer = me.uv_layers.active
        uv = np.zeros((len(me.loops), 2), np.float32)
        if uv_layer:
            tmp = np.empty(len(me.loops) * 2, np.float32); uv_layer.data.foreach_get('uv', tmp)
            uv = tmp.reshape(-1, 2)
        t = co[vi.reshape(-1, 3)]
        n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        kind = {'cloak': 1, 'sword': 2, 'eye_plug': 3}.get(ob.name, 0)
        mats = [me.materials[i] if i < len(me.materials) else None for i in range(max(1, len(me.materials)))]
        for m_idx in np.unique(mi):
            sel = mi == m_idx
            img = base_image(mats[m_idx] if m_idx < len(mats) else None)
            tris.append(t[sel]); normals.append(n[sel])
            uvs.append(uv[li.reshape(-1, 3)[sel]])
            lum_imgs.append(img); kinds.append(np.full(sel.sum(), kind, np.uint8))
        ev.to_mesh_clear()
    return tris, normals, uvs, lum_imgs, kinds


def sample(tris, normals, uvs, imgs, kinds, keep=None, count=N, boost=None):
    """Area-weighted surface samples; keep(centroids)->mask filters triangles."""
    allT, allN, allUV, allK, allImg = [], [], [], [], []
    for gi, (t, n, uv, k) in enumerate(zip(tris, normals, uvs, kinds)):
        m = np.ones(len(t), bool) if keep is None else keep(t.mean(1), k)
        allT.append(t[m]); allN.append(n[m]); allUV.append(uv[m]); allK.append(k[m])
        allImg.append(np.full(m.sum(), gi, np.int32))
    T = np.concatenate(allT); Nn = np.concatenate(allN); UV = np.concatenate(allUV)
    K = np.concatenate(allK); G = np.concatenate(allImg)
    area = np.linalg.norm(Nn, axis=1) * 0.5
    w = area.copy()
    if boost is not None:
        w *= boost(T.mean(1), K)
    pick = rng.choice(len(T), count, p=w / w.sum())
    r1 = np.sqrt(rng.random(count)); r2 = rng.random(count)
    a, b, c = 1 - r1, r1 * (1 - r2), r1 * r2
    P = T[pick, 0] * a[:, None] + T[pick, 1] * b[:, None] + T[pick, 2] * c[:, None]
    UVp = UV[pick, 0] * a[:, None] + UV[pick, 1] * b[:, None] + UV[pick, 2] * c[:, None]
    nrm = Nn[pick] / np.maximum(np.linalg.norm(Nn[pick], axis=1, keepdims=True), 1e-9)
    lum = np.full(count, 0.5, np.float32)
    for gi in np.unique(G[pick]):
        img = imgs[gi]
        sel = G[pick] == gi
        if img is None or not img.has_data:
            continue
        L = image_lum(img)
        h, w_ = L.shape
        u = (UVp[sel, 0] % 1.0) * (w_ - 1); v = (UVp[sel, 1] % 1.0) * (h - 1)
        lum[sel] = L[v.astype(int), u.astype(int)]
    # Blender (x, y, z) Z-up, facing -Y  ->  three.js (x, z, -y), facing +Z
    P = np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1)
    nrm = np.stack([nrm[:, 0], nrm[:, 2], -nrm[:, 1]], 1)
    return P.astype(np.float32), nrm.astype(np.float32), lum, K[pick]


def write(name, P, nrm, lum, kind, meta):
    order = rng.permutation(len(P))  # any prefix is a uniform subset (mobile LOD)
    P, nrm, lum, kind = P[order], nrm[order], lum[order], kind[order]
    lo, hi = P.min(0), P.max(0)
    q = np.round((P - lo) / (hi - lo) * 65535 - 32768).astype(np.int16)
    nq = np.round(nrm * 127).astype(np.int8)
    lq = np.round(np.clip(lum, 0, 1) * 255).astype(np.uint8)
    with open(os.path.join(out_dir, name + '.bin'), 'wb') as f:
        f.write(q.tobytes()); f.write(nq.tobytes()); f.write(lq.tobytes()); f.write(kind.astype(np.uint8).tobytes())
    meta[name] = {'min': lo.round(5).tolist(), 'max': hi.round(5).tolist()}
    print(name, len(P), lo, hi)


tris, normals, uvs, imgs, kinds = gather()
meta = {'count': N}
# full knight; the visor and the sword edge get a little extra density
write('knight', *sample(tris, normals, uvs, imgs, kinds,
                        boost=lambda c, k: np.where(k == 3, 2.0, np.where(k == 2, 3.5, 1.0))), meta)
# helmet close-up: head and pauldron tops only (Blender Z above the gorget)
write('helm', *sample(tris, normals, uvs, imgs, kinds,
                      keep=lambda c, k: (c[:, 2] > 1.93) & (k != 2) & (k != 1),
                      boost=lambda c, k: np.where(k == 3, 1.5, 1.0)), meta)
# the sword on its own
write('sword', *sample(tris, normals, uvs, imgs, kinds, keep=lambda c, k: k == 2), meta)
with open(os.path.join(out_dir, 'points.json'), 'w') as f:
    json.dump(meta, f)
print('DONE')
