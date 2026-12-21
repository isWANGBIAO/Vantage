import { linearTint } from './avatarView.js';

// Only a visible studio acquires a device. Vantage's global WebGL / OpenCL
// settings are unchanged. Geometry and uniforms never come from external URLs.
const shader = `
struct State {
  right: vec4f, up: vec4f, depth: vec4f,
  nx: vec4f, ny: vec4f, nz: vec4f, tint: vec4f
}
@group(0) @binding(0) var<uniform> u: State;
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) color: vec3f
}
@vertex fn vertex(@location(0) pos: vec3f, @location(1) n: vec3f, @location(2) c: vec4f) -> Vertex {
  let p = vec4f(pos, 1.);
  return Vertex(vec4f(dot(u.right,p), dot(u.up,p), dot(u.depth,p), 1.),
    vec3f(dot(u.nx.xyz,n), dot(u.ny.xyz,n), dot(u.nz.xyz,n)), c.rgb * u.tint.rgb);
}
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let n = normalize(v.normal);
  let primary = max(0., dot(n, normalize(vec3f(-.46,.68,.79))));
  let fill = max(0., dot(n, normalize(vec3f(.82,.2,.45))));
  let edge = pow(max(0., dot(n, normalize(vec3f(.6,.6,-.7)))), 3.);
  let highlight = pow(max(0., dot(n, normalize(vec3f(-.35,.41,1.)))), 24.);
  let lighting = .35 + .14*n.y + .68 * primary + .26 * fill;
  let radiance = v.color * lighting + .13 * edge + u.tint.a * highlight;
  let rgb = 1.055 * pow(max(radiance, vec3f(0.)), vec3f(1./2.4)) - .055;
  return vec4f(select(rgb, 12.92 * radiance, radiance < vec3f(.0031308)), 1.);
}`;

function createItem(device, pipeline, part) {
  const buffer = (data, usage) => {
    const result = device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true });
    new data.constructor(result.getMappedRange()).set(data);
    result.unmap();
    return result;
  };
  const vertices = [part.positions, part.normals, part.colors].map(v => buffer(v, GPUBufferUsage.VERTEX));
  const indices = buffer(part.triangles, GPUBufferUsage.INDEX);
  const uniform = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }],
  });
  return { vertices, indices, uniform, group };
}

export async function createGPU(canvas, onLost) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('No adapter');
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  const items = new Map();
  let depth, color, closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    color?.destroy();
    depth?.destroy();
    items.clear();
    context?.unconfigure();
    device.destroy();
  };
  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'premultiplied' });
    const module = device.createShaderModule({ code: shader });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module, entryPoint: 'vertex',
        buffers: ['float32x3', 'float32x3', 'unorm16x4'].map((format, shaderLocation) => ({
          arrayStride: shaderLocation === 2 ? 8 : 12, attributes: [{ format, offset: 0, shaderLocation }],
        })),
      },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: 4 },
    });
    device.lost.then(() => { if (!closed) onLost(); });
    device.addEventListener('uncapturederror', () => { if (!closed) onLost(); });
    function draw(rows, parts) {
      if (closed) return;
      if (!depth || canvas.width !== depth.width || canvas.height !== depth.height) {
        depth?.destroy();
        color?.destroy();
        const texture = format => device.createTexture({
          format, size: [canvas.width, canvas.height], sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
        depth = texture('depth24plus');
        color = texture(format);
      }
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: color.createView(), resolveTarget: context.getCurrentTexture().createView(),
          clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'discard',
        }],
        depthStencilAttachment: {
          view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard',
        },
      });
      pass.setPipeline(pipeline);
      for (const part of parts) {
        if (!items.has(part.name)) items.set(part.name, createItem(device, pipeline, part));
        const item = items.get(part.name);
        const gloss = part.group === 'Eyes' ? .055 : part.group.startsWith('Hair') ? .003 : .012;
        device.queue.writeBuffer(item.uniform, 0, new Float32Array([...rows, ...linearTint(part.tint), gloss]));
        pass.setBindGroup(0, item.group);
        item.vertices.forEach((buffer, i) => pass.setVertexBuffer(i, buffer));
        pass.setIndexBuffer(item.indices, 'uint32');
        pass.drawIndexed(part.triangles.length);
      }
      pass.end();
      device.queue.submit([encoder.finish()]);
    }
    return { draw, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
