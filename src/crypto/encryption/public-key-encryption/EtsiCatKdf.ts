/**
 * Concatenate KDF (CatKDF) of ETSI TS 103 744 "Quantum-safe Hybrid Key Establishment".
 *
 * CatKDF is the "parallel combiner that consists of a concatenation and KDF application"
 * that ANSSI recommends for hybrid key establishment (ANSSI views on the PQC transition,
 * 2023 follow-up, §3.1). It is implemented here with HKDF, following:
 *
 * - §7.2 — context formatting function `f`: the hash of the length-prefixed inputs,
 *   each length being a 32-bit big-endian integer;
 * - §7.4.2 — KDF to HKDF mapping: `salt = label`, `info = context`;
 * - §8.2 — CatKDF: `secret = psk ‖ k1 ‖ … ‖ kn`, `f_context = f(info, MA, MB)`,
 *   `key_material = HKDF(secret, label, f_context, length)`.
 *
 * The implementation reproduces the CatKDF/HKDF test vectors of the ETSI reference
 * implementation (see `tests/unit/etsi-catkdf.spec.ts`).
 *
 * References
 * - ETSI TS 103 744 V1.2.1 (2025-03), "CYBER; Quantum-Safe Cryptography (QSC);
 *   Quantum-safe Hybrid Key Establishment" — the version implemented.
 *   https://standards.iteh.ai/catalog/standards/etsi/02c4df1f-ba7f-43c8-95ce-b333e40e8a71/etsi-ts-103-744-v1-2-1-2025-03
 * - ETSI TS 103 744 V1.1.1 (2020-12), "CYBER; Quantum-safe Hybrid Key Exchanges" — same
 *   §7.2, §7.4.2 and §8.2 definitions. ANSSI's 2023 follow-up cites it as ref. [7].
 *   https://www.etsi.org/deliver/etsi_ts/103700_103799/103744/01.01.01_60/ts_103744v010101p.pdf
 * - ETSI reference implementation (Annex C; BSD-3-Clause), `qshkex.c` (`hkex_concat_hkdf`,
 *   `cahb_f`, `kdf_hkdf`) and the `main.c` test vectors, commit
 *   bd44805f531f528af5d0750f36d8b8230ebddae7. https://forge.etsi.org/rep/cyber/103744_QHKEX
 * - ANSSI, "ANSSI views on the Post-Quantum Cryptography transition (2023 follow up)",
 *   §3.1 — recommendation of the concatenation + KDF parallel combiner.
 *   https://messervices.cyber.gouv.fr/documents-guides/follow_up_position_paper_on_post_quantum_cryptography.pdf
 * - IETF RFC 5869, "HMAC-based Extract-and-Expand Key Derivation Function (HKDF)".
 *   https://www.rfc-editor.org/rfc/rfc5869
 * - M. Campagna, A. Petcher, "Security of Hybrid Key Encapsulation", IACR ePrint 2020/1364
 *   — security of the concatenation KDF combiner. https://eprint.iacr.org/2020/1364
 */
import {hkdf} from "@noble/hashes/hkdf.js";
import type {CHash} from "@noble/hashes/utils.js";

/** Largest length an input of the context formatting function may have (§7.2). */
const MAX_INPUT_LENGTH = 0xffffffff;

/** Digest lengths allowed for the hash function of the context formatting function (§7.2). */
const ALLOWED_DIGEST_LENGTHS: ReadonlySet<number> = new Set([32, 48, 64]);

/** Inputs of {@link etsiCatKdf}. */
export interface EtsiCatKdfInput {
    /** Hash function of both the context formatting function and HKDF (§7.1). */
    readonly hash: CHash;
    /** Pre-shared key; empty when absent (§8.2). */
    readonly psk?: Uint8Array;
    /** Shared secrets `k1, …, kn` of the combined key exchanges, in order (§8.2). */
    readonly secrets: readonly Uint8Array[];
    /** Message from the initiator A to the responder B (§8.2). */
    readonly MA: Uint8Array;
    /** Message from the responder B to the initiator A (§8.2). */
    readonly MB: Uint8Array;
    /** Context of the key exchange transaction, the first input of `f` (§8.2). */
    readonly info: Uint8Array;
    /** Separation of use, used as the HKDF salt (§7.4.2, §8.2). */
    readonly label: Uint8Array;
    /** Length of the derived key material, in bytes. */
    readonly length: number;
}

/**
 * Encodes a length as a 32-bit big-endian integer (§6.2.4).
 *
 * @param {number} length - The length to encode.
 * @return {Uint8Array} The 4-byte encoding.
 */
export function u32be(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0 || length > MAX_INPUT_LENGTH) {
        throw new Error(`ETSI CatKDF: length ${length} does not fit in 32 bits`);
    }
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, length, false);
    return out;
}

/**
 * Concatenates octet strings, each prefixed with its 32-bit big-endian length.
 *
 * This is the length-delimited encoding the context formatting function hashes (§7.2).
 *
 * @param {Uint8Array[]} values - The octet strings.
 * @return {Uint8Array} `u32be(|v1|) ‖ v1 ‖ … ‖ u32be(|vn|) ‖ vn`.
 */
export function lengthPrefixedConcat(...values: Uint8Array[]): Uint8Array {
    const total = values.reduce((sum, value) => sum + 4 + value.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const value of values) {
        out.set(u32be(value.length), offset);
        out.set(value, offset + 4);
        offset += 4 + value.length;
    }
    return out;
}

/**
 * Context formatting function `f` of ETSI TS 103 744 §7.2.
 *
 * @param {CHash} hash - An approved hash function with a 32, 48 or 64-byte digest.
 * @param {Uint8Array[]} values - The ordered sequence of inputs (at least one).
 * @return {Uint8Array} `hash(u32be(|v1|) ‖ v1 ‖ … ‖ u32be(|vn|) ‖ vn)`.
 */
export function etsiContextFormat(hash: CHash, ...values: Uint8Array[]): Uint8Array {
    if (values.length === 0) throw new Error("ETSI CatKDF: the context formatting function needs at least one input");
    if (!ALLOWED_DIGEST_LENGTHS.has(hash.outputLen)) {
        throw new Error(`ETSI CatKDF: unsupported digest length ${hash.outputLen}, expected 32, 48 or 64`);
    }
    return hash(lengthPrefixedConcat(...values));
}

/**
 * Concatenate KDF of ETSI TS 103 744 §8.2, instantiated with HKDF (§7.4.2).
 *
 * @param {EtsiCatKdfInput} input - The CatKDF inputs.
 * @return {Uint8Array} The derived key material, `input.length` bytes long.
 */
export function etsiCatKdf(input: EtsiCatKdfInput): Uint8Array {
    const {hash, psk = new Uint8Array(0), secrets, MA, MB, info, label, length} = input;
    if (secrets.length === 0) throw new Error("ETSI CatKDF: at least one shared secret is required");
    if (!Number.isInteger(length) || length <= 0) throw new Error(`ETSI CatKDF: invalid key length ${length}`);

    // 1) secret = psk ‖ k1 ‖ … ‖ kn — a plain concatenation: the secret lengths are fixed per scheme.
    const secret = new Uint8Array(psk.length + secrets.reduce((sum, k) => sum + k.length, 0));
    let offset = 0;
    for (const part of [psk, ...secrets]) {
        secret.set(part, offset);
        offset += part.length;
    }

    try {
        // 2) f_context = f(info, MA, MB)
        const fContext = etsiContextFormat(hash, info, MA, MB);
        // 3) key_material = HKDF(secret, salt = label, info = f_context, length)
        return hkdf(hash, secret, label, fContext, length);
    } finally {
        secret.fill(0);
    }
}
