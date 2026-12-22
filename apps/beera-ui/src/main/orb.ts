import { deflateSync } from "node:zlib";

// Beera's icon: her orb (pink to violet, a soft highlight, a glow), drawn here so there is no image file to
// ship (BGRA pixels). The same orb as the app's: radial-gradient(at 34% 28%, #ffe3f0, #ff6fb0, #ff4d9d, #a13bff, #2a0a3a).
const STOPS: [number, [number, number, number]][] = [[0, [255, 227, 240]], [0.22, [255, 111, 176]], [0.4, [255, 77, 157]], [0.74, [161, 59, 255]], [1, [42, 10, 58]]];
function gradient(u: number): [number, number, number] {
  for (let i = 1; i < STOPS.length; i++) {
    const [p1, c1] = STOPS[i]!, [p0, c0] = STOPS[i - 1]!;
    if (u <= p1) { const k = (u - p0) / (p1 - p0); return [0, 1, 2].map((j) => c0[j]! + (c1[j]! - c0[j]!) * k) as [number, number, number]; }
  }
  return STOPS[STOPS.length - 1]![1];
}
export type Look = "ok" | "busy" | "off";
export function orbPixels(size: number, look: Look = "ok"): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2, r = size * 0.4, hx = c - r * 0.32 * 1.6, hy = c - r * 0.44 * 1.6;   // highlight at 34% 28%
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      let col: [number, number, number] = [0, 0, 0], alpha = 0;
      if (d <= r + 1) {
        const u = Math.min(1, Math.hypot(x - hx, y - hy) / (r * 1.75));
        col = gradient(u);
        alpha = Math.max(0, Math.min(1, r + 0.5 - d));
      }
      // the glow round the orb (pink), or a bright ring when Beera is busy
      const glow = d > r ? Math.max(0, 1 - (d - r) / (size * 0.1)) ** 2 * (look === "busy" ? 0.95 : 0.55) : 0;
      const ring = look === "busy" && Math.abs(d - (r + size * 0.06)) < size * 0.025 ? 1 : 0;
      if (glow > 0 || ring > 0) {
        const g = Math.max(glow, ring);
        const gc: [number, number, number] = ring ? [255, 209, 232] : [255, 77, 157];
        const a = alpha + g * (1 - alpha);
        col = [0, 1, 2].map((j) => (col[j]! * alpha + gc[j]! * g * (1 - alpha)) / Math.max(a, 1e-6)) as [number, number, number];
        alpha = a;
      }
      if (look === "off") { const grey = 0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2]; col = [grey * 0.75, grey * 0.75, grey * 0.8]; }
      const i = (y * size + x) * 4;
      buf[i] = Math.round(col[2]); buf[i + 1] = Math.round(col[1]); buf[i + 2] = Math.round(col[0]); buf[i + 3] = Math.round(alpha * 255);
    }
  }
  return buf;
}

/** The same orb as a PNG file (for the installer's icon): RGBA rows, zlib, no other dependency. */
export function orbPng(size: number): Buffer {
  const bgra = orbPixels(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4, o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = bgra[i + 2]!; raw[o + 1] = bgra[i + 1]!; raw[o + 2] = bgra[i]!; raw[o + 3] = bgra[i + 3]!;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, "ascii"), len = Buffer.alloc(4), sum = Buffer.alloc(4);
    len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
