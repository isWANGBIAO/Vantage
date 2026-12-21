import { createGPU } from './avatarGPU.js';
import { cameraRows, frameView, measureFrame, moveView, zoomView } from './avatarView.js';
import { selectParts, initialLook } from './avatarModel.js';

function createSoftware(canvas, model, onError, onReady) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  const worker = new Worker(new URL('./avatarWorker.js', import.meta.url), { type: 'module' });
  try {
    worker.postMessage({ geometry: model.parts });
  } catch (error) {
    worker.terminate();
    throw error;
  }
  let busy = false, next = null;
  function send(frame) {
    busy = true;
    worker.postMessage(frame);
  }
  worker.onerror = onError;
  worker.onmessage = ({ data: { width, height, pixels } }) => {
    busy = false;
    if (canvas.width === width && canvas.height === height) {
      context.putImageData(new ImageData(pixels, width, height), 0, 0);
      onReady();
    }
    if (next) {
      send(next);
      next = null;
    }
  };
  return {
    draw(rows, parts) {
      const frame = { width: canvas.width, height: canvas.height, rows,
        items: parts.map(({ name, tint }) => ({ name, tint })) };
      if (busy) next = frame;
      else send(frame);
    },
    dispose: () => worker.terminate(),
  };
}

// No idle render loop. All interactions in the same animation frame coalesce.
export function startStudio(host, model, status) {
  const frame = measureFrame(model.parts);
  let view = frameView(frame, 'front');
  let visible = selectParts(model, initialLook, 'skin');
  let canvas, renderer, pending, deadline, stopped = false, software = false, notified = false;
  function ready() {
    if (!stopped && !notified) {
      clearTimeout(deadline);
      notified = true;
      status(software ? 'software' : 'ready');
    }
  }
  function fail() {
    if (stopped) return;
    dispose();
    status('failed');
  }
  function newCanvas() {
    canvas = document.createElement('canvas');
    host.replaceChildren(canvas);
  }
  function fallback() {
    if (stopped || software) return;
    clearTimeout(deadline);
    renderer?.dispose();
    software = true;
    notified = false;
    try {
      newCanvas();
      renderer = createSoftware(canvas, model, fail, ready);
      deadline = setTimeout(fail, 12000);
      invalidate();
    } catch { fail(); }
  }
  function render() {
    pending = 0;
    if (stopped || !renderer) return;
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    host.toggleAttribute('data-close', view.zoom > 1.15 || Math.abs(view.y) > .1);
    const scale = Math.min(window.devicePixelRatio || 1, (software ? 1100 : 2200) / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    try {
      renderer.draw(cameraRows(view, width / height), visible);
      if (!software) ready();
    } catch {
      if (software) fail();
      else fallback();
    }
  }
  function invalidate() {
    if (!pending && !stopped) pending = requestAnimationFrame(render);
  }
  const observer = new ResizeObserver(invalidate);
  observer.observe(host);
  const zoom = (factor, x, y) => {
    view = zoomView(view, factor, x, y);
    invalidate();
  };
  const wheel = event => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const rect = host.getBoundingClientRect();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    zoom(Math.exp(-Math.sign(delta) * Math.min(.22, Math.abs(delta) / 500)),
      (event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height);
  };
  const move = (dx, dy, pan = false) => {
    view = moveView(view, dx, dy, pan);
    invalidate();
  };
  host.addEventListener('wheel', wheel, { passive: false });
  function dispose() {
    stopped = true;
    clearTimeout(deadline);
    cancelAnimationFrame(pending);
    observer.disconnect();
    host.removeEventListener('wheel', wheel);
    renderer?.dispose();
    host.replaceChildren();
  }
  newCanvas();
  deadline = setTimeout(fallback, 5000);
  createGPU(canvas, fallback).then(gpu => {
    if (stopped || software) return gpu.dispose();
    renderer = gpu;
    invalidate();
  }).catch(fallback);
  return {
    dispose, zoom, move,
    aim(preset) {
      view = frameView(frame, preset);
      invalidate();
    },
    dress(look, layer) {
      visible = selectParts(model, look, layer);
      invalidate();
    },
  };
}
