/**
 * The 3D background: slowly turning documents, folders and photos, built from three.js primitives only, in soft
 * grey/green light. The same scene as the Sarah Organics dashboard (lighting, fog, colours, motion), with files in
 * place of its drums and bottles. No downloaded models or textures.
 */
import * as THREE from 'three';

// Neutral ramp and brand green from the design tokens.
const N50 = 0xf3f3f3;
const N100 = 0xe6e9eb;
const N200 = 0xccd2d6;
const N400 = 0x9a9da1;
const N800 = 0x282c31;
const GREEN = 0x16b45e;
const GREEN_LIGHT = 0x8df596;

type Spin = { obj: THREE.Object3D; speed: THREE.Vector3; bob: number; phase: number; baseY: number };

// Lambert lighting: soft and much cheaper than physically based materials.
const mat = (color: number) => new THREE.MeshLambertMaterial({ color, flatShading: true });

/** A page with a folded top corner and a few text lines. */
export function documentPage(body: number, lines = N400) {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  const w = 0.85, h = 1.15, fold = 0.28;
  shape.moveTo(-w / 2, -h / 2);
  shape.lineTo(w / 2, -h / 2);
  shape.lineTo(w / 2, h / 2 - fold);
  shape.lineTo(w / 2 - fold, h / 2);
  shape.lineTo(-w / 2, h / 2);
  shape.lineTo(-w / 2, -h / 2);
  const page = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false }), mat(body));
  page.position.z = -0.03;
  g.add(page);
  const corner = new THREE.Shape();
  corner.moveTo(w / 2 - fold, h / 2);
  corner.lineTo(w / 2 - fold, h / 2 - fold);
  corner.lineTo(w / 2, h / 2 - fold);
  const flap = new THREE.Mesh(new THREE.ExtrudeGeometry(corner, { depth: 0.02, bevelEnabled: false }), mat(N200));
  flap.position.z = 0.035;
  g.add(flap);
  const lineGeo = new THREE.BoxGeometry(1, 0.05, 0.02);
  [0.5, 0.6, 0.45, 0.55].forEach((len, i) => {
    const l = new THREE.Mesh(lineGeo, mat(i === 0 ? GREEN : lines));
    l.scale.x = len;
    l.position.set(-w / 2 + 0.12 + len / 2, 0.2 - i * 0.17, 0.045);
    g.add(l);
  });
  return g;
}

/** A folder: back panel with a tab, and a front flap slightly open. */
export function folder(body: number, flap = body) {
  const g = new THREE.Group();
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.95, 0.06), mat(body));
  g.add(back);
  const tab = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.06), mat(body));
  tab.position.set(-0.36, 0.53, 0);
  g.add(tab);
  const paper = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.8, 0.02), mat(0xffffff));
  paper.position.set(0, 0.06, 0.05);
  g.add(paper);
  const front = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.8, 0.06), mat(flap));
  front.geometry.translate(0, 0.4, 0);
  front.position.set(0, -0.475, 0.1);
  front.rotation.x = -0.22;
  g.add(front);
  return g;
}

/** A photo: a white print with a little landscape (a hill and a sun) on it. */
export function photo(frame: number, accent = GREEN) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 0.05), mat(frame)));
  const sky = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.66, 0.02), mat(N100));
  sky.position.set(0, 0.06, 0.035);
  g.add(sky);
  const hill = new THREE.Mesh(new THREE.CircleGeometry(0.38, 3), mat(accent));
  hill.rotation.z = Math.PI / 2;
  hill.position.set(-0.12, -0.12, 0.05);
  g.add(hill);
  const sun = new THREE.Mesh(new THREE.CircleGeometry(0.09, 12), mat(N800));
  sun.position.set(0.24, 0.24, 0.05);
  g.add(sun);
  return g;
}

export type FileScene = {
  /** Draws one frame for time `t` (seconds). */
  frame: (t: number) => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
};

/** Builds the scene on an existing renderer. `sparse` keeps a few objects to the edges, so the middle stays clear. */
export function createFileScene(
  renderer: THREE.WebGLRenderer,
  width: number,
  height: number,
  { sparse = false }: { sparse?: boolean } = {},
): FileScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(N50);
  scene.fog = new THREE.Fog(N50, 9, 22);

  const camera = new THREE.PerspectiveCamera(40, width / Math.max(1, height), 0.1, 50);
  camera.position.set(0, 0, 12);

  scene.add(new THREE.HemisphereLight(0xffffff, N200, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(4, 6, 8);
  scene.add(key);
  const glow = new THREE.PointLight(GREEN_LIGHT, 18, 16, 1.6);
  glow.position.set(-4, -3, 5);
  scene.add(glow);

  const items: [THREE.Object3D, number, number, number, number][] = sparse
    ? [
        [folder(N200, N100), -5.6, 2.9, -2, 1.1],
        [documentPage(0xffffff), 5.4, 3.1, -3, 1.2],
        [photo(0xffffff), 5.2, -2.7, -1, 1.05],
        [folder(GREEN, 0x108445), -5.2, -3.0, -3, 1.0],
        [documentPage(N100), 0.4, -5.6, -6, 1.0],
      ]
    : [
        [folder(N200, N100), -3.4, 3.6, -2, 1.1],
        [documentPage(0xffffff), 3.2, 4.2, -3, 1.2],
        [photo(0xffffff), 2.4, 1.2, 0, 1.1],
        [folder(GREEN, 0x108445), 4.0, -1.6, -4, 1.05],
        [documentPage(N100), -2.6, -0.4, -1, 1.1],
        [photo(N100, N800), -3.6, -3.8, -2, 1.0],
        [folder(N100, 0xffffff), 1.2, -4.4, -3, 1.0],
        [documentPage(GREEN_LIGHT, 0x108445), -0.6, 5.2, -5, 1.0],
        [photo(0xffffff), 0.6, -1.0, -7, 1.1],
      ];
  const spins: Spin[] = items.map(([obj, x, y, z, s], i) => {
    obj.position.set(x, y, z);
    obj.scale.setScalar(s);
    obj.rotation.set(0.3 * i, 0.7 * i, 0.15 * i);
    scene.add(obj);
    return {
      obj,
      speed: new THREE.Vector3(0.05 + 0.02 * (i % 3), 0.12 + 0.03 * (i % 4), 0.02 * ((i % 2) * 2 - 1)),
      bob: 0.12 + 0.04 * (i % 3),
      phase: i * 1.3,
      baseY: y,
    };
  });

  renderer.setClearColor(N50, 1);

  let last = 0;
  const api: FileScene = {
    frame(t) {
      const dt = last ? Math.min(0.1, t - last) : 0;
      last = t;
      for (const s of spins) {
        s.obj.rotation.x += s.speed.x * dt;
        s.obj.rotation.y += s.speed.y * dt;
        s.obj.rotation.z += s.speed.z * dt;
        s.obj.position.y = s.baseY + Math.sin(t * 0.4 + s.phase) * s.bob;
      }
      renderer.render(scene, camera);
    },
    resize(w, h) {
      camera.aspect = w / Math.max(1, h);
      camera.position.z = camera.aspect < 0.8 ? 15 : 12;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    },
    dispose() {
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      renderer.dispose();
    },
  };
  api.resize(width, height);
  return api;
}
