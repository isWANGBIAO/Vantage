import { rasterize } from './avatarRaster.js';

let geometry;
self.onmessage = ({ data }) => {
  if (data.geometry) {
    geometry = new Map(data.geometry.map(part => [part.name, part]));
    return;
  }
  const { width, height, rows, items, name } = data;
  const parts = items.map(({ name, tint }) => ({ ...geometry.get(name), tint }));
  const pixels = rasterize(width, height, rows, parts);
  self.postMessage({ width, height, pixels, name }, [pixels.buffer]);
};
