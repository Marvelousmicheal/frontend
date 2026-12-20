// Whitespace plus the invisible characters that ride along when an address is
// copied from a web page, chat app or PDF (zero-width space/joiners, word
// joiner, BOM). Only stripped at the edges: one inside the address is malformed.
const EDGE_JUNK = /^[\s\u200B-\u200D\u2060\uFEFF]+|[\s\u200B-\u200D\u2060\uFEFF]+$/g;

// An account ID is 56 base32 characters. Checked before uppercasing, so a
// non-ASCII lookalike (e.g. U+0131 "dotless i", which uppercases to "I") is rejected.
const ACCOUNT_ID_SHAPE = /^[Gg][A-Za-z2-7]{55}$/;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
// StrKey version byte for an ed25519 public key ("G…"): 6 << 3.
const VERSION_ACCOUNT_ID = 48;

/** Decodes 56 base32 characters into 35 bytes (280 bits, no padding). */
function decodeBase32(value: string): Uint8Array {
  const bytes = new Uint8Array((value.length * 5) / 8);
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of value) {
    buffer = (buffer << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}

/** CRC16-XModem, the checksum StrKey appends (little-endian). */
function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/**
 * Normalizes pasted input to a Stellar account ID (ed25519 public key, StrKey
 * "G…"), or returns null when it is not one.
 *
 * Surrounding whitespace is ignored and lowercase input is accepted, since
 * StrKey is case-insensitive base32. The version byte and checksum are
 * verified, so a mistyped character is rejected here instead of being sent to
 * the API. Implemented locally, matching StrKey.isValidEd25519PublicKey, so the
 * purchases page does not have to load the Stellar SDK.
 */
export function parseStellarAccountId(raw: string): string | null {
  const trimmed = raw.replace(EDGE_JUNK, "");
  if (!ACCOUNT_ID_SHAPE.test(trimmed)) return null;
  const candidate = trimmed.toUpperCase();
  const bytes = decodeBase32(candidate);
  if (bytes[0] !== VERSION_ACCOUNT_ID) return null;
  const checksum = bytes[33] | (bytes[34] << 8);
  return crc16(bytes.subarray(0, 33)) === checksum ? candidate : null;
}
