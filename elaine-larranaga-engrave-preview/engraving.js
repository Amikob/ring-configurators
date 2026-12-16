// Page-local logo engraving on the INSIDE of the shank (bottom centre, opposite the centre stone).
// Pinned WebGI 0.22.0 has no engraving plugin, so the logo is a thin curved patch that hugs the inner
// surface of the band, cut out of the logo artwork (alpha test) and shaded as a darker, matte version of
// the current shank gold, which reads as a recessed laser engraving. It is a child of the shank mesh, so
// it follows the rest pose and is replaced automatically with every ring change.
const ENGRAVING = 'logoEngraving';

const textures = new Map();
function logoTexture(W, url) {
  if (!textures.has(url)) textures.set(url, (async () => {
    const svg = await (await fetch(url)).text();
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await img.decode();
    const aspect = img.naturalWidth / img.naturalHeight || 1;
    const h = aspect > 4 ? 200 : 1024, w = Math.round(h * aspect), pad = Math.round(h * 0.04);
    const canvas = document.createElement('canvas');
    canvas.width = w + pad * 2; canvas.height = h + pad * 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Logo artwork drawn white: white = engraved, black = untouched gold.
    const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
    const t = tmp.getContext('2d'); t.drawImage(img, 0, 0, w, h);
    t.globalCompositeOperation = 'source-in'; t.fillStyle = '#fff'; t.fillRect(0, 0, w, h);
    ctx.drawImage(tmp, pad, pad);
    const texture = new W.CanvasTexture(canvas);
    texture.anisotropy = 8;
    return { texture, aspect: canvas.width / canvas.height };
  })());
  return textures.get(url);
}

function shankMesh(root) {
  let best = null;
  root.traverse(m => {
    if (!m.isMesh || !m.geometry?.attributes?.position || m.userData?.[ENGRAVING] || m.material?.isDiamondMaterial) return;
    if (!/metal\s*0?1/i.test(m.material?.name || '')) return;
    if (!best || m.geometry.attributes.position.count > best.geometry.attributes.position.count) best = m;
  });
  return best;
}
function headCentre(W, root, shank) {
  const box = new W.Box3();
  root.traverse(m => { if (m.isMesh && m !== shank && m.visible && (m.material?.isDiamondMaterial || /metal\s*0?2/i.test(m.material?.name || ''))) box.expandByObject(m); });
  return box.isEmpty() ? null : shank.worldToLocal(box.getCenter(new W.Vector3()));
}

// Inner bottom of the band, in the shank mesh's own coordinates.
function measure(W, shank, head) {
  const geometry = shank.geometry; geometry.computeBoundingBox();
  const bb = geometry.boundingBox, size = bb.getSize(new W.Vector3()), centre = bb.getCenter(new W.Vector3());
  const axes = ['x', 'y', 'z'];
  const axis = axes.reduce((a, b) => size[a] <= size[b] ? a : b); // finger axis = thinnest extent
  const others = axes.filter(a => a !== axis);
  const upAxis = others.reduce((a, b) => Math.abs(head[a] - centre[a]) >= Math.abs(head[b] - centre[b]) ? a : b);
  const sideAxis = others.find(a => a !== upAxis);
  const up = new W.Vector3(); up[upAxis] = Math.sign(head[upAxis] - centre[upAxis]) || 1;
  const side = new W.Vector3(); side[sideAxis] = 1;
  const along = new W.Vector3(); along[axis] = 1;
  // Ray in local space against the mesh triangles (no transforms involved).
  const probe = new W.Mesh(geometry, new W.MeshBasicMaterial({ side: W.DoubleSide }));
  const ray = new W.Raycaster();
  const cast = (origin, dir) => { ray.set(origin, dir); const hit = ray.intersectObject(probe, false)[0]; return hit ? hit.distance : null; };
  const start = centre.clone(); start[sideAxis] = (bb.min[sideAxis] + bb.max[sideAxis]) / 2;
  const down = up.clone().negate();
  // Parts of the shank layer can reach past the band (galleries, bridges), so the bounding-box middle is not
  // always on the band: find the axial range where both inner side walls are hit and use its middle.
  const walls = [];
  for (let i = 0; i <= 40; i++) {
    const o = start.clone(); o[axis] = bb.min[axis] + size[axis] * i / 40;
    const l = cast(o, side.clone().negate()), r = cast(o, side);
    if (l != null && r != null) walls.push(o[axis]);
  }
  if (!walls.length) throw new Error('engraving: no inner wall');
  start[axis] = (Math.min(...walls) + Math.max(...walls)) / 2;
  const dLeft = cast(start, side.clone().negate()), dRight = cast(start, side);
  if (dLeft == null || dRight == null) throw new Error('engraving: no inner wall');
  const loop = start.clone().addScaledVector(side, (dRight - dLeft) / 2);
  const radius = (dLeft + dRight) / 2;
  const dBottom = cast(loop, down);
  if (dBottom == null) throw new Error('engraving: no inner bottom');
  // Band width at the bottom: axial range where the inner surface is still there (close to the bottom distance).
  const span = size[axis], samples = 61, hits = [];
  for (let i = 0; i < samples; i++) {
    const o = loop.clone(); o[axis] = bb.min[axis] + span * i / (samples - 1);
    const d = cast(o, down);
    if (d != null && Math.abs(d - dBottom) < radius * 0.08) hits.push(o[axis]);
  }
  const lo = Math.min(...hits), hi = Math.max(...hits);
  const mid = loop.clone(); mid[axis] = (lo + hi) / 2;
  const dMid = cast(mid, down) ?? dBottom;
  // Circle through both side walls and the bottom: the start point is not necessarily the ring centre.
  const fit = (dMid * dMid + radius * radius) / (2 * dMid);
  mid.addScaledVector(down, dMid - fit);
  // The source files do not share one local orientation, so fix the reading direction in scene space
  // (the ring is still in its upright pose here): the logo's top always faces the same side of the ring.
  shank.updateWorldMatrix(true, false);
  const worldAlong = along.clone().transformDirection(shank.matrixWorld);
  const key = ['x', 'y', 'z'].reduce((a, b) => Math.abs(worldAlong[a]) >= Math.abs(worldAlong[b]) ? a : b);
  if (worldAlong[key] < 0) along.negate();
  return { centre: mid, up, side, along, radius: fit, width: hi - lo };
}

function patchGeometry(W, m, arc, height) {
  // Cylindrical strip of the inner radius (slightly inside so it never z-fights), centred on the bottom.
  const r = m.radius * 0.996, theta = arc / r, seg = Math.max(24, Math.ceil(theta * 120)), rows = 2;
  const positions = [], uvs = [], normals = [], index = [];
  // Reading direction for someone looking from the ring centre at the inner bottom: right = along x inward normal.
  const right = new W.Vector3().crossVectors(m.along, m.up);
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) {
    const a = -theta / 2 + theta * i / seg, v = (j / rows - 0.5) * height;
    const dir = m.up.clone().multiplyScalar(-Math.cos(a)).addScaledVector(right, Math.sin(a));
    const p = m.centre.clone().addScaledVector(dir, r).addScaledVector(m.along, v);
    positions.push(p.x, p.y, p.z);
    const n = dir.clone().negate(); normals.push(n.x, n.y, n.z);
    uvs.push(i / seg, j / rows);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) {
    const a = j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
    index.push(a, c, b, b, c, d);
  }
  const g = new W.BufferGeometry();
  g.setAttribute('position', new W.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new W.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new W.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

function engravedMaterial(source, texture, previous) {
  const material = source.clone();
  material.name = 'Logo engraving';
  material.alphaMap = texture; material.alphaTest = 0.5; material.transparent = false;
  material.side = 2; // DoubleSide: the patch is seen from the ring centre
  if (material.color) material.color.multiplyScalar(0.3);
  if ('roughness' in material) material.roughness = Math.min(1, Math.max(0.7, material.roughness || 0));
  if ('clearcoat' in material) material.clearcoat = 0;
  material.polygonOffset = true; material.polygonOffsetFactor = -2; material.polygonOffsetUnits = -2;
  material.userData = { ...(material.userData || {}), [ENGRAVING]: source.uuid + ':' + (source.color?.getHexString?.() || '') };
  material.needsUpdate = true;
  previous?.dispose?.();
  return material;
}

// Call after every ring or gold change. heightOfBand = logo height as a fraction of the band width at the bottom.
export async function applyEngraving(viewer, { url, heightOfBand = 0.55, maxArcOfBand = 3 } = {}) {
  const W = window, root = viewer.scene.modelObject;
  const shank = shankMesh(root);
  if (!shank) return false;
  const { texture, aspect } = await logoTexture(W, url);
  let patch = shank.children.find(c => c.userData?.[ENGRAVING]);
  if (!patch) {
    const head = headCentre(W, root, shank);
    if (!head) return false;
    const m = measure(W, shank, head);
    let height = m.width * heightOfBand, arc = height * aspect;
    if (arc > m.width * maxArcOfBand) { arc = m.width * maxArcOfBand; height = arc / aspect; }
    patch = new W.Mesh(patchGeometry(W, m, arc, height), engravedMaterial(shank.material, texture));
    patch.name = 'Logo engraving';
    patch.userData = { [ENGRAVING]: true, bboxVisible: false, engraving: { radius: m.radius, width: m.width, arc, height }, measure: m };
    patch.castShadow = false; patch.receiveShadow = true;
    shank.add(patch);
  } else {
    const key = shank.material.uuid + ':' + (shank.material.color?.getHexString?.() || '');
    if (patch.material.userData?.[ENGRAVING] !== key) patch.material = engravedMaterial(shank.material, texture, patch.material);
  }
  patch.visible = shank.visible;
  viewer.setDirty?.();
  return patch.userData.engraving;
}

// Call after the rest pose is applied: when the ring lies on the floor the logo must read upright to someone
// looking down into the ring, whichever side the stable pose puts on top. Rotates the patch 180 degrees if needed.
export function orientEngraving(viewer) {
  const W = window, shank = shankMesh(viewer.scene.modelObject);
  const patch = shank?.children.find(c => c.userData?.[ENGRAVING]);
  const m = patch?.userData.measure;
  if (!m) return false;
  shank.updateWorldMatrix(true, false);
  const worldAlong = m.along.clone().transformDirection(shank.matrixWorld);
  if (worldAlong.y >= 0) return false;
  m.along.negate();
  const { arc, height } = patch.userData.engraving;
  const old = patch.geometry; patch.geometry = patchGeometry(W, m, arc, height); old.dispose();
  viewer.setDirty?.();
  return true;
}
