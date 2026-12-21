const fs = require('node:fs/promises');
const path = require('node:path');

// No renderer path, file URL, backend route or arbitrary filesystem access.
async function readAvatar(dataDir) {
  const invalid = { status: 'invalid' };
  let file;
  try {
    let dir = dataDir;
    for (const child of ['models', 'avatar']) {
      dir = path.join(dir, child);
      if (!(await fs.lstat(dir)).isDirectory()) return invalid;
    }
    const target = path.join(dir, 'avatar.glb');
    const before = await fs.lstat(target);
    if (!before.isFile() || before.nlink !== 1 || before.size < 32 || before.size > 64 * 1024 * 1024) return invalid;
    file = await fs.open(target, 'r');
    const stat = await file.stat();
    if (stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size || !stat.isFile()) return invalid;
    const bytes = new ArrayBuffer(stat.size);
    const header = new DataView(bytes);
    const { bytesRead } = await file.read(new Uint8Array(bytes, 0, 12));
    if (bytesRead !== 12 || header.getUint32(0, true) !== 0x46546c67 ||
        header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== stat.size) return invalid;
    for (let offset = 12; offset < stat.size;) {
      const chunk = await file.read(new Uint8Array(bytes, offset));
      if (!chunk.bytesRead) return invalid;
      offset += chunk.bytesRead;
    }
    return { status: 'ok', bytes };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'missing' : 'unavailable' };
  } finally {
    await file?.close().catch(() => {});
  }
}

module.exports = { readAvatar };
