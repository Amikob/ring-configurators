// Compatibility with the pinned WebGI 0.22.0 Diamond plugin.
export function releaseDiamondCuts(viewer) {
  // Release cube render targets before the SDK imports the next model. The
  // existing geometry and orientation metadata remain available for retries.
  viewer.getPluginByType('Diamond')?.disposeAllCacheMaps();
}

// Anton's file keeps several small stones of one layer (for example the four channel stones on each side of the shank)
// in ONE mesh. The Diamond plugin renders each mesh as a single stone: it captures one normal map from the middle of the
// mesh, which for a row of separate stones lies between them, so those stones came out black and metallic. Here every
// separate stone becomes its own mesh (same transform, own copy of the diamond material) before the maps are built.
function stoneComponents(geometry) {
  const index = geometry.index, position = geometry.attributes.position, count = position.count;
  const tri = index ? index.array : null, triCount = index ? index.count / 3 : count / 3;
  // Flat-shaded exports duplicate vertices per facet, so connect stones by vertex POSITION, not by index.
  const welded = new Int32Array(count), seen = new Map();
  for (let i = 0; i < count; i++) {
    const key = Math.round(position.getX(i) * 1e6) + ',' + Math.round(position.getY(i) * 1e6) + ',' + Math.round(position.getZ(i) * 1e6);
    let id = seen.get(key); if (id === undefined) { id = seen.size; seen.set(key, id); } welded[i] = id;
  }
  const parent = new Int32Array(seen.size); for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const at = (t, k) => welded[tri ? tri[t * 3 + k] : t * 3 + k];
  for (let t = 0; t < triCount; t++) { const a = find(at(t, 0)), b = find(at(t, 1)), c = find(at(t, 2)); parent[b] = a; parent[find(c)] = a; }
  const groups = new Map();
  for (let t = 0; t < triCount; t++) { const r = find(at(t, 0)); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); }
  return [...groups.values()];
}
function geometryForTriangles(source, triangles) {
  const geometry = new source.constructor(), remap = new Map(), ids = [], tri = source.index?.array;
  const at = (t, k) => (tri ? tri[t * 3 + k] : t * 3 + k);
  for (const t of triangles) for (let k = 0; k < 3; k++) { const v = at(t, k); if (!remap.has(v)) { remap.set(v, ids.length); ids.push(v); } }
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const size = attribute.itemSize, array = new attribute.array.constructor(ids.length * size);
    ids.forEach((v, i) => { for (let k = 0; k < size; k++) array[i * size + k] = attribute.array[v * size + k]; });
    geometry.setAttribute(name, new attribute.constructor(array, size, attribute.normalized));
  }
  const indices = new Uint32Array(triangles.length * 3);
  triangles.forEach((t, i) => { for (let k = 0; k < 3; k++) indices[i * 3 + k] = remap.get(at(t, k)); });
  geometry.setIndex(new (source.index?.constructor || source.attributes.position.constructor)(indices, 1));
  return geometry;
}
export function splitStoneMeshes(viewer, diamond) {
  const targets = [];
  viewer.scene.modelObject.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry?.attributes?.position || mesh.userData._stonesSplit || Array.isArray(mesh.material)) return;
    if (mesh.material?.isDiamondMaterial) targets.push(mesh);
  });
  let created = 0;
  for (const mesh of targets) {
    const parts = stoneComponents(mesh.geometry);
    mesh.userData._stonesSplit = true;
    if (parts.length < 2 || !mesh.parent) continue;
    diamond.unprepareDiamondMesh?.(mesh);
    parts.forEach((triangles, i) => {
      const piece = new mesh.constructor(geometryForTriangles(mesh.geometry, triangles), i === 0 ? mesh.material : mesh.material.clone());
      piece.name = mesh.name + '_stone' + i; piece.userData = { ...mesh.userData, _stonesSplit: true };
      piece.position.copy(mesh.position); piece.quaternion.copy(mesh.quaternion); piece.scale.copy(mesh.scale);
      piece.visible = mesh.visible; piece.castShadow = mesh.castShadow; piece.receiveShadow = mesh.receiveShadow; piece.renderOrder = mesh.renderOrder; piece.layers.mask = mesh.layers.mask;
      mesh.parent.add(piece); created++;
    });
    mesh.parent.remove(mesh);
    mesh.geometry.dispose();
  }
  return created;
}

export function refreshDiamondCuts(viewer, { maxNormalMapRes = Infinity } = {}) {
  const diamond = viewer.getPluginByType('Diamond');
  if (!diamond?.unprepareDiamondMesh || !diamond?.prepareDiamondMesh || !diamond?.disposeAllCacheMaps) {
    throw new Error('Diamond rendering is unavailable.');
  }
  splitStoneMeshes(viewer, diamond);
  const geometries = new Map();
  viewer.scene.modelObject.traverse(mesh => {
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!mesh.isMesh || !mesh.geometry || !list.some(material => material?.isDiamondMaterial)) return;
    let visible = true;
    for (let node = mesh; node; node = node.parent) if (node.visible === false) visible = false;
    if (geometries.has(mesh.geometry.uuid)) {
      if (visible) Object.assign(geometries.get(mesh.geometry.uuid), {mesh, visible:true});
      return;
    }
    geometries.set(mesh.geometry.uuid, {
      mesh,
      visible,
      offsets: mesh.geometry.userData.normalsCaptureOffsets,
      normalMapRes: mesh.userData._diamondNormalMapRes,
      normalMapPrecision: mesh.userData._diamondNormalMapPrecision
    });
  });

  // Detach every active geometry before rebuilding any maps. Disposal of a
  // shared map can otherwise invalidate a newly prepared neighbouring stone.
  for (const { mesh } of geometries.values()) diamond.unprepareDiamondMesh(mesh);
  // unprepare removes textures but leaves secondary geometry aliases in 0.22.0.
  // Those aliases point at disposed textures and make diamonds look metallic.
  diamond.disposeAllCacheMaps();
  for (const [uuid, { mesh, visible, offsets, normalMapRes, normalMapPrecision }] of geometries) {
    // Preserve the SDK's orientation and any one-time mirrored-normal correction.
    if (offsets) mesh.geometry.userData.normalsCaptureOffsets = offsets;
    if (!visible) {
      mesh.userData._diamondNormalMapRes = normalMapRes;
      mesh.userData._diamondNormalMapPrecision = normalMapPrecision;
      continue;
    }
    diamond.prepareDiamondMesh(mesh, {
      cacheKey: uuid,
      normalMapRes: Number.isFinite(maxNormalMapRes) ? Math.min(normalMapRes || 512, maxNormalMapRes) : normalMapRes,
      normalMapPrecision
    });
  }
  viewer.setDirty();
}
