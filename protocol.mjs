const limit = 10 * 1024 * 1024;
const magic = (bytes, value) => [...value].every((c, i) => bytes[i] === c.charCodeAt(0));
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const check = (condition, message) => { if (!condition) throw new Error(message); };

function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) {
    if (i >= 32 && i < 36) continue;
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

export class Receiver {
  frames = new Map();
  size = 0;
  add(bytes) {
    if (!magic(bytes, 'FQRS')) return false;
    check(bytes.length > 36 && bytes[4] === 1 && bytes[5] <= 1, '无效的 FQRS v1 帧');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const index = view.getUint32(22, true), total = view.getUint32(26, true);
    check(total > 0 && total <= 100000 && index < total, '帧编号超出范围');
    check(view.getUint16(30, true) === bytes.length - 36 && crc32(bytes) === view.getUint32(32, true), '帧校验失败');
    const id = hex(bytes.subarray(6, 22));
    if (this.id && this.id !== id) return false;
    this.id = id;
    this.total ??= total;
    this.flags ??= bytes[5];
    check(this.total === total && this.flags === bytes[5], '帧参数冲突');
    const payload = bytes.subarray(36);
    const previous = this.frames.get(index);
    if (previous) {
      check(previous.length === payload.length && previous.every((b, i) => b === payload[i]), '重复帧内容不一致');
    } else {
      check(this.size + payload.length <= limit + 65591, '文件超出 10 MiB 限制');
      this.frames.set(index, payload.slice());
      this.size += payload.length;
    }
    return true;
  }

  async finish() {
    check(this.total && this.frames.size === this.total && this.size >= 56, '文件分片尚未收齐或缺少文件头');
    const stream = new Uint8Array(this.size);
    let offset = 0;
    for (let i = 0; i < this.total; i++) {
      const payload = this.frames.get(i);
      stream.set(payload, offset);
      offset += payload.length;
    }
    const view = new DataView(stream.buffer);
    const nameSize = view.getUint16(6, true);
    const original = view.getBigUint64(8, true), stored = view.getBigUint64(16, true);
    check(magic(stream, 'FQMD') && stream[4] === 1 && stream[5] === this.flags, '文件头错误');
    check(original <= BigInt(limit) && nameSize > 0 && 56 + nameSize <= stream.length &&
      stored === BigInt(stream.length - 56 - nameSize), '文件长度错误');
    const body = stream.subarray(56 + nameSize);
    let data = body;
    if (this.flags) {
      data = new Uint8Array(Number(original));
      const reader = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      let position = 0;
      try {
        for (;;) {
          const {value, done} = await reader.read();
          if (done) break;
          check(position + value.length <= data.length, '解压结果超出声明长度');
          data.set(value, position);
          position += value.length;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      check(position === data.length, '解压长度错误');
    }
    check(BigInt(data.length) === original, '原始文件长度错误');
    check(hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data))) === hex(stream.subarray(24, 56)), 'SHA-256 校验失败');
    let name = new TextDecoder('utf-8', {fatal:true}).decode(stream.subarray(56, 56 + nameSize));
    name = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '') || 'fileqr.bin';
    return {name, data};
  }
}
