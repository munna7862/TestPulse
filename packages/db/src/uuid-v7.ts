import { randomBytes } from "node:crypto";

/**
 * RFC 9562 UUID version 7, the same shape as Prisma's `@default(uuid(7))`: a 48-bit Unix millisecond timestamp,
 * then random bits. Raw SQL inserts use it so their ids sort by creation time like the rows Prisma creates.
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  let time = now;
  for (let index = 5; index >= 0; index--) {
    bytes[index] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = (bytes.readUInt8(6) & 0x0f) | 0x70;
  bytes[8] = (bytes.readUInt8(8) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
