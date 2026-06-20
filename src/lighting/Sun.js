import * as THREE from 'three';

// Directional sun with soft shadows. The orthographic shadow camera follows the
// player so the shadow-map resolution is concentrated on nearby geometry.
export class Sun {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.shadowRadius = opts.shadowRadius ?? 60;
    this.distance = opts.distance ?? 140;

    this.light = new THREE.DirectionalLight(0xfff4e0, 2.4);
    this.light.castShadow = true;
    const mapSize = opts.shadowMapSize ?? 2048;
    this.light.shadow.mapSize.set(mapSize, mapSize);
    const cam = this.light.shadow.camera;
    cam.near = 1;
    cam.far = this.distance * 2.2;
    cam.left = -this.shadowRadius;
    cam.right = this.shadowRadius;
    cam.top = this.shadowRadius;
    cam.bottom = -this.shadowRadius;
    this.light.shadow.bias = -0.0006;
    this.light.shadow.normalBias = 0.04;

    scene.add(this.light);
    scene.add(this.light.target);

    // sun direction (from above, angled) — late-morning light
    this.dir = new THREE.Vector3(-0.45, -1.0, -0.35).normalize();
  }

  update(playerPos) {
    const t = this.light.target;
    t.position.set(playerPos.x, playerPos.y, playerPos.z);
    this.light.position.set(
      playerPos.x - this.dir.x * this.distance,
      playerPos.y - this.dir.y * this.distance,
      playerPos.z - this.dir.z * this.distance
    );
    this.light.shadow.camera.updateProjectionMatrix();
  }
}
