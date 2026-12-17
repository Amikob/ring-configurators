// Logo engraving on the INSIDE of the shank (bottom centre, opposite the centre stone). Shared code, but only
// pages that import it and call applyEngraving() get an engraving; nothing here runs on its own.
// Pinned WebGI 0.22.0 has no engraving plugin, so the logo is a thin curved patch that hugs the inner surface
// of the band, cut out of the logo artwork (alpha test) and shaded as a darker, matte version of the current
// shank gold, which reads as a recessed laser engraving. It is a child of the shank mesh, so it follows the
// rest pose and is replaced automatically with every ring change. Sizes are relative to the band width
// measured at the bottom of each loaded ring, so it always stays inside the band.
const ENGRAVING = 'logoEngraving';
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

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

function visible(node) { for (let n = node; n; n = n.parent) if (n.visible === false) return false; return true; }
// Meshes of the shank layer (the page's "shank / ring / band gold" material), largest first.
function shankMeshes(W, root, shank) {
  // Patterns are the page's shank-gold variation ids (material names; may be a pattern such as "Metal 0[124]").
  const tests = [].concat(typeof shank === 'function' ? shank() : shank).filter(Boolean).map(p => /[\[\]|*+?]/.test(p)
    ? (n => new RegExp('^(' + p + ')$', 'i').test(String(n || '').trim())) : (n => norm(n) === norm(p)));
  // Group the visible metal meshes by material, then keep the groups that are shaped like a band (two large,
  // similar extents around the finger). Some files have the gold controls labelled the other way round, so the
  // page's shank layer is preferred only when it really is band-shaped.
  const byName = new Map();
  root.traverse(m => {
    if (!m.isMesh || !m.geometry?.attributes?.position || m.userData?.[ENGRAVING] || Array.isArray(m.material)) return;
    if (m.material?.isDiamondMaterial || /ground/i.test(m.name + ' ' + (m.material?.name || '')) || !visible(m)) return;
    const key = String(m.material?.name || '');
    if (!byName.has(key)) byName.set(key, { name: key, meshes: [], box: new W.Box3() });
    const g = byName.get(key); g.meshes.push(m); g.box.expandByObject(m);
  });
  const groups = [...byName.values()].map(g => { const v = g.box.getSize(new W.Vector3()), e = [v.x, v.y, v.z].sort((a, b) => b - a); return { ...g, e }; });
  if (!groups.length) return [];
  const big = Math.max(...groups.map(g => g.e[0]));
  let bandLike = groups.filter(g => g.e[1] >= big * 0.75 && g.e[1] >= g.e[0] * 0.8);
  // Shank and head cast as one mesh (tall head, e.g. ND801, Orianna): the band is slightly less square overall.
  if (!bandLike.length) bandLike = groups.filter(g => g.e[1] >= big * 0.75 && g.e[1] >= g.e[0] * 0.7);
  const wanted = bandLike.filter(g => tests.some(t => t(g.name)));
  // The page's own shank layer, if band-like at the looser 0.7 ratio (bn635: split shank Metal 03 = 0.797, pave Metal 01 passed 0.8).
  if (!wanted.length) wanted.push(...groups.filter(g => tests.some(t => t(g.name)) && g.e[1] >= big * 0.75 && g.e[1] >= g.e[0] * 0.7));
  const pick = wanted.length ? wanted : bandLike.sort((a, b) => b.e[0] * b.e[1] - a.e[0] * a.e[1]).slice(0, 1);
  return pick.flatMap(g => g.meshes).sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count);
}
function headCentre(W, root, frame, shanks) {
  // Centre stone = the visible diamond with the largest SMALLEST dimension (a pave row in one mesh is long but thin).
  let best = null, bestSize = 0;
  root.traverse(m => {
    if (!m.isMesh || !m.material?.isDiamondMaterial || !visible(m)) return;
    const v = new W.Box3().setFromObject(m).getSize(new W.Vector3()), s = Math.min(v.x, v.y, v.z);
    if (s > bestSize) { best = m; bestSize = s; }
  });
  const box = new W.Box3();
  if (best) box.setFromObject(best);
  else root.traverse(m => { if (m.isMesh && !shanks.includes(m) && visible(m) && !m.userData?.[ENGRAVING] && !/ground/i.test(m.name)) box.expandByObject(m); });
  return box.isEmpty() ? null : frame.worldToLocal(box.getCenter(new W.Vector3()));
}

// Primary: inner side walls + bottom seen from inside the finger hole (circle through the three).
function measureFromInside(W, frame, shanks, head) {
  frame.updateWorldMatrix(true, false);
  const inv = frame.matrixWorld.clone().invert();
  const probes = shanks.map(m => {
    m.updateWorldMatrix(true, false);
    const p = new W.Mesh(m.geometry, new W.MeshBasicMaterial({ side: W.DoubleSide }));
    p.matrixAutoUpdate = false; p.matrix.multiplyMatrices(inv, m.matrixWorld); p.matrixWorld.copy(p.matrix);
    return p;
  });
  const bb = new W.Box3();
  for (const p of probes) { p.geometry.computeBoundingBox(); bb.union(p.geometry.boundingBox.clone().applyMatrix4(p.matrixWorld)); }
  const size = bb.getSize(new W.Vector3()), centre = bb.getCenter(new W.Vector3());
  const axes = ['x', 'y', 'z'];
  const axis = axes.reduce((a, b) => size[a] <= size[b] ? a : b);
  const others = axes.filter(a => a !== axis);
  const upAxis = others.reduce((a, b) => Math.abs(head[a] - centre[a]) >= Math.abs(head[b] - centre[b]) ? a : b);
  const sideAxis = others.find(a => a !== upAxis);
  const up = new W.Vector3(); up[upAxis] = Math.sign(head[upAxis] - centre[upAxis]) || 1;
  const side = new W.Vector3(); side[sideAxis] = 1;
  const along = new W.Vector3(); along[axis] = 1;
  const down = up.clone().negate();
  const ray = new W.Raycaster();
  const cast = (o, d) => { ray.set(o, d); const h = ray.intersectObjects(probes, false)[0]; return h ? h.distance : null; };
  const start = centre.clone(); start[sideAxis] = head[sideAxis];
  const walls = [];
  for (let i = 0; i <= 40; i++) {
    const o = start.clone(); o[axis] = bb.min[axis] + size[axis] * i / 40;
    if (cast(o, side.clone().negate()) != null && cast(o, side) != null && cast(o, down) != null) walls.push(o[axis]);
  }
  if (!walls.length) throw new Error('engraving: no inner wall');
  // Bottom band cluster: axial positions whose inner bottom is close to the deepest-common bottom distance.
  const bottoms = walls.map(ax => { const o = start.clone(); o[axis] = ax; return [ax, cast(o, down)]; });
  const ds = bottoms.map(b => b[1]).sort((a, b) => a - b), dRef = ds[Math.floor(ds.length * 0.9)];
  const band = bottoms.filter(([, d]) => Math.abs(d - dRef) < Math.max(0.25, size[sideAxis] * 0.012));
  const bandMid = (Math.min(...band.map(b => b[0])) + Math.max(...band.map(b => b[0]))) / 2;
  // Use the sampled axial position nearest the band middle (a band built from two rows can have a seam there).
  start[axis] = band.map(b => b[0]).reduce((x, y) => Math.abs(y - bandMid) < Math.abs(x - bandMid) ? y : x);
  const dLeft = cast(start, side.clone().negate()), dRight = cast(start, side);
  if (dLeft == null || dRight == null) throw new Error('engraving: no inner wall at band');
  const loop = start.clone().addScaledVector(side, (dRight - dLeft) / 2), half = (dLeft + dRight) / 2;
  const d0 = cast(loop, down);
  if (d0 == null) throw new Error('engraving: no inner bottom');
  const radius0 = (d0 * d0 + half * half) / (2 * d0);
  const ringCentre = loop.clone().addScaledVector(down, d0 - radius0);
  const dBottom = cast(ringCentre, down) ?? radius0, hits = [];
  for (let i = 0; i <= 80; i++) {
    const o = ringCentre.clone(); o[axis] = bb.min[axis] + size[axis] * i / 80;
    const d = cast(o, down); if (d != null && Math.abs(d - dBottom) < radius0 * 0.05) hits.push(o[axis]);
  }
  const lo = Math.min(...hits), hi = Math.max(...hits);
  const mid = ringCentre.clone(); mid[axis] = (lo + hi) / 2;
  let radius = cast(mid, down) ?? dBottom;
  if (Math.abs(radius - dBottom) > dBottom * 0.03) radius = dBottom; // seam in the middle: use the sampled row
  // Domed (comfort-fit) inside: the surface at the band middle is nearer than the sampled row; never sit behind it.
  const hitMid = cast(mid, down);
  let domed = false;
  if (hitMid != null && hitMid < radius * 0.99 && hitMid > radius * 0.85) { radius = hitMid; domed = true; }
  const ratio = radius / size[sideAxis];
  if (!(ratio > 0.3 && ratio < 0.56) || !(hi > lo)) throw new Error('engraving: implausible inner circle ' + ratio.toFixed(2));
  const worldAlong = along.clone().transformDirection(frame.matrixWorld);
  const key = ['x', 'y', 'z'].reduce((a, b) => Math.abs(worldAlong[a]) >= Math.abs(worldAlong[b]) ? a : b);
  if (worldAlong[key] < 0) along.negate();
  return { centre: mid, up, side, along, radius, width: hi - lo, mark: null, method: 'inside', domed };
}
function measure(W, frame, shanks, head, avoidMarks) {
  let m;
  try { m = measureFromInside(W, frame, shanks, head); } catch (error) { console.debug('engraving: inside measure failed, measuring from below', error.message); m = measureFromBelow(W, frame, shanks, head, false); }
  if (avoidMarks) avoidMark(W, frame, shanks, m);
  return m;
}
// A hidden maker mark is a shallow recess in the inner surface: find it and move the logo to the opposite side.
function avoidMark(W, frame, shanks, m) {
  const inv = frame.matrixWorld.clone().invert();
  const probes = shanks.map(s => { const p = new W.Mesh(s.geometry, new W.MeshBasicMaterial({ side: W.DoubleSide })); p.matrixAutoUpdate = false; p.matrix.multiplyMatrices(inv, s.matrixWorld); p.matrixWorld.copy(p.matrix); return p; });
  const ray = new W.Raycaster();
  const cast = (o, d) => { ray.set(o, d); const h = ray.intersectObjects(probes, false)[0]; return h ? h.distance : null; };
  const centre = m.centre.clone().addScaledVector(m.up, 0); // m.centre is the circle centre
  const right = new W.Vector3().crossVectors(m.along, m.up);
  const dirAt = a => m.up.clone().multiplyScalar(-Math.cos(a)).addScaledVector(right, Math.sin(a));
  const n = 720, dist = [];
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n; let deepest = 0;
    for (const f of [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]) { const o = centre.clone().addScaledVector(m.along, m.width * f); const d = cast(o, dirAt(a)); if (d != null && d > deepest) deepest = d; }
    dist.push(deepest);
  }
  const sorted = dist.filter(Boolean).sort((a, b) => a - b), median = sorted[sorted.length >> 1];
  const deep = dist.map((d, i) => [d - median, i]).filter(([e]) => e > 0.04 && e < 0.6);
  m.markScan = { median: +median.toFixed(3), deepSamples: deep.length };
  if (!deep.length || deep.length > n * 0.1) return;
  let sx = 0, sy = 0; for (const [, i] of deep) { sx += Math.cos(2 * Math.PI * i / n); sy += Math.sin(2 * Math.PI * i / n); }
  const markAngle = Math.atan2(sy, sx);
  m.mark = { angle: +(markAngle * 180 / Math.PI).toFixed(1), samples: deep.length };
  const down = dirAt(markAngle + Math.PI).normalize();
  m.up.copy(down).negate();
  const d = cast(centre, down); if (d != null) m.radius = d;
}

// Inner bottom of the band, in the frame (largest shank mesh) coordinates. Rays are shot upward from below the
// ring: the first hit is the outer bottom of the shank, the second the inner bottom (finger side).
function measureFromBelow(W, frame, shanks, head, avoidMarks) {
  frame.updateWorldMatrix(true, false);
  const inv = frame.matrixWorld.clone().invert();
  const probes = shanks.map(m => {
    m.updateWorldMatrix(true, false);
    const p = new W.Mesh(m.geometry, new W.MeshBasicMaterial({ side: W.DoubleSide }));
    p.matrixAutoUpdate = false; p.matrix.multiplyMatrices(inv, m.matrixWorld); p.matrixWorld.copy(p.matrix);
    return p;
  });
  const bb = new W.Box3();
  for (const p of probes) { p.geometry.computeBoundingBox(); bb.union(p.geometry.boundingBox.clone().applyMatrix4(p.matrixWorld)); }
  const size = bb.getSize(new W.Vector3()), centre = bb.getCenter(new W.Vector3());
  const axes = ['x', 'y', 'z'];
  const axis = axes.reduce((a, b) => size[a] <= size[b] ? a : b); // finger axis = thinnest extent
  const others = axes.filter(a => a !== axis);
  const upAxis = others.reduce((a, b) => Math.abs(head[a] - centre[a]) >= Math.abs(head[b] - centre[b]) ? a : b);
  const sideAxis = others.find(a => a !== upAxis);
  const sign = Math.sign(head[upAxis] - centre[upAxis]) || 1;
  const up = new W.Vector3(); up[upAxis] = sign;
  const side = new W.Vector3(); side[sideAxis] = 1;
  const along = new W.Vector3(); along[axis] = 1;
  const ray = new W.Raycaster();
  const hitsOf = (origin, dir) => { ray.set(origin, dir); const out = []; for (const h of ray.intersectObjects(probes, false)) if (!out.length || h.distance - out[out.length - 1] > 1e-4) out.push(h.distance); return out; };
  const span = size[upAxis] + 1, bottomStart = (axial, sideOff) => {
    const o = centre.clone(); o[axis] = axial; o[sideAxis] = head[sideAxis] + sideOff; o[upAxis] = centre[upAxis] - sign * span; return o;
  };
  const innerAt = (axial, sideOff) => { const h = hitsOf(bottomStart(axial, sideOff), up); return h.length >= 2 ? h[1] : null; };
  // Axial range of the band at the bottom.
  const samples = [];
  for (let i = 0; i <= 80; i++) { const ax = bb.min[axis] + size[axis] * i / 80, d = innerAt(ax, 0); if (d != null) samples.push([ax, d]); }
  if (!samples.length) throw new Error('engraving: no inner bottom');
  // The band is the cluster of inner hits nearest the bottom (a wider head of the same metal sits much higher).
  const sorted = samples.map(s => s[1]).sort((a, b) => a - b), dMed = sorted[Math.floor(sorted.length * 0.1)];
  const tol = Math.max(size[sideAxis] * 0.006, 0.05);
  const band = samples.filter(([, d]) => Math.abs(d - dMed) < tol * 6);
  const lo = Math.min(...band.map(s => s[0])), hi = Math.max(...band.map(s => s[0]));
  const axial = (lo + hi) / 2, width = hi - lo;
  // Inner circle through three inner-bottom points (centre and +/- an offset sideways).
  const off = size[sideAxis] * 0.18;
  const d0 = innerAt(axial, 0), dl = innerAt(axial, -off), dr = innerAt(axial, off);
  if (d0 == null) throw new Error('engraving: no inner bottom at the band centre');
  const bottom = bottomStart(axial, 0).addScaledVector(up, d0);
  const est = [];
  for (let k = 2; k <= 7; k++) for (const sgn of [-1, 1]) {
    const x = size[sideAxis] * 0.035 * k, d = innerAt(axial, sgn * x);
    if (d != null && d - d0 > 1e-4) est.push((x * x + (d - d0) ** 2) / (2 * (d - d0)));
  }
  est.sort((a, b) => a - b);
  let radius = est.length ? est[est.length >> 1] : size[sideAxis] * 0.43;
  if (!(radius / size[sideAxis] > 0.3 && radius / size[sideAxis] < 0.56)) radius = size[sideAxis] * 0.43;
  let down = up.clone().negate();
  let ringCentre = bottom.clone().addScaledVector(up, radius);
  let mark = null;
  if (avoidMarks) {
    // A hidden maker mark is a shallow recess in the inner surface: find it and put the logo on the opposite side.
    const right0 = new W.Vector3().crossVectors(along, up);
    const dirAt = a => up.clone().multiplyScalar(-Math.cos(a)).addScaledVector(right0, Math.sin(a));
    const first = (o, d) => { const h = hitsOf(o, d); return h.length ? h[0] : null; };
    const n = 360, dist = [];
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n; let deepest = 0;
      for (const f of [-0.25, -0.12, 0, 0.12, 0.25]) { const o = ringCentre.clone(); o[axis] += width * f; const d = first(o, dirAt(a)); if (d != null && d > deepest) deepest = d; }
      dist.push(deepest);
    }
    const s2 = dist.filter(Boolean).sort((a, b) => a - b), median = s2[s2.length >> 1];
    const deep = dist.map((d, i) => [d - median, i]).filter(([e]) => e > radius * 0.005 && e < radius * 0.05);
    if (deep.length && deep.length < n * 0.08) {
      let sx = 0, sy = 0; for (const [, i] of deep) { sx += Math.cos(2 * Math.PI * i / n); sy += Math.sin(2 * Math.PI * i / n); }
      const markAngle = Math.atan2(sy, sx);
      mark = { angle: +(markAngle * 180 / Math.PI).toFixed(1), samples: deep.length };
      down = dirAt(markAngle + Math.PI).normalize();
      up.copy(down).negate();
      const d = first(ringCentre, down);
      if (d != null) radius = d;
    }
  }
  const mid = ringCentre.clone().addScaledVector(down, radius - radius); // circle centre; patch uses radius
  // The source files do not share one local orientation, so fix the reading direction in scene space
  // (the ring is still in its upright pose here): the logo's top always faces the same side of the ring.
  const worldAlong = along.clone().transformDirection(frame.matrixWorld);
  const key = ['x', 'y', 'z'].reduce((a, b) => Math.abs(worldAlong[a]) >= Math.abs(worldAlong[b]) ? a : b);
  if (worldAlong[key] < 0) along.negate();
  return { centre: mid, up, side, along, radius, width, mark, method: 'below' };
}

function patchGeometry(W, m, arc, height) {
  // Cylindrical strip of the inner radius (slightly inside so it never z-fights), centred on the bottom.
  const r = m.radius * (m.domed ? 0.982 : 0.996), theta = arc / r, seg = Math.max(24, Math.ceil(theta * 120)), rows = 2;
  const positions = [], uvs = [], normals = [], index = [];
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

function findPatch(root) { let patch = null; root.traverse(o => { if (o.userData?.[ENGRAVING] === true) patch = o; }); return patch; }

// Call after every ring or gold change.
// shank: the page's shank material name(s) ('metal01', or a list); maxHeight: absolute cap in mm; heightOfBand: logo height as a fraction of
// the band width at the bottom; maxArcOfBand: longest allowed logo length in band widths; avoidMarks: move the
// logo opposite a hidden maker mark found on the inner surface.
export async function applyEngraving(viewer, { url, shank = 'metal01', heightOfBand = 0.2, maxArcOfBand = 3.2, maxHeight = 0.6, avoidMarks = false } = {}) {
  const W = window, root = viewer.scene.modelObject;
  const shanks = shankMeshes(W, root, shank);
  if (!shanks.length) return false;
  const { texture, aspect } = await logoTexture(W, url);
  let patch = findPatch(root);
  const frame = patch?.parent || shanks[0];
  if (!patch) {
    const head = headCentre(W, root, frame, shanks);
    if (!head) return false;
    const m = measure(W, frame, shanks, head, avoidMarks);
    let height = m.width * heightOfBand, arc = height * aspect;
    if (arc > m.width * maxArcOfBand) { arc = m.width * maxArcOfBand; height = arc / aspect; }
    if (height > maxHeight) { height = maxHeight; arc = height * aspect; } // absolute cap (mm)
    patch = new W.Mesh(patchGeometry(W, m, arc, height), engravedMaterial(frame.material, texture));
    patch.name = 'Logo engraving';
    patch.userData = { [ENGRAVING]: true, bboxVisible: false, engraving: { radius: m.radius, width: m.width, arc, height, mark: m.mark, markScan: m.markScan, method: m.method }, measure: m };
    patch.castShadow = false; patch.receiveShadow = true;
    frame.add(patch);
  } else {
    const key = frame.material.uuid + ':' + (frame.material.color?.getHexString?.() || '');
    if (patch.material.userData?.[ENGRAVING] !== key) patch.material = engravedMaterial(frame.material, texture, patch.material);
  }
  patch.visible = true;
  // Read-only status for checks; focus() only moves the camera to look at the engraving.
  window.__engraving = { ...patch.userData.engraving, shank: [].concat(typeof shank === 'function' ? shank() : shank), meshes: shanks.length, color: patch.material.color?.getHexString?.(),
    focus: () => focusEngraving(viewer), viewer };
  viewer.setDirty?.();
  return window.__engraving;
}

// Call after the rest pose is applied: when the ring lies on the floor the logo must read upright to someone
// looking down into the ring, whichever side the stable pose puts on top. Rotates the patch 180 degrees if needed.
export function orientEngraving(viewer) {
  const W = window, patch = findPatch(viewer.scene.modelObject);
  const m = patch?.userData.measure;
  if (!m) return false;
  patch.parent.updateWorldMatrix(true, false);
  const worldAlong = m.along.clone().transformDirection(patch.parent.matrixWorld);
  if (worldAlong.y >= 0) return false;
  m.along.negate();
  const { arc, height } = patch.userData.engraving;
  const old = patch.geometry; patch.geometry = patchGeometry(W, m, arc, height); old.dispose();
  viewer.setDirty?.();
  return true;
}

// Test/inspection helper: world-space centre, inward normal and band axis of the engraving (no scene changes).
export function engravingPlacement(viewer) {
  const W = window, patch = findPatch(viewer.scene.modelObject);
  if (!patch) return null;
  patch.updateWorldMatrix(true, false);
  const m = patch.userData.measure, mw = patch.matrixWorld, nm = new W.Matrix3().getNormalMatrix(mw);
  const g = patch.geometry; g.computeBoundingBox();
  return { centre: g.boundingBox.getCenter(new W.Vector3()).applyMatrix4(mw).toArray(), inward: m.up.clone().applyMatrix3(nm).normalize().toArray(),
    along: m.along.clone().applyMatrix3(nm).normalize().toArray(), radius: m.radius * new W.Vector3().setFromMatrixScale(mw).x };
}

export function focusEngraving(viewer) {
  const W = window, at = engravingPlacement(viewer);
  if (!at) return false;
  const c = viewer.scene.activeCamera, C = new W.Vector3(...at.centre), N = new W.Vector3(...at.inward);
  // Lift the camera off the band axis. When the ring stands upright the inward normal is world up, so lifting
  // along world up would put the camera straight above the ring (outside it); lift along the finger axis instead.
  const Y = new W.Vector3(0, 1, 0), A = new W.Vector3(...at.along);
  const lift = Math.abs(N.dot(Y)) > 0.7 ? A.clone().multiplyScalar(-1) : Y;
  const pos = C.clone().addScaledVector(N, at.radius * (Math.abs(N.dot(Y)) > 0.7 ? 0.9 : 1.25)).addScaledVector(lift, at.radius * 1.15);
  c.getControls()?.stopDamping?.();
  c.setCameraOptions({ position: pos.toArray(), target: C.toArray(), fov: 30 });
  viewer.setDirty?.();
  return true;
}
