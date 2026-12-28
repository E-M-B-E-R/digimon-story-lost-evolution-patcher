import { u32, type Bytes } from './bytes';

/** Backward LZ ("BLZ"), the compression of the ARM9 and the overlays. */
export function blzDecompress(data: Uint8Array): Bytes {
  const n = data.length;
  const header = u32(data, n - 8);
  const extra = u32(data, n - 4);
  const out = new Uint8Array(n + extra);
  out.set(data);
  let src = n - (header >>> 24);
  let dst = n + extra;
  const stop = n - (header & 0xffffff);
  while (src > stop) {
    let flags = out[--src];
    for (let i = 0; i < 8 && src > stop; i++, flags <<= 1) {
      if (flags & 0x80) {
        src -= 2;
        const hi = out[src + 1];
        const distance = (((hi & 0xf) << 8) | out[src]) + 3;
        for (let k = (hi >> 4) + 3; k > 0; k--) {
          dst--;
          out[dst] = out[dst + distance];
        }
      } else {
        out[--dst] = out[--src];
      }
    }
  }
  return out;
}
