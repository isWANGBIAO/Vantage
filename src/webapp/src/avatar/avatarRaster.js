import { linearTint } from './avatarView.js';

// On machines without WebGPU the same mesh is rasterized off the UI thread.
// No driver flags, network-based fallbacks or native dependencies are needed.
const srgb = Uint8ClampedArray.from({ length: 4096 }, (_, i) => {
  const v = i / 4095;
  return 255 * (v < .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055);
});

export function rasterize(w, h, r, parts) {
  const depth = new Float32Array(w * h).fill(Infinity);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (const { positions, normals, colors, triangles, tint } of parts) {
    const dye = linearTint(tint);
    const v = new Float32Array(positions.length * 2);
    for (let i = 0; i < positions.length; i += 3) {
      const k = i * 2, x = positions[i], y = positions[i + 1], z = positions[i + 2];
      v[k] = (1 + r[0]*x + r[1]*y + r[2]*z + r[3]) * w * .5;
      v[k + 1] = (1 - r[4]*x - r[5]*y - r[6]*z - r[7]) * h * .5;
      v[k + 2] = r[8]*x + r[9]*y + r[10]*z + r[11];
      const a = normals[i], b = normals[i+1], c = normals[i+2];
      const nx = r[12]*a + r[13]*b + r[14]*c;
      const ny = r[16]*a + r[17]*b + r[18]*c;
      const nz = r[20]*a + r[21]*b + r[22]*c;
      const light = .35 + .14*ny + .68*Math.max(0, -.4*nx + .59*ny + .69*nz)
        + .26*Math.max(0, .86*nx + .21*ny + .47*nz);
      for (let ch = 0; ch < 3; ch++) {
        const value = colors[i / 3 * 4 + ch] * dye[ch] * light / 16;
        v[k + ch + 3] = srgb[Math.min(4095, value | 0)];
      }
    }
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i]*6, b = triangles[i+1]*6, c = triangles[i+2]*6;
      const x0 = v[a], y0 = v[a+1], x1 = v[b], y1 = v[b+1], x2 = v[c], y2 = v[c+1];
      const left = Math.max(0, Math.ceil(Math.min(x0,x1,x2) - .5));
      const right = Math.min(w-1, Math.floor(Math.max(x0,x1,x2) - .5));
      const top = Math.max(0, Math.ceil(Math.min(y0,y1,y2) - .5));
      const bottom = Math.min(h-1, Math.floor(Math.max(y0,y1,y2) - .5));
      if (left > right || top > bottom) continue;
      const det = (y1-y2)*(x0-x2) + (x2-x1)*(y0-y2);
      if (Math.abs(det) < 1e-7) continue;
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
          const u = ((y1-y2)*(x+.5-x2) + (x2-x1)*(y+.5-y2)) / det;
          const t = ((y2-y0)*(x+.5-x2) + (x0-x2)*(y+.5-y2)) / det;
          const f = 1-u-t;
          if (u < 0 || t < 0 || f < 0) continue;
          const z = v[a+2]*u + v[b+2]*t + v[c+2]*f;
          const px = y*w+x;
          if (z >= depth[px]) continue;
          depth[px] = z;
          for (let j = 3; j < 6; j++) rgba[px*4+j-3] = u*v[a+j] + t*v[b+j] + f*v[c+j];
          rgba[px*4+3] = 255;
        }
      }
    }
  }
  return rgba;
}
