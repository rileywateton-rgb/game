import * as THREE from 'three';
import { createRenderer } from './Renderer.js';
import { PostProcessing } from './PostProcessing.js';

export class Engine {
  constructor(canvas, mobile) {
    this.mobile = mobile;
    this.renderer = createRenderer(canvas, mobile);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      mobile ? 75 : 70,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    this.post = new PostProcessing(this.renderer, this.scene, this.camera, mobile);
    this.clock = new THREE.Clock();
    this.onUpdate = null;

    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post.setSize(w, h);
  }

  start() {
    const loop = () => {
      this._raf = requestAnimationFrame(loop);
      let dt = this.clock.getDelta();
      if (dt > 0.05) dt = 0.05; // clamp after stalls
      if (this.onUpdate) this.onUpdate(dt);
      this.post.render();
    };
    loop();
  }
}
