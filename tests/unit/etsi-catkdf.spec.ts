/**
 * Known-answer tests of the ETSI TS 103 744 CatKDF implementation.
 *
 * `tests/fixtures/etsi-ts103744-catkdf-vectors.json` holds the twelve CatKDF/HKDF test
 * vectors of the ETSI reference implementation (OpenSSL based, BSD-3-Clause), extracted
 * from its `main.c` test harness. The inputs are rebuilt exactly as that harness does,
 * so a match validates our context formatting function, HKDF mapping and secret layout
 * against an independent implementation.
 */
import {describe, expect, it} from "vitest";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {sha256, sha384} from "@noble/hashes/sha2.js";
import {
    etsiCatKdf,
    etsiContextFormat,
    lengthPrefixedConcat,
    u32be,
} from "../../src/crypto/encryption/public-key-encryption/EtsiCatKdf";

interface EtsiVector {
    cid: string;
    description: string;
    hash: "SHA-256" | "SHA-384";
    keyLength: number;
    LA1: string;
    PA1: string;
    PA2: string;
    LB1: string;
    PB1: string;
    PB2: string;
    k1: string;
    k2: string;
    kmcat_hkdf: string;
}

const fixture: { harness: { info: string }; vectors: EtsiVector[] } = JSON.parse(
    readFileSync(resolve(__dirname, "../fixtures/etsi-ts103744-catkdf-vectors.json"), "utf8"),
);

const unhex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, "hex"));
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex").toUpperCase();
const concat = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
};

/** The harness message format: `cid ‖ u32be(|x1|) ‖ x1 ‖ …` (the CID has no length prefix). */
const harnessMessage = (cid: string, ...values: string[]): Uint8Array =>
    concat(unhex(cid), lengthPrefixedConcat(...values.map(unhex)));

describe("ETSI TS 103 744 CatKDF", () => {
    it("ships the twelve HKDF test vectors of the reference implementation", () => {
        expect(fixture.vectors).toHaveLength(12);
        expect(fixture.harness.info).toBe("ETSI_QSHKE_TEST_VECTORS_V_1_2");
    });

    it.each(fixture.vectors.map((vector) => [vector.cid, vector.description, vector] as const))(
        "CID %s (%s) reproduces the reference key material",
        (_, __, vector) => {
            const labelA = unhex(vector.LA1);
            const labelB = unhex(vector.LB1);
            expect(labelA.length).toBe(labelB.length);
            const label = labelA.map((byte, i) => byte ^ labelB[i]);

            const keyMaterial = etsiCatKdf({
                hash: vector.hash === "SHA-256" ? sha256 : sha384,
                secrets: [unhex(vector.k1), unhex(vector.k2)],
                MA: harnessMessage(vector.cid, vector.LA1, vector.PA1, vector.PA2),
                MB: harnessMessage(vector.cid, vector.LB1, vector.PB1, vector.PB2),
                info: new TextEncoder().encode(fixture.harness.info),
                label,
                length: vector.keyLength,
            });

            expect(hex(keyMaterial)).toBe(vector.kmcat_hkdf.toUpperCase().slice(0, 2 * vector.keyLength));
        },
    );

    describe("context formatting function", () => {
        it("encodes lengths as 32-bit big-endian integers", () => {
            expect(hex(u32be(0))).toBe("00000000");
            expect(hex(u32be(37))).toBe("00000025"); // the §6.2.4 example
            expect(hex(u32be(0x01020304))).toBe("01020304");
            expect(() => u32be(2 ** 32)).toThrow(/32 bits/);
            expect(() => u32be(-1)).toThrow(/32 bits/);
        });

        it("hashes each input prefixed with its length, in order", () => {
            const a = new Uint8Array([1, 2, 3]);
            const b = new Uint8Array(0);
            const expected = sha384(new Uint8Array([0, 0, 0, 3, 1, 2, 3, 0, 0, 0, 0]));
            expect(etsiContextFormat(sha384, a, b)).toEqual(expected);
            // The length prefixes make the encoding injective: moving a byte across inputs changes it.
            expect(etsiContextFormat(sha384, new Uint8Array([1, 2]), new Uint8Array([3])))
                .not.toEqual(etsiContextFormat(sha384, a, b));
            expect(etsiContextFormat(sha384, b, a)).not.toEqual(etsiContextFormat(sha384, a, b));
        });

        it("rejects hash functions whose digest length the standard does not allow", () => {
            const shortHash = Object.assign((input: Uint8Array) => sha256(input).slice(0, 20), sha256, {outputLen: 20});
            expect(() => etsiContextFormat(shortHash as typeof sha256, new Uint8Array(1))).toThrow(/digest length/);
        });
    });

    it("rejects invalid inputs", () => {
        const base = {
            hash: sha384, MA: new Uint8Array(1), MB: new Uint8Array(1),
            info: new Uint8Array(0), label: new Uint8Array(0), length: 32,
        };
        expect(() => etsiCatKdf({...base, secrets: []})).toThrow(/at least one shared secret/);
        expect(() => etsiCatKdf({...base, secrets: [new Uint8Array(32)], length: 0})).toThrow(/invalid key length/);
    });

    it("prepends the pre-shared key to the secrets", () => {
        const base = {
            hash: sha384, MA: new Uint8Array([1]), MB: new Uint8Array([2]),
            info: new Uint8Array([3]), label: new Uint8Array([4]), length: 32,
        };
        const k1 = new Uint8Array(32).fill(5);
        const k2 = new Uint8Array(32).fill(6);
        const psk = new Uint8Array(48).fill(7);
        expect(etsiCatKdf({...base, psk, secrets: [k1, k2]}))
            .toEqual(etsiCatKdf({...base, secrets: [concat(psk, k1), k2]}));
        expect(etsiCatKdf({...base, psk, secrets: [k1, k2]})).not.toEqual(etsiCatKdf({...base, secrets: [k1, k2]}));
    });
});
