import { describe, it, expect } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { parseStellarAccountId } from "./stellarAddress.js";

// A secret seed, derived at runtime so no seed literal lives in the repo.
const SECRET_SEED = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).secret();
const ADDRESS = "GCXQNI7DFELRJZHTK3AZZGYVZUMVD3DOMZRKU556A5KH6KETQM2B25LE";

describe("parseStellarAccountId", () => {
  it("returns a valid account ID unchanged", () => {
    expect(parseStellarAccountId(ADDRESS)).toBe(ADDRESS);
  });

  it.each([
    ["spaces", `  ${ADDRESS}  `],
    ["tabs and newlines", `\t\n${ADDRESS}\r\n`],
    ["non-breaking spaces", `\u00A0${ADDRESS}\u00A0`],
    ["zero-width characters and a BOM", `\uFEFF\u200B${ADDRESS}\u200D\u2060`],
  ])("ignores surrounding %s", (_case, raw) => {
    expect(parseStellarAccountId(raw)).toBe(ADDRESS);
  });

  it("accepts lowercase input and returns it uppercased", () => {
    expect(parseStellarAccountId(ADDRESS.toLowerCase())).toBe(ADDRESS);
  });

  it.each([
    ["empty input", ""],
    ["whitespace only", "   "],
    ["a bad checksum", `${ADDRESS.slice(0, -1)}A`],
    ["a truncated address", ADDRESS.slice(0, -1)],
    ["an extra character", `${ADDRESS}A`],
    ["whitespace inside", `${ADDRESS.slice(0, 10)} ${ADDRESS.slice(10)}`],
    ["a zero-width space inside", `${ADDRESS.slice(0, 10)}\u200B${ADDRESS.slice(10)}`],
    ["a secret seed", SECRET_SEED],
    ["a muxed account", "MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAACJUQ"],
    ["a contract address", "CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE"],
    ["a non-ASCII lookalike that uppercases to a valid letter", ADDRESS.replace("I", "\u0131")],
    ["a G prefix with the wrong version byte", `G${"7".repeat(55)}`],
  ])("rejects %s", (_case, raw) => {
    expect(parseStellarAccountId(raw)).toBeNull();
  });

  describe("agrees with the SDK's StrKey.isValidEd25519PublicKey", () => {
    // Deterministic pseudo-random bytes, so a failure is reproducible.
    let state = 0x2545f491;
    const nextByte = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state & 0xff;
    };
    const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const keys = Array.from({ length: 200 }, () =>
      Keypair.fromRawEd25519Seed(Buffer.from(Array.from({ length: 32 }, nextByte))).publicKey(),
    );

    it("accepts every generated account ID", () => {
      for (const key of keys) expect(parseStellarAccountId(key)).toBe(key);
    });

    it("matches StrKey on single-character mutations", () => {
      for (const key of keys) {
        const position = nextByte() % key.length;
        const replacement = BASE32[nextByte() % BASE32.length];
        const mutated = key.slice(0, position) + replacement + key.slice(position + 1);
        const expected = StrKey.isValidEd25519PublicKey(mutated) ? mutated : null;
        expect(parseStellarAccountId(mutated)).toBe(expected);
      }
    });
  });
});
