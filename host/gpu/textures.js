// Turns a `setTexture` source into a GPUTexture with a full mip chain.
import { MIP_SHADER } from './shaders.js';

/** The device features compressed textures need. Ask for whichever the adapter has. */
export const COMPRESSION = ['texture-compression-astc', 'texture-compression-etc2', 'texture-compression-bc'];

// WebGL's names for the same formats, since a loader may speak either.
const FROM_GL = {
  0x8058: 'rgba8unorm', 0x8c43: 'rgba8unorm-srgb', 0x1908: 'rgba8unorm-srgb',
  0x9274: 'etc2-rgb8unorm', 0x9275: 'etc2-rgb8unorm-srgb', 0x9276: 'etc2-rgb8a1unorm', 0x9277: 'etc2-rgb8a1unorm-srgb',
  0x9278: 'etc2-rgba8unorm', 0x9279: 'etc2-rgba8unorm-srgb', 0x9270: 'eac-r11unorm', 0x9272: 'eac-rg11unorm',
  0x83f1: 'bc1-rgba-unorm', 0x8c4d: 'bc1-rgba-unorm-srgb', 0x83f3: 'bc3-rgba-unorm', 0x8c4f: 'bc3-rgba-unorm-srgb',
  0x8dbb: 'bc4-r-unorm', 0x8dbd: 'bc5-rg-unorm', 0x8e8c: 'bc7-rgba-unorm', 0x8e8d: 'bc7-rgba-unorm-srgb',
};
const ASTC_BLOCKS = [
  '4x4', '5x4', '5x5', '6x5', '6x6', '8x5', '8x6', '8x8', '10x5', '10x6', '10x8', '10x10', '12x10', '12x12',
];
ASTC_BLOCKS.forEach((block, i) => {
  FROM_GL[0x93b0 + i] = `astc-${block}-unorm`;
  FROM_GL[0x93d0 + i] = `astc-${block}-unorm-srgb`;
});

/** `format` as WebGPU names it, with its block size, or null if it isn't one we can upload. */
export function describeFormat(format) {
  const name = typeof format === 'number' ? FROM_GL[format] : format;
  if (!name) return null;
  if (name.startsWith('rgba8unorm')) return { name, width: 1, height: 1, bytes: 4, feature: null };
  const astc = /^astc-(\d+)x(\d+)-/.exec(name);
  if (astc) return { name, width: +astc[1], height: +astc[2], bytes: 16, feature: COMPRESSION[0] };
  if (/^(etc2|eac)-/.test(name)) {
    const bytes = /rgba8unorm|rg11/.test(name) ? 16 : 8;
    return { name, width: 4, height: 4, bytes, feature: COMPRESSION[1] };
  }
  if (/^bc[1-7]-/.test(name)) return { name, width: 4, height: 4, bytes: /^bc[14]/.test(name) ? 8 : 16, feature: COMPRESSION[2] };
  return null;
}

export class TextureMaker {
  constructor(device) {
    this.device = device;
    this.module = device.createShaderModule({ label: 'mips', code: MIP_SHADER });
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    this.pipelines = {};
  }

  /** Compiles the mip pipelines early, so the first image doesn't wait for them. */
  prepare() {
    return Promise.all(['rgba8unorm-srgb', 'r8unorm', 'rgba8unorm'].map(async (format) => {
      this.pipelines[format] = await this.device.createRenderPipelineAsync(this.#mipPipeline(format));
    }));
  }

  #mipPipeline(format) {
    const { module } = this;
    return { label: 'mips', layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format }] } };
  }

  /** A 1x1 texture, for what hasn't loaded. */
  solid(label, r, g, b, a) {
    const { COPY_DST, TEXTURE_BINDING } = GPUTextureUsage;
    const texture = this.device.createTexture({ label, size: [1, 1], format: 'rgba8unorm', usage: COPY_DST | TEXTURE_BINDING });
    this.device.queue.writeTexture({ texture }, new Uint8Array([r, g, b, a]), {}, [1, 1]);
    return texture;
  }

  /** A square of plain numbers, with mips. */
  pattern(label, size, bytes) {
    const { COPY_DST, TEXTURE_BINDING, RENDER_ATTACHMENT } = GPUTextureUsage;
    const texture = this.device.createTexture({
      label, size: [size, size], format: 'rgba8unorm', mipLevelCount: 32 - Math.clz32(size),
      usage: COPY_DST | TEXTURE_BINDING | RENDER_ATTACHMENT,
    });
    this.device.queue.writeTexture({ texture }, bytes, { bytesPerRow: size * 4 }, [size, size]);
    this.#fillMips(texture);
    return texture;
  }

  /**
   * `font` marks a distance field, not colour: no sRGB curve, and only the first few mips, because in
   * smaller ones neighbouring glyphs run together. `old` is refilled if it fits, which suits a canvas
   * or a video that is set again and again.
   */
  make(label, source, font, old) {
    return source.levels ? this.#levels(label, source) : this.#image(label, source, font, old);
  }

  #image(label, source, font, old) {
    const { device } = this;
    const { width, height } = source;
    if (!width || !height) throw new Error(`${label} has no pixels; was its ImageBitmap closed?`);
    const { COPY_DST, TEXTURE_BINDING, RENDER_ATTACHMENT } = GPUTextureUsage;
    const format = font ? 'r8unorm' : 'rgba8unorm-srgb';
    const fits = old && old.width === width && old.height === height && old.format === format;
    const texture = fits ? old : device.createTexture({
      label,
      size: [width, height],
      format,
      mipLevelCount: Math.min(32 - Math.clz32(Math.max(width, height)), font ? 3 : 32),
      usage: COPY_DST | TEXTURE_BINDING | RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture({ source }, { texture }, [width, height]);
    this.#fillMips(texture);
    return texture;
  }

  #levels(label, { format, width, height, levels }) {
    const block = describeFormat(format);
    if (!block) throw new Error(`${label}: unknown texture format ${format}.`);
    if (block.feature && !this.device.features.has(block.feature)) {
      throw new Error(`${label}: this GPU can't read ${block.name}.`);
    }
    const { COPY_DST, TEXTURE_BINDING } = GPUTextureUsage;
    const texture = this.device.createTexture({
      label,
      size: [width, height],
      format: block.name,
      mipLevelCount: levels.length,
      usage: COPY_DST | TEXTURE_BINDING,
    });
    levels.forEach((level, mipLevel) => {
      const across = Math.ceil(Math.max(1, width >> mipLevel) / block.width);
      const down = Math.ceil(Math.max(1, height >> mipLevel) / block.height);
      this.device.queue.writeTexture(
        { texture, mipLevel },
        level.data ?? level,
        { bytesPerRow: across * block.bytes, rowsPerImage: down },
        [across * block.width, down * block.height],
      );
    });
    return texture;
  }

  #fillMips(texture) {
    if (texture.mipLevelCount < 2) return;
    const { device } = this;
    const pipeline = this.pipelines[texture.format];
    const encoder = device.createCommandEncoder({ label: 'mips' });
    for (let level = 1; level < texture.mipLevelCount; level++) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: texture.createView({ baseMipLevel: level, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store',
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: texture.createView({ baseMipLevel: level - 1, mipLevelCount: 1 }) },
        ],
      }));
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }
}
