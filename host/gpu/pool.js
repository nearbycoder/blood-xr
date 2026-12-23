// Many meshes in one GPUBuffer, so drawing another mesh changes no buffer bindings.

export class Pool {
  constructor(device, label, usage, bytes) {
    this.device = device;
    this.label = label;
    this.usage = usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    this.used = 0;
    this.bytes = bytes;
    this.buffer = this.#create(bytes);
  }

  /** Forgets everything reserved. A buffer that has grown goes back to its first size. */
  reset() {
    this.used = 0;
    if (this.buffer.size === this.bytes) return;
    this.buffer.destroy();
    this.buffer = this.#create(this.bytes);
  }

  #create(size) {
    return this.device.createBuffer({ label: this.label, size, usage: this.usage });
  }

  /** Reserves `bytes` and returns their offset. May replace `buffer`, which keeps its contents. */
  reserve(bytes) {
    const at = this.used;
    this.used += bytes;
    if (this.used > this.buffer.size) {
      const old = this.buffer;
      this.buffer = this.#create(Math.max(this.used, old.size * 2));
      const encoder = this.device.createCommandEncoder({ label: this.label });
      encoder.copyBufferToBuffer(old, 0, this.buffer, 0, at);
      this.device.queue.submit([encoder.finish()]);
      old.destroy();
    }
    return at;
  }
}
