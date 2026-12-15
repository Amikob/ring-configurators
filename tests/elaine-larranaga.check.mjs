import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SHAPES, CARATS, MISSING, available, EAST_WEST, COLORS, createCatalog, resolveSelection} from '../elaine-larranaga/catalog.js';
import {applySavedScene, coerceTryonConfig} from '../elaine-larranaga/saved-project.js';

const project = JSON.parse(fs.readFileSync(new URL('../elaine-larranaga/project.json', import.meta.url)));
const variations = project.plugins.RingConfigurator.components.find(item => item.name === 'Ring').variations;
assert.equal(variations.length, 40);
const catalog = createCatalog(variations);
let combinations = 0;
for (const shape of SHAPES) for (const carat of CARATS) {
  if (!available(shape, carat)) { assert.throws(() => resolveSelection(catalog, {shape, carat, orientation: 'ns', headGold: 'white', ringGold: 'white'})); continue; }
  for (const headGold of COLORS) for (const ringGold of COLORS) {
    const {ring} = resolveSelection(catalog, {shape, carat, orientation: 'ns', headGold, ringGold});
    assert.equal(ring.shape, shape);
    assert.equal(ring.carat, carat);
    combinations++;
  }
}
assert.equal(combinations, 360);
assert.equal(MISSING.size, 0);
assert.equal(EAST_WEST.size, 0);
for (const shape of EAST_WEST) for (const carat of CARATS) assert.equal(resolveSelection(catalog, {shape, carat, orientation: 'ew', headGold: 'white', ringGold: 'white'}).ring.orientation, 'ew');
assert.throws(() => resolveSelection(catalog, {shape: 'round', carat: CARATS[0], orientation: 'ew', headGold: 'white', ringGold: 'white'}));
assert.deepEqual(project.plugins.materialConfiguratorPlugin.variations.map(item => item.uuid), ["Metal 01", "Metal 02"]);
const gems = project.materialConfig.mapping.filter(item => /^Gem \d+$/.test(item.name));
assert.deepEqual(gems.map(item => item.name), ['Gem 01', 'Gem 02', 'Gem 03', 'Gem 04']);
assert.equal(project.plugins.materialConfiguratorPlugin.variations.find(item => item.uuid === 'Metal 02').title, 'Head gold');
assert(!/__IJEWEL_PROJECT_ID__/.test(fs.readFileSync(new URL('../elaine-larranaga/app.js', import.meta.url), 'utf8')), 'PROJECT_ID filled');
assert(project.modelUrl.startsWith('https://amikob.ijewel3d.com/files/'));
const saved = {plugins: {RingConfigurator: project.plugins.RingConfigurator}, sceneConfig: {type: 'PresetLibraryPlugin'}};
const merged = applySavedScene(project, {config: JSON.stringify(saved)});
assert.deepEqual(merged.materialConfig, project.materialConfig);
const playground = {
  plugins: {
    RingConfigurator: project.plugins.RingConfigurator,
    SimpleBackgroundEnvUiPlugin2: { type: 'SimpleBackgroundEnvUiPlugin2', tonemapBackground: true, tonemapGround: true }
  },
  sceneConfig: { type: 'PresetLibraryPlugin', Environment: { name: 'env-metal-001.hdr' } },
  cameraConfig: { position: { x: 0, y: 0, z: 3 } },
  materialConfig: { mapping: [{ name: 'Gem 01', path: 'generic' }] },
  tryonConfig: {
    enabled: true,
    modelScaleFactor: '0.057735999944336154',
    modelPosition: { x: 0, y: '0', z: '0', isVector3: true },
    modelRotation: { x: 1.5707963267948963, y: 0, z: 0, isVector3: true },
    ssr: { enabled: true, intensity: '1.5', radius: 2, tolerance: 5 },
    ssao: { enabled: false, intensity: 0.2 }
  }
};
const afterPlayground = applySavedScene(project, { config: playground });
assert.deepEqual(afterPlayground.sceneConfig, project.sceneConfig);
assert.deepEqual(afterPlayground.cameraConfig, project.cameraConfig);
assert.deepEqual(afterPlayground.materialConfig, project.materialConfig);
assert.equal(afterPlayground.plugins.SimpleBackgroundEnvUiPlugin2.tonemapBackground, project.plugins.SimpleBackgroundEnvUiPlugin2.tonemapBackground);
assert.equal(typeof afterPlayground.tryonConfig.modelScaleFactor, 'number');
assert.equal(afterPlayground.tryonConfig.modelScaleFactor, 0.057735999944336154);
assert.equal(typeof afterPlayground.tryonConfig.modelPosition.y, 'number');
assert.equal(afterPlayground.tryonConfig.modelPosition.y, 0);

const html = fs.readFileSync(new URL('../elaine-larranaga/index.html', import.meta.url), 'utf8');
assert(html.includes("Elaine Larranaga"));
for (const shape of SHAPES) assert(fs.existsSync(new URL(`../elaine-larranaga/assets/shapes/${shape}.png`, import.meta.url)));
console.log('Elaine Larranaga: 40 models, 360 valid shape/carat/gold selections, 3 diamond layers mapped.');
