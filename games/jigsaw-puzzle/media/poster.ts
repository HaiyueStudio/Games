// HYA's native RTT stores encoded RGBA. Keep that representation through the
// downsample, with four bilinear samples covering each output pixel.
const downsample = /* wgsl */ `
struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Vertex {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Vertex(vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1), uv);
}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var filtering: sampler;
@fragment fn fs(input: Vertex) -> @location(0) vec4f {
  let uv = input.uv;
  let d = fwidth(uv) * 0.25;
  let e = vec2f(d.x, -d.y);
  return (textureSample(source, filtering, uv + d) + textureSample(source, filtering, uv - d)
        + textureSample(source, filtering, uv + e) + textureSample(source, filtering, uv - e)) * 0.25;
}`;

function resize(device: GPUDevice, encoder: GPUCommandEncoder, source: GPUTexture, target: GPUTexture) {
  const module = device.createShaderModule({ label: 'Jigsaw HYA poster resize', code: downsample });
  const pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format: target.format }] } });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
    { binding: 0, resource: source.createView() },
    { binding: 1, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
  ] });
  const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }] });
  pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end();
}

export async function readPoster(device: GPUDevice, source: GPUTexture, maxDimension = Infinity): Promise<HTMLCanvasElement> {
  const ratio = Math.min(1, maxDimension / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * ratio)), height = Math.max(1, Math.round(source.height * ratio));
  const pitch = Math.ceil(width * 4 / 256) * 256;
  const buffer = device.createBuffer({ label: 'Jigsaw HYA import poster', size: pitch * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  let small: GPUTexture | undefined;
  try {
    const encoder = device.createCommandEncoder();
    if (ratio < 1) {
      small = device.createTexture({ label: 'Jigsaw HYA resized poster', size: [width, height], format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
      resize(device, encoder, source, small);
    }
    encoder.copyTextureToBuffer({ texture: small ?? source }, { buffer, bytesPerRow: pitch }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(buffer.getMappedRange()), pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) pixels.set(bytes.subarray(y * pitch, y * pitch + width * 4), y * width * 4);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);
    return canvas;
  } finally { small?.destroy(); buffer.destroy(); }
}
