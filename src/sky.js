// Sky dome, sun, hemisphere fill light and desert haze.
// The sky shader runs the same tone-mapping and colour-space code as the scene materials,
// so the horizon blends exactly into the fog colour.
import { THREE } from './three.js';
import { G } from './core.js';

// Direction TO the sun: behind-left of the player, so the arena in front is lit from the front.
export const SUN_DIR = new THREE.Vector3(-0.42, 0.50, 0.76).normalize();

export function createSky(scene) {
  const horizon = new THREE.Color(0xe9d6b6);
  const zenith = new THREE.Color(0x5a8cc8);
  scene.fog = new THREE.FogExp2(horizon.clone(), 0.00058);
  scene.background = horizon.clone();

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uHorizon: { value: horizon },
      uZenith: { value: zenith },
      uSunDir: { value: SUN_DIR },
      uSunCol: { value: new THREE.Color(1.0, 0.85, 0.6) },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = wp.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uHorizon, uZenith, uSunDir, uSunCol;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
        col = mix(col, uHorizon * 0.9, smoothstep(0.0, -0.1, h));
        float s = max(dot(d, uSunDir), 0.0);
        col += uSunCol * (pow(s, 1200.0) * 40.0 + pow(s, 14.0) * 0.45 + pow(s, 3.0) * 0.10);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2400, 32, 16), mat);
  dome.name = 'sky';
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  // keep the dome centred on whichever camera is rendering (main camera, each VR eye, or the scope camera)
  dome.onBeforeRender = (r, s, cam) => {
    dome.position.setFromMatrixPosition(cam.matrixWorld);
    dome.updateMatrixWorld();
  };
  scene.add(dome);

  const sun = new THREE.DirectionalLight(0xfff0d6, 3.1);
  sun.name = 'sun';
  sun.target.position.set(0, 0, -200);
  sun.position.copy(SUN_DIR).multiplyScalar(600).add(sun.target.position);
  scene.add(sun, sun.target);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.12;
  fitShadow(sun, { minX: -135, maxX: 135, minY: 0, maxY: 32, minZ: -460, maxZ: 25 });

  const hemi = new THREE.HemisphereLight(0xbcd3ee, 0xc9a06c, 1.15);
  hemi.name = 'hemi';
  scene.add(hemi);

  G.sky = { dome, sun, hemi, horizon, zenith };
  return G.sky;
}

// Fit the sun's orthographic shadow camera tightly around a world box (the playable area).
export function fitShadow(sun, b) {
  const cam = sun.shadow.camera;
  const probe = new THREE.OrthographicCamera();
  probe.position.copy(sun.position);
  probe.lookAt(sun.target.position);
  probe.updateMatrixWorld(true);
  const inv = probe.matrixWorldInverse;
  const v = new THREE.Vector3();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const x of [b.minX, b.maxX]) for (const y of [b.minY, b.maxY]) for (const z of [b.minZ, b.maxZ]) {
    v.set(x, y, z).applyMatrix4(inv);
    x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x);
    y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
  }
  cam.left = x0; cam.right = x1; cam.bottom = y0; cam.top = y1;
  cam.near = Math.max(0.5, -z1 - 20); cam.far = -z0 + 20;
  cam.updateProjectionMatrix();
}
