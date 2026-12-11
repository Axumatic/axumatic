/**
 * 3D Structural Concrete & Rebar Cage Viewer adapter (`@axumatic/viewer-3d`, `ADR-0003`, `ADR-0004`).
 * Converts pure `@axumatic/engineering-geometry` `RebarTubeMeshBuffers` and concrete envelopes
 * into `THREE.BufferGeometry` / `THREE.Group` scene graphs without leaking Three.js into engineering packages.
 */

import {
  buildRebarTubeMesh,
  type BoundingBox3D,
  type RebarTubeMeshBuffers,
} from '@axumatic/engineering-geometry';
import * as THREE from 'three';

export function createThreeRebarBufferGeometry(
  tube: RebarTubeMeshBuffers,
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(tube.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(tube.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(tube.indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createTranslucentConcreteBoxMesh(
  boundsMm: BoundingBox3D,
  options?: { readonly colorHex?: number; readonly opacity?: number },
): THREE.Mesh {
  const sizeX = boundsMm.max.x - boundsMm.min.x;
  const sizeY = boundsMm.max.y - boundsMm.min.y;
  const sizeZ = boundsMm.max.z - boundsMm.min.z;
  if (sizeX <= 0 || sizeY <= 0 || sizeZ <= 0) {
    throw new RangeError('Concrete box dimensions must be strictly positive in X, Y, and Z.');
  }

  const geometry = new THREE.BoxGeometry(sizeX, sizeY, sizeZ);
  const material = new THREE.MeshStandardMaterial({
    color: options?.colorHex ?? 0x9ca3af,
    transparent: true,
    opacity: options?.opacity ?? 0.28,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(
    (boundsMm.min.x + boundsMm.max.x) / 2,
    (boundsMm.min.y + boundsMm.max.y) / 2,
    (boundsMm.min.z + boundsMm.max.z) / 2,
  );
  return mesh;
}

// ============================================================================
// ISOLATED-FOOTING 3D SCENE (PR-004: 3D visual representation). Pure payload
// -> Three.js scene construction + a self-contained viewport (camera, orbit,
// lights, resize) so Three.js never leaks into the desktop renderer code.
// Structural types pin `axumatic.isolated-footing.scene-3d/v1` (keep in sync
// with the module payload schema). Coordinates are canonical mm: local plan
// frame, origin at plan center, Z up from the footing bottom face.
// ============================================================================

export interface FootingScene3DPayloadV1 {
  readonly frame: string;
  readonly solids: readonly {
    readonly role: 'footing' | 'column' | 'pedestal' | 'blinding';
    readonly concreteGradeId: string | null;
    readonly cornersMm: readonly (readonly [number, number, number])[];
  }[];
  readonly rebarBars: readonly {
    readonly role?: 'mat-bar' | 'starter-bar';
    readonly mat?: 'bottom' | 'top' | 'none';
    readonly barMark: string;
    readonly direction: 'alongLength' | 'alongWidth' | 'vertical';
    readonly layer: 'lower' | 'upper' | 'single' | 'none';
    readonly barDiameterMm: number;
    readonly shapeKey: string;
    readonly centerlineMm: readonly (readonly [number, number, number])[];
  }[];
}

export interface FootingSceneColors {
  readonly footingColorHex: number;
  readonly columnColorHex: number;
  readonly mainBarColorHex: number;
  readonly distBarColorHex: number;
  /** Optional: starter/dowel bars (falls back to `mainBarColorHex`). */
  readonly starterBarColorHex?: number;
  readonly concreteOpacity: number;
}

const DARK_SCENE_COLORS: FootingSceneColors = {
  footingColorHex: 0x8d8680,
  columnColorHex: 0xa3988c,
  mainBarColorHex: 0xd0764a,
  distBarColorHex: 0x7fa8cf,
  starterBarColorHex: 0xc9a227,
  concreteOpacity: 0.22,
};

const LIGHT_SCENE_COLORS: FootingSceneColors = {
  footingColorHex: 0x6f6862,
  columnColorHex: 0x7d7268,
  mainBarColorHex: 0xb0502a,
  distBarColorHex: 0x2f6497,
  starterBarColorHex: 0x9a7b12,
  concreteOpacity: 0.3,
};

function boundsFromCorners(cornersMm: readonly (readonly [number, number, number])[]) {
  const xs = cornersMm.map((p) => p[0]);
  const ys = cornersMm.map((p) => p[1]);
  const zs = cornersMm.map((p) => p[2]);
  return {
    min: { x: Math.min(...xs), y: Math.min(...ys), z: Math.min(...zs) },
    max: { x: Math.max(...xs), y: Math.max(...ys), z: Math.max(...zs) },
  };
}

/** Builds a Three.js group (concrete envelopes + rebar tube meshes) from the scene-3d payload. */
export function createFootingSceneThreeGroup(
  scene: FootingScene3DPayloadV1,
  colors: FootingSceneColors = DARK_SCENE_COLORS,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'axumatic-footing-scene';

  for (const solid of scene.solids) {
    const boundsMm = boundsFromCorners(solid.cornersMm);
    const mesh = createTranslucentConcreteBoxMesh(boundsMm, {
      colorHex:
        solid.role === 'column' || solid.role === 'pedestal'
          ? colors.columnColorHex
          : colors.footingColorHex,
      opacity: colors.concreteOpacity,
    });
    mesh.name = `concrete-${solid.role}`;
    group.add(mesh);
  }

  for (const bar of scene.rebarBars) {
    const tube = buildRebarTubeMesh({
      centerlinePointsMm: bar.centerlineMm.map(([x, y, z]) => ({ x, y, z })),
      barDiameterMm: bar.barDiameterMm,
      radialSegments: 8,
      capEnds: true,
    });
    const geometry = createThreeRebarBufferGeometry(tube);
    const material = new THREE.MeshStandardMaterial({
      color:
        bar.role === 'starter-bar'
          ? (colors.starterBarColorHex ?? colors.mainBarColorHex)
          : bar.direction === 'alongLength'
            ? colors.mainBarColorHex
            : colors.distBarColorHex,
      metalness: 0.35,
      roughness: 0.55,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `bar-${bar.barMark}-${bar.layer}`;
    group.add(mesh);
  }

  return group;
}

export interface FootingSceneViewport {
  readonly canvas: HTMLCanvasElement;
  setTheme(theme: 'dark' | 'light'): void;
  dispose(): void;
}

/**
 * Mounts an interactive orbit viewport (pointer orbit + wheel zoom) into a
 * container element. Renderer background stays transparent so the app theme
 * shows through. All resources are released by `dispose()`.
 */
export function createFootingSceneViewport(
  container: HTMLElement,
  scene: FootingScene3DPayloadV1,
  options?: { readonly theme?: 'dark' | 'light' },
): FootingSceneViewport {
  let theme: 'dark' | 'light' = options?.theme ?? 'dark';
  let colors = theme === 'light' ? LIGHT_SCENE_COLORS : DARK_SCENE_COLORS;

  const width = Math.max(container.clientWidth, 2);
  const height = Math.max(container.clientHeight, 2);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height, false);
  renderer.setClearAlpha(0);
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';

  const threeScene = new THREE.Scene();
  const group = createFootingSceneThreeGroup(scene, colors);
  threeScene.add(group);

  // Fit camera target/radius to the model bounds.
  const bounds = new THREE.Box3().setFromObject(group);
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 1);

  const camera = new THREE.PerspectiveCamera(38, width / height, radius / 100, radius * 20);
  const spherical = new THREE.Spherical(radius * 2.1, Math.PI / 3.1, Math.PI / 5);
  const updateCamera = () => {
    camera.position.setFromSpherical(spherical).add(center);
    camera.lookAt(center);
  };
  updateCamera();

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x3a2c22, theme === 'light' ? 1.15 : 0.9);
  const keyLight = new THREE.DirectionalLight(0xffffff, theme === 'light' ? 1.6 : 1.15);
  keyLight.position.set(radius * 2, radius * 3, radius * 2.4);
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.35);
  fillLight.position.set(-radius * 2, radius, -radius * 2);
  threeScene.add(hemisphere, keyLight, fillLight);

  // --- Pointer orbit + wheel zoom ---
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const onPointerDown = (event: PointerEvent) => {
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    renderer.domElement.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    spherical.theta -= (event.clientX - lastX) * 0.008;
    spherical.phi = Math.min(Math.PI - 0.08, Math.max(0.08, spherical.phi - (event.clientY - lastY) * 0.008));
    lastX = event.clientX;
    lastY = event.clientY;
    updateCamera();
  };
  const onPointerUp = (event: PointerEvent) => {
    dragging = false;
    try {
      renderer.domElement.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture already released.
    }
  };
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    spherical.radius = Math.min(radius * 8, Math.max(radius * 0.6, spherical.radius * (event.deltaY > 0 ? 1.12 : 0.89)));
    updateCamera();
  };
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', onPointerUp);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

  const resizeObserver = new ResizeObserver(() => {
    const w = Math.max(container.clientWidth, 2);
    const h = Math.max(container.clientHeight, 2);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });
  resizeObserver.observe(container);

  let frame = 0;
  const renderLoop = () => {
    frame = window.requestAnimationFrame(renderLoop);
    renderer.render(threeScene, camera);
  };
  renderLoop();

  const disposeMaterial = (material: THREE.Material | THREE.Material[]) => {
    for (const entry of Array.isArray(material) ? material : [material]) entry.dispose();
  };

  return Object.freeze({
    canvas: renderer.domElement,
    setTheme(next: 'dark' | 'light') {
      theme = next;
      colors = theme === 'light' ? LIGHT_SCENE_COLORS : DARK_SCENE_COLORS;
      hemisphere.intensity = theme === 'light' ? 1.15 : 0.9;
      keyLight.intensity = theme === 'light' ? 1.6 : 1.15;
      for (const child of group.children) {
        if (!(child instanceof THREE.Mesh)) continue;
        const material = child.material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial;
        if (child.name.startsWith('concrete-footing')) material.color.setHex(colors.footingColorHex);
        if (child.name.startsWith('concrete-column')) material.color.setHex(colors.columnColorHex);
        if (child.name.startsWith('bar-')) {
          // Direction coding preserved from the original build (main = alongLength).
          if ((material.color.getHex() & 0xffffff) === DARK_SCENE_COLORS.mainBarColorHex || material.color.getHex() === LIGHT_SCENE_COLORS.mainBarColorHex) {
            material.color.setHex(colors.mainBarColorHex);
          } else {
            material.color.setHex(colors.distBarColorHex);
          }
        }
        material.opacity = child.name.startsWith('concrete') ? colors.concreteOpacity : 1;
      }
    },
    dispose() {
      window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      group.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          disposeMaterial(child.material);
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  });
}
