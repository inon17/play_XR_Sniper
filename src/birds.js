// Birds: a few large desert birds circling over the battlefield, so the sky is not empty. A gunshot startles them:
// they flap fast and climb for a few seconds, then settle back into slow circles.
// All birds are one InstancedMesh (one draw call). A bird is two flat wings in a V; flapping = scaling the V up and
// down (scale.y goes from +1 to -1, which swings the wing tips through the body line).
import { THREE } from './three.js';
import { G } from './core.js';

// flocks: centre x / z, circle radius, height, birds
const FLOCKS = [
  { x: -25, z: -75, r: 30, y: 34, n: 5 },
  { x: 50, z: -125, r: 40, y: 46, n: 4 },
  { x: -95, z: -190, r: 35, y: 40, n: 3 },
];
const SPAN = 1.7;                // wingspan (m): vulture size, so they can be seen through the scope

const B = { mesh: null, list: [], fear: 0 };
const m4 = new THREE.Matrix4(), qY = new THREE.Quaternion(), qR = new THREE.Quaternion(), vP = new THREE.Vector3(), vS = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1);

function geometry() {
  // body at the origin, flying towards +Z; wing tips out to the sides and a little up
  const h = SPAN / 2, p = new Float32Array([
    0, 0, 0.35, -h, 0.22, -0.1, 0, 0, -0.3,
    0, 0, 0.35, 0, 0, -0.3, h, 0.22, -0.1,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

export function init() {
  let n = 0;
  for (const f of FLOCKS) n += f.n;
  B.mesh = new THREE.InstancedMesh(geometry(), new THREE.MeshBasicMaterial({ color: 0x1c1712, side: THREE.DoubleSide }), n);
  B.mesh.frustumCulled = false;            // instances move far from the mesh origin
  B.mesh.name = 'birds';
  let s = 7;
  const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (const f of FLOCKS) {
    for (let i = 0; i < f.n; i++) {
      B.list.push({
        f, a: R() * Math.PI * 2, rr: f.r * (0.6 + R() * 0.5), dy: (R() - 0.5) * 8,
        w: (0.09 + R() * 0.05) * (R() < 0.5 ? 1 : -1),     // angular speed (rad/s), either direction
        flap: R() * 10, glide: R() * 4, climb: 0,
      });
    }
  }
  G.scene.add(B.mesh);
  G.birds = { startle, B };
  return G.birds;
}

// A shot was fired: every bird hears it.
function startle() { B.fear = 1; }

export function update(dt) {
  B.fear = Math.max(0, B.fear - dt / 6);
  const fear = B.fear;
  for (let i = 0; i < B.list.length; i++) {
    const b = B.list[i], f = b.f;
    b.a += b.w * (1 + fear * 2.5) * dt;
    b.climb += ((fear > 0.05 ? 25 : 0) - b.climb) * Math.min(1, dt * 0.5);
    // mostly gliding, a few flaps now and then; scared birds flap all the time
    b.glide -= dt;
    if (b.glide < -1.2) b.glide = 2 + Math.random() * 4;
    const flapping = b.glide < 0 || fear > 0.05;
    b.flap += dt * (flapping ? 7 + fear * 6 : 0);
    const wing = flapping ? Math.sin(b.flap) : 0.35;
    const x = f.x + Math.cos(b.a) * b.rr, z = f.z + Math.sin(b.a) * b.rr;
    vP.set(x, f.y + b.dy + b.climb + Math.sin(b.a * 3) * 1.5, z);
    // heading along the circle, banked into the turn
    const head = Math.atan2(-Math.sin(b.a) * Math.sign(b.w), Math.cos(b.a) * Math.sign(b.w));
    qY.setFromAxisAngle(UP, head);
    qR.setFromAxisAngle(FWD, -0.35 * Math.sign(b.w));
    qY.multiply(qR);
    vS.set(1, wing, 1);
    m4.compose(vP, qY, vS);
    B.mesh.setMatrixAt(i, m4);
  }
  B.mesh.instanceMatrix.needsUpdate = true;
}
