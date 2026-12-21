const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function measureFrame(parts) {
  let height = 0, low = Infinity, high = -Infinity, near = -Infinity, far = Infinity;
  for (const { group, positions } of parts) {
    if (group !== 'Head' && !group.startsWith('Hair')) continue;
    for (let i = 0; i < positions.length; i += 3) {
      height = Math.max(height, positions[i + 1]);
      if (group === 'Head') {
        low = Math.min(low, positions[i + 1]);
        high = Math.max(high, positions[i + 1]);
        far = Math.min(far, positions[i + 2]);
        near = Math.max(near, positions[i + 2]);
      }
    }
  }
  return { height: Math.max(height, .1), headCenter: (low + high) / 2, depth: (near + far) / 2 };
}

export function frameView(model, preset) {
  const face = preset === 'face';
  return {
    yaw: ({ front: 0, side: Math.PI / 2, back: Math.PI, face: 0 })[preset] ?? 0,
    pitch: 0, zoom: face ? 4.1 : 1, x: 0, y: 0,
    center: face ? model.headCenter : model.height * .5, depth: model.depth,
    height: model.height,
  };
}

export function moveView(view, dx, dy, pan) {
  return pan
    ? { ...view, x: clamp(view.x + dx * 2, -1, 1), y: clamp(view.y - dy * 2, -view.zoom, view.zoom) }
    : { ...view, yaw: (view.yaw - dx * Math.PI * 2) % (Math.PI * 2), pitch: clamp(view.pitch + dy * Math.PI, -1.35, 1.35) };
}

export function zoomView(view, factor, x = 0, y = 0) {
  const zoom = clamp(view.zoom * factor, .65, 10);
  const ratio = zoom / view.zoom;
  return { ...view, zoom, x: clamp(x + (view.x - x) * ratio, -1, 1),
    y: clamp(y + (view.y - y) * ratio, -zoom, zoom) };
}

// Orthographic object-to-clip rows. Both render paths use the same camera.
export function cameraRows(view, aspect) {
  const { yaw, pitch, zoom, center, height, depth, x, y } = view;
  const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const sy = zoom / Math.max(height * .555, height * .21 / aspect);
  const sx = sy / aspect;
  const sz = -.15;
  return [
    c * sx, 0, -s * sx, x + depth * s * sx,
    -s * sp * sy, cp * sy, -c * sp * sy, y + (depth * c * sp - center * cp) * sy,
    s * cp * sz, sp * sz, c * cp * sz, .5 - (center * sp + depth * c * cp) * sz,
    c, 0, -s, 0, -s * sp, cp, -c * sp, 0, s * cp, sp, c * cp, 0,
  ];
}

export function linearTint(hex) {
  return hex ? [1, 3, 5].map(i => ((parseInt(hex.slice(i, i + 2), 16) / 255 + .055) / 1.055) ** 2.4) : [1, 1, 1];
}
