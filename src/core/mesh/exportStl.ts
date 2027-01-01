/**
 * Generates a standard little-endian Binary STL buffer from an indexed Z-up solid mesh.
 * Output coordinates are in millimeters with Z-up, ready to drop directly on a 3D printer build plate.
 */
export function encodeBinaryStl(
  positions: Float32Array,
  indices: Uint32Array,
  headerLabel = 'Topo by Friesen Gear Watertight Terrain STL (mm, Z-up)'
): ArrayBuffer {
  const triCount = Math.floor(indices.length / 3);
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);

  // 80-byte ASCII header
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(headerLabel);
  const byteArr = new Uint8Array(buffer, 0, 80);
  byteArr.set(headerBytes.subarray(0, 80));

  // Triangle count
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;

    const ax = positions[i0];
    const ay = positions[i0 + 1];
    const az = positions[i0 + 2];

    const bx = positions[i1];
    const by = positions[i1 + 1];
    const bz = positions[i1 + 2];

    const cx = positions[i2];
    const cy = positions[i2 + 1];
    const cz = positions[i2 + 2];

    // Outward unit normal via right-hand cross product (b - a) x (c - a)
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    }

    // Normal
    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);
    // Vertex 1
    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);
    // Vertex 2
    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);
    // Vertex 3
    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);
    // Attribute byte count
    view.setUint16(offset + 48, 0, true);

    offset += 50;
  }

  return buffer;
}

/** Trigger browser download of a Binary STL ArrayBuffer */
export function downloadBinaryStl(buffer: ArrayBuffer, fileName: string): void {
  const safeName = fileName.endsWith('.stl') ? fileName : `${fileName}.stl`;
  const blob = new Blob([buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ManifoldCheckResult {
  watertight: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  signedVolumeMm3: number;
  eulerCharacteristic: number;
}

/**
 * Verifies topological manifoldness & watertightness of an indexed mesh:
 * every directed half-edge (u -> v) must appear once and have an exact opposite (v -> u).
 */
export function verifyManifoldSolid(positions: Float32Array, indices: Uint32Array): ManifoldCheckResult {
  const directedCounts = new Map<string, number>();
  const undirectedEdges = new Set<string>();
  const usedVerts = new Set<number>();
  const triCount = Math.floor(indices.length / 3);
  let signedVolume6 = 0;

  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    usedVerts.add(a);
    usedVerts.add(b);
    usedVerts.add(c);

    const pairs: Array<[number, number]> = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      const dk = `${u}:${v}`;
      directedCounts.set(dk, (directedCounts.get(dk) ?? 0) + 1);
      const uk = u < v ? `${u}-${v}` : `${v}-${u}`;
      undirectedEdges.add(uk);
    }

    // Signed volume contribution: dot(a, cross(b, c)) / 6
    const ax = positions[a * 3];
    const ay = positions[a * 3 + 1];
    const az = positions[a * 3 + 2];
    const bx = positions[b * 3];
    const by = positions[b * 3 + 1];
    const bz = positions[b * 3 + 2];
    const cx = positions[c * 3];
    const cy = positions[c * 3 + 1];
    const cz = positions[c * 3 + 2];

    signedVolume6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;

  for (const [dk, count] of directedCounts.entries()) {
    if (count > 1) {
      nonManifoldEdges++;
    }
    const [u, v] = dk.split(':');
    const opp = `${v}:${u}`;
    if (!directedCounts.has(opp)) {
      boundaryEdges++;
    }
  }

  const V = usedVerts.size;
  const E = undirectedEdges.size;
  const F = triCount;
  const eulerCharacteristic = V - E + F;
  const signedVolumeMm3 = signedVolume6 / 6;

  return {
    watertight: boundaryEdges === 0 && nonManifoldEdges === 0 && signedVolumeMm3 > 0,
    boundaryEdges,
    nonManifoldEdges,
    signedVolumeMm3,
    eulerCharacteristic,
  };
}
