import * as THREE from 'three';

/** Materials shared by the batched world geometry. uvScale = texture repeats per metre. */
export function createMaterials(T) {
  const std = (o, uvScale = 1, name = '') => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
    m.userData.uvScale = uvScale;
    m.name = name;
    return m;
  };
  const nrm = (s) => new THREE.Vector2(s, s);
  const M = {
    facade: std({ map: T.facade.map, normalMap: T.facade.normalMap, normalScale: nrm(0.9), roughness: 0.93 }, 1, 'facade'),
    concrete: std({ map: T.concrete.map, normalMap: T.concrete.normalMap, normalScale: nrm(0.6), roughness: 0.9 }, 0.5, 'concrete'),
    waschbeton: std({ map: T.waschbeton.map, normalMap: T.waschbeton.normalMap, roughness: 0.95 }, 1, 'waschbeton'),
    ribbed: std({ map: T.ribbed.map, normalMap: T.ribbed.normalMap, roughness: 0.88 }, 1 / 1.2, 'ribbed'),
    tiles: std({ map: T.tiles.map, normalMap: T.tiles.normalMap, roughnessMap: T.tiles.roughnessMap, roughness: 1 }, 1, 'tiles'),
    metal: std({ color: 0x6a6b69, roughness: 0.45, metalness: 0.6 }, 1, 'metal'),
    galv: std({ color: 0xb0b2b0, roughness: 0.38, metalness: 0.8 }, 1, 'galv'),
    paint: std({ roughness: 0.55 }, 1, 'paint'),
    plastic: std({ roughness: 0.35 }, 1, 'plastic'),
    dark: std({ color: 0x1d1d1c, roughness: 0.85 }, 1, 'dark'),
    wood: std({ map: T.wood, roughness: 0.78 }, 1, 'wood'),
    roof: std({ color: 0x403e3b, roughness: 0.95 }, 1, 'roof'),
    asphalt: std({ map: T.asphalt.map, normalMap: T.asphalt.normalMap, normalScale: nrm(0.7), roughness: 0.9 }, 1 / 8, 'asphalt'),
    sidewalk: std({ map: T.sidewalk.map, normalMap: T.sidewalk.normalMap, normalScale: nrm(0.7), roughness: 0.88 }, 1 / 4, 'sidewalk'),
    grass: std({ map: T.grass.map, normalMap: T.grass.normalMap, normalScale: nrm(0.6), roughness: 0.95 }, 1 / 5, 'grass'),
    dirt: std({ map: T.dirt.map, normalMap: T.dirt.normalMap, roughness: 0.95 }, 1 / 3, 'dirt'),
    mud: std({ map: T.mud.map, normalMap: T.mud.normalMap, roughness: 0.85 }, 1 / 3, 'mud'),
    sand: std({ map: T.sand.map, normalMap: T.sand.normalMap, roughness: 0.95 }, 1 / 2, 'sand'),
    hedge: std({ map: T.foliage.map, normalMap: T.foliage.normalMap, roughness: 0.9 }, 1 / 1.5, 'hedge'),
    bark: std({ map: T.bark.map, normalMap: T.bark.normalMap, roughness: 0.95 }, 1, 'bark'),
    birch: std({ map: T.birch.map, normalMap: T.birch.normalMap, roughness: 0.85 }, 1, 'birch'),
    leaves: std({ map: T.leaves, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85, alphaToCoverage: true }, 1, 'leaves'),
    tufts: std({ map: T.tufts, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95, alphaToCoverage: true }, 1, 'tufts'),
    signs: std({ map: T.signs.texture, alphaTest: 0.4, roughness: 0.45 }, 1, 'signs'),
    glass: std({ color: 0x5a6a70, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 1.6 }, 1, 'glass'),
    darkGlass: std({ color: 0x1a2226, roughness: 0.05, metalness: 0.35, envMapIntensity: 1.3 }, 1, 'darkGlass'),
    plaster: std({ map: T.plaster.map, normalMap: T.plaster.normalMap, normalScale: nrm(0.8), roughness: 0.95 }, 1 / 1.5, 'plaster'),
    rooftiles: std({ map: T.rooftiles.map, normalMap: T.rooftiles.normalMap, roughness: 0.8 }, 1 / 1.2, 'rooftiles'),
    ballast: std({ map: T.waschbeton.map, normalMap: T.waschbeton.normalMap, roughness: 0.97 }, 1 / 1.5, 'ballast'),
    fencePicket: std({ map: T.fences.picket, alphaTest: 0.5, side: THREE.DoubleSide, alphaToCoverage: true, roughness: 0.85 }, 1, 'fencePicket'),
    fenceMesh: std({ map: T.fences.mesh, alphaTest: 0.5, side: THREE.DoubleSide, alphaToCoverage: true, roughness: 0.5, metalness: 0.4 }, 1, 'fenceMesh'),
    rail: std({ color: 0x8a8580, roughness: 0.35, metalness: 0.85 }, 1, 'rail'),
    // emissive bits whose glow follows the time of day
    lamp: std({ color: 0xd8d8d0, emissive: 0xfff1d6, emissiveIntensity: 0, roughness: 0.3 }, 1, 'lamp'),
    sodium: std({ color: 0xd0c8b8, emissive: 0xffa040, emissiveIntensity: 0, roughness: 0.3 }, 1, 'sodium'),
  };
  // trams: the lit interior and the head and tail lights glow in the colour of each vertex
  M.tramInterior = std({ emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.8 }, 1, 'tramInterior');
  M.tramLight = std({ emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.25 }, 1, 'tramLight');
  M.tramGlass = std({ color: 0x1a2326, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.5, depthWrite: false, envMapIntensity: 1.5 }, 1, 'tramGlass');
  for (const m of [M.tramInterior, M.tramLight]) {
    m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= vColor.rgb;'); };
    m.customProgramCacheKey = () => 'vertex-glow';
  }
  // painted gables, one material per painting
  M.murals = {};
  for (const [k, t] of Object.entries(T.murals)) {
    M.murals[k] = std({ map: t.map, normalMap: t.normalMap, normalScale: nrm(0.8), roughness: 0.92 }, 1, `mural-${k}`);
    M.murals[k].userData.chunk = true;
  }
  M.glass.vertexColors = false;
  // heavy facade materials are split into spatial chunks so shadows and the view frustum can cull them
  for (const k of ['facade', 'concrete', 'waschbeton', 'ribbed', 'tiles', 'plaster', 'rooftiles']) M[k].userData.chunk = true;
  M.darkGlass.vertexColors = false;
  // grass: blend in a second, larger and rotated sample of the texture, or its 5 m repeat
  // shows as a grid when you look down on it from the air
  M.grass.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
      vec4 sampledDiffuseColor = texture2D( map, vMapUv );
      vec2 uv2 = mat2( 0.866, 0.5, -0.5, 0.866 ) * vMapUv * 0.23 + vec2( 0.37, 0.61 );
      sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, texture2D( map, uv2 ).rgb, 0.42 );
      diffuseColor *= sampledDiffuseColor;`);
  };
  return M;
}
