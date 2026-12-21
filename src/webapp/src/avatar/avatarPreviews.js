import { measureFrame, cameraRows, frameView } from './avatarView.js';
import { optionsFor, palette } from './avatarModel.js';

const tones = {
  TopTee: 'spruce', TopPolo: 'mist', TopSweat: 'clay',
  BottomLong: 'slate', BottomShort: 'sand', Shorts: 'indigo', Slides: 'mist',
};

// Draw the catalogue once from the exact local meshes; never write thumbnails
// to disk. A preview failure leaves the named choices usable.
const createWorker = () => new Worker(new URL('./avatarWorker.js', import.meta.url), { type: 'module' });

export function paintPreviews(host, model, makeWorker = createWorker) {
  const renders = previews(model);
  let worker;
  const stop = () => worker?.terminate();
  try {
    worker = makeWorker();
    worker.postMessage({ geometry: model.parts });
    for (const item of renders) worker.postMessage(item);
  } catch {
    stop();
    return;
  }
  let pending = renders.length;
  worker.onerror = stop;
  worker.onmessage = ({ data: { name, pixels, width, height } }) => {
    const canvas = host.querySelector('canvas[data-item="' + name + '"]');
    if (canvas) {
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d')?.putImageData(new ImageData(pixels, width, height), 0, 0);
    }
    if (--pending === 0) stop();
  };
  return stop;
}

export function previews(model) {
  const frame = measureFrame(model.parts);
  return Object.values(optionsFor(model)).flat().filter(name => name !== 'none').map(name => {
    const hair = name.startsWith('Hair');
    const shoes = ['Slides', 'Sneakers'].includes(name);
    const parts = model.parts.filter(p => p.group === name || (hair &&
      ['Head', 'Brows', 'Lashes', 'Stubble', 'Eyes'].includes(p.group)));
    const view = frameView(frame, hair ? 'face' : 'front');
    view.yaw = hair ? .24 : shoes ? .63 : -.17;
    view.pitch = shoes ? .6 : .05;
    if (hair) view.zoom = 5.7;
    else {
      let lo = Infinity, hi = -Infinity, span = 0;
      for (const { positions } of parts) {
        for (let i = 0; i < positions.length; i += 3) {
          lo = Math.min(lo, positions[i + 1]);
          hi = Math.max(hi, positions[i + 1]);
          span = Math.max(span, Math.abs(positions[i]));
        }
      }
      view.center = (hi + lo) / 2;
      view.height = Math.max(.01, hi - lo, 1.6 * span, shoes ? .35 * frame.height : 0);
    }
    return { name, rows: cameraRows(view, 1.2), width: 192, height: 160,
      items: parts.map(p => ({ name: p.name, tint: p.fixed ? null : palette[tones[name]] })) };
  });
}
