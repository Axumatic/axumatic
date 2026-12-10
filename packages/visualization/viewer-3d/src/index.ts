/**
 * 3D Structural Concrete & Rebar Cage Viewer adapter (`@axumatic/viewer-3d`, `ADR-0003`, `ADR-0004`).
 * Converts pure `@axumatic/engineering-geometry` `RebarTubeMeshBuffers` and concrete envelopes
 * into `THREE.BufferGeometry` / `THREE.Group` scene graphs without leaking Three.js into engineering packages.
 */

import type { BoundingBox3D, RebarTubeMeshBuffers } from '@axumatic/engineering-geometry';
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
