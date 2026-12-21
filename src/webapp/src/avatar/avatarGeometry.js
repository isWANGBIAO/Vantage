// Vantage avatar v1 is a small, self-contained subset of GLB 2.0. Coordinates
// are already in a common Y-up, metre-scale rest pose. No URL/texture loader,
// scene scripts, extensions, arbitrary transforms or material code are needed.
export const MAX_BYTES = 64 * 1024 * 1024;

function requireValid(condition) {
  if (!condition) throw new Error('Invalid local avatar');
}

export function decodeGeometry(bytes) {
  requireValid(bytes instanceof ArrayBuffer && bytes.byteLength >= 32 && bytes.byteLength <= MAX_BYTES);
  const view = new DataView(bytes);
  const u32 = offset => view.getUint32(offset, true);
  requireValid(u32(0) === 0x46546c67 && u32(4) === 2 && u32(8) === bytes.byteLength);
  const size = u32(12);
  requireValid(size <= 1024 * 1024 && size % 4 === 0 && u32(16) === 0x4e4f534a);
  const base = 28 + size;
  const binSize = bytes.byteLength - base;
  requireValid(binSize > 0 && u32(base - 8) === binSize && u32(base - 4) === 0x004e4942);
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, size)));
  requireValid(data.asset?.version === '2.0' && data.asset.extras?.vantageAvatar === 1);
  requireValid(!data.images && !data.textures && !data.extensionsRequired && !data.extensionsUsed);
  requireValid(data.buffers?.length === 1 && !('uri' in data.buffers[0]) && data.buffers[0].byteLength === binSize);
  requireValid(Array.isArray(data.meshes) && data.meshes.length > 0 && data.meshes.length <= 192);
  requireValid(Array.isArray(data.bufferViews) && Array.isArray(data.accessors));

  function read(index, type, componentType, ArrayType, width, count) {
    const a = data.accessors[index];
    requireValid(Number.isInteger(index) && a?.type === type && a.componentType === componentType);
    requireValid(Number.isSafeInteger(a.count) && a.count > 0 && (!count || a.count === count));
    requireValid(!a.sparse && !a.byteOffset && (a.normalized ?? false) === (componentType === 5123));
    const range = data.bufferViews[a.bufferView];
    requireValid(Number.isInteger(a.bufferView) && range?.buffer === 0 && !range.byteStride);
    const offset = range.byteOffset ?? 0;
    requireValid(Number.isSafeInteger(offset) && offset >= 0 && offset % 4 === 0);
    requireValid(range.byteLength === a.count * width * ArrayType.BYTES_PER_ELEMENT && offset + range.byteLength <= binSize);
    return new ArrayType(bytes, base + offset, a.count * width);
  }

  const seen = new Set();
  let budget = MAX_BYTES;
  return data.meshes.map(mesh => {
    const name = mesh.name;
    requireValid(typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,95}$/.test(name) && !seen.has(name));
    seen.add(name);
    requireValid(mesh.primitives?.length === 1);
    const { attributes, indices, mode = 4 } = mesh.primitives[0];
    requireValid(mode === 4);
    const positions = read(attributes.POSITION, 'VEC3', 5126, Float32Array, 3);
    const count = positions.length / 3;
    const normals = read(attributes.NORMAL, 'VEC3', 5126, Float32Array, 3, count);
    const colors = read(attributes.COLOR_0, 'VEC4', 5123, Uint16Array, 4, count);
    const triangles = read(indices, 'SCALAR', 5125, Uint32Array, 1);
    budget -= positions.byteLength + normals.byteLength + colors.byteLength + triangles.byteLength;
    requireValid(budget >= 0 && triangles.length % 3 === 0);
    for (let i = 0; i < triangles.length; i++) requireValid(triangles[i] < count);
    for (let i = 0; i < positions.length; i++) {
      requireValid(Math.abs(positions[i]) <= 4 && Math.abs(normals[i]) <= 1.001);
    }
    const [group, detail = ''] = name.split('__');
    return { name, group, fixed: detail.startsWith('fixed'), positions, normals, colors, triangles };
  });
}
