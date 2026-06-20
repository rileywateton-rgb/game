import * as THREE from 'three';

// Gradient sky dome + hemisphere fill light + distance fog.
export class Sky {
  constructor(scene) {
    this.scene = scene;

    const topColor = new THREE.Color(0x4a8fe7);
    const bottomColor = new THREE.Color(0xcfe8ff);

    const geo = new THREE.SphereGeometry(900, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: topColor },
        bottomColor: { value: bottomColor },
        offset: { value: 0.0 },
        exponent: { value: 0.7 },
      },
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform float offset;
        uniform float exponent;
        varying vec3 vWorld;
        void main() {
          float h = normalize(vWorld + vec3(0.0, offset, 0.0)).y;
          float t = pow(clamp(h, 0.0, 1.0), exponent);
          gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
        }
      `,
    });
    this.dome = new THREE.Mesh(geo, mat);
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    this.hemi = new THREE.HemisphereLight(0xbfd7ff, 0x4a4030, 0.55);
    scene.add(this.hemi);

    scene.fog = new THREE.Fog(0xcfe8ff, 60, 240);
    scene.background = new THREE.Color(0xcfe8ff);
  }

  // keep the sky dome centered on the camera
  update(camera) {
    this.dome.position.copy(camera.position);
  }
}
