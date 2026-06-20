import * as THREE from 'three';
import { buildAtlas } from './TextureAtlas.js';

// Builds the shared materials. Opaque blocks share one MeshStandardMaterial that
// samples the procedural albedo/normal/roughness atlas; vertex colors carry baked
// ambient occlusion (multiplied over the albedo). Water is a separate animated,
// translucent MeshStandardMaterial.
export function createMaterials(renderer) {
  const atlas = buildAtlas(renderer);

  const opaque = new THREE.MeshStandardMaterial({
    map: atlas.albedo,
    normalMap: atlas.normal,
    roughnessMap: atlas.roughness,
    metalness: 0.0,
    roughness: 1.0,
    vertexColors: true,
    normalScale: new THREE.Vector2(0.8, 0.8),
  });

  // Water: animated ripples + translucency, still lit/shadowed by the scene.
  const waterUniforms = { uTime: { value: 0 } };
  const water = new THREE.MeshStandardMaterial({
    map: atlas.albedo,
    normalMap: atlas.normal,
    roughnessMap: atlas.roughness,
    metalness: 0.15,
    roughness: 0.12,
    transparent: true,
    opacity: 0.72,
    vertexColors: true,
    side: THREE.DoubleSide,
    envMapIntensity: 1.0,
  });
  water.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float w = sin(position.x * 1.6 + uTime * 1.7) * cos(position.z * 1.4 + uTime * 1.3);
         transformed.y += w * 0.06;`
      );
  };

  return { atlas, opaque, water, waterUniforms };
}
