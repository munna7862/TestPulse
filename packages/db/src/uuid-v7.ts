import { randomBytes } from "node:crypto";

let lastMs = -1;
let sequence = 0;

/**
 * RFC 9562 UUID version 7, the same shape as Prisma's `@default(uuid(7))`: a 48-bit Unix millisecond timestamp,
 * a 12-bit sequence, then random bits. Ids made in this process only ever increase (RFC 9562 §6.2, method 1),
 * so rows inserted together keep their order when a list sorts or pages by id.
 */
export function uuidv7(now: number = Date.now()): string {
  if (now > lastMs) {
    lastMs = now;
    sequence = randomBytes(2).readUInt16BE(0) & 0x7ff; // start low so the sequence has room to count up
  } else if (sequence < 0xfff) {
    sequence++;
  } else {
    lastMs++;
    sequence = 0;
  }
  const bytes = randomBytes(16);
  let time = lastMs;
  for (let index = 5; index >= 0; index--) {
    bytes[index] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = 0x70 | (sequence >> 8);
  bytes[7] = sequence & 0xff;
  bytes[8] = (bytes.readUInt8(8) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
