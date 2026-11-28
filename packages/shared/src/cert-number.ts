import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function generateCertificateNumber(date = new Date()): string {
  const year = date.getUTCFullYear();
  const bytes = randomBytes(8);
  let n = "";
  for (let i = 0; i < 10; i++) {
    n += ALPHABET[bytes[i % bytes.length]! % ALPHABET.length]!;
  }
  return `SP-${year}-${n}`;
}
