/**
 * Hybrid (post-quantum + elliptic curve) KEMs of the public-key encryption schemes.
 *
 * Each scheme encapsulates a 32-byte secret that is used as an AES-256-GCM key. The three
 * schemes deliberately use two different combiners, so that their security does not rest
 * on a single implementation:
 *
 * - {@link PublicKeyEncryptionSchemeId.ML_KEM_768_X25519_AES_256_GCM} is X-Wing
 *   (draft-connolly-cfrg-xwing-kem), taken as-is from `@noble/post-quantum`. Its combiner
 *   is `SHA3-256(ss_mlkem ‖ ss_x25519 ‖ ct_x25519 ‖ pk_x25519 ‖ label)`.
 * - {@link PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM} and
 *   {@link PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM} combine noble's
 *   ML-KEM and ECDH with the Concatenate KDF (CatKDF) of ETSI TS 103 744 §8.2, over
 *   HKDF-SHA-384 (see {@link etsiCatKdf}). This is the "concatenation and KDF" parallel
 *   combiner recommended by ANSSI (views on the PQC transition, 2023 follow-up, §3.1),
 *   with a hash at the SHA2-384 level it asks for (§1.3).
 *
 * The CatKDF inputs are mapped as follows, in the order of the ETSI test vectors
 * (key exchange 1 is ECDH, key exchange 2 is the KEM); A is the recipient, whose public
 * key is the "message" it published, and B the sender:
 *
 * - `k1 = ss_ecdh` — the x-coordinate of the shared point (Z of NIST SP 800-56A);
 * - `k2 = ss_mlkem`;
 * - `MA = u32be(|pk_ecdh|) ‖ pk_ecdh ‖ u32be(|pk_mlkem|) ‖ pk_mlkem` — all public keys;
 * - `MB = u32be(|ct_ecdh|) ‖ ct_ecdh ‖ u32be(|ct_mlkem|) ‖ ct_mlkem` — all responses;
 * - `info` — the scheme name, e.g. `MLKEM768-P256`;
 * - `label` (HKDF salt) — {@link CATKDF_LABEL}, the separation of use of the derived key;
 * - `psk` — empty; `length` — 32 bytes.
 *
 * Every CatKDF scheme is built from a 32-byte root seed, expanded with SHAKE256 into the
 * ML-KEM and ECDH seeds; that seed is the secret key. Public keys and ciphertexts are the
 * concatenations `ML-KEM ‖ ECDH`, the elliptic curve points being compressed.
 *
 * The ECDH KEMs come from noble's `_ecdhKem`, whose underscore marks it as low-level; its
 * behaviour is pinned by `tests/fixtures/hybrid-kem-vectors.json`.
 *
 * References — the documents this design follows:
 *
 * Recommendations
 * - ANSSI, "ANSSI views on the Post-Quantum Cryptography transition (2023 follow up)",
 *   21 December 2023 — hybridation (§1.1, §4), AES-256 and SHA2-384 levels (§1.3), ML-KEM
 *   at the highest NIST level possible (§2), KDF-based combiners and the ETSI parallel
 *   combiner (§3.1).
 *   https://messervices.cyber.gouv.fr/documents-guides/follow_up_position_paper_on_post_quantum_cryptography.pdf
 * - ANSSI, "Avis de l'ANSSI sur la migration vers la cryptographie post-quantique", 2022 —
 *   the position paper the 2023 follow-up amends.
 *   https://messervices.cyber.gouv.fr/documents-guides/Avis%20de%20l'ANSSI%20sur%20la%20migration%20vers%20la%20cryptographie.pdf
 *
 * Combiners
 * - ETSI TS 103 744 V1.2.1 (2025-03), "CYBER; Quantum-Safe Cryptography (QSC);
 *   Quantum-safe Hybrid Key Establishment" — CatKDF (§8.2), used for IDs 2 and 3; see
 *   {@link etsiCatKdf} for the clauses implemented and the reference implementation.
 * - D. Connolly, P. Schwabe, B. E. Westerbaan, "X-Wing: general-purpose hybrid
 *   post-quantum KEM", draft-connolly-cfrg-xwing-kem — the combiner of ID 1.
 *   https://datatracker.ietf.org/doc/draft-connolly-cfrg-xwing-kem/
 * - M. Barbosa, D. Connolly, J. D. Duarte, A. Kaiser, P. Schwabe, K. Varner,
 *   B. Westerbaan, "X-Wing: The Hybrid KEM You've Been Looking For", IACR Communications
 *   in Cryptology 1(1), 2024 — security proof of X-Wing, including why the ML-KEM
 *   ciphertext may be left out of its combiner. https://eprint.iacr.org/2024/039
 * - F. Giacon, F. Heuer, B. Poettering, "KEM Combiners", PKC 2018, LNCS 10769 — parallel
 *   combiners that stay IND-CCA secure if one component is, and the mix-and-match attacks
 *   on XOR combiners that ANSSI cites (§3.1, ref. [9]). https://eprint.iacr.org/2018/024
 * - M. Campagna, A. Petcher, "Security of Hybrid Key Encapsulation", IACR ePrint 2020/1364,
 *   and A. Petcher, M. Campagna, "Security of Hybrid Key Establishment using
 *   Concatenation", IACR ePrint 2023/972 — security of the concatenation KDF combiner.
 *   https://eprint.iacr.org/2020/1364 — https://eprint.iacr.org/2023/972
 *
 * Primitives
 * - NIST FIPS 203, "Module-Lattice-Based Key-Encapsulation Mechanism Standard" (ML-KEM).
 *   https://csrc.nist.gov/pubs/fips/203/final
 * - NIST SP 800-56A Rev. 3 — ECC CDH primitive; its shared secret Z is the x-coordinate
 *   used as `k1`. https://csrc.nist.gov/pubs/sp/800/56/a/r3/final
 * - IETF RFC 7748, "Elliptic Curves for Security" — X25519.
 *   https://www.rfc-editor.org/rfc/rfc7748
 * - NIST SP 800-186 — the P-256 and P-384 curves. https://csrc.nist.gov/pubs/sp/800/186/final
 * - IETF RFC 5869, "HMAC-based Extract-and-Expand Key Derivation Function (HKDF)".
 *   https://www.rfc-editor.org/rfc/rfc5869
 * - NIST FIPS 180-4 (SHA-384) and FIPS 202 (SHA3-256, SHAKE256).
 *   https://csrc.nist.gov/pubs/fips/180-4/upd1/final — https://csrc.nist.gov/pubs/fips/202/final
 */
import {_ecdhKem, combineKEMS, expandSeedXof, ml_kem768_x25519} from "@noble/post-quantum/hybrid.js";
import {ml_kem1024, ml_kem768} from "@noble/post-quantum/ml-kem.js";
import type {KEM} from "@noble/post-quantum/utils.js";
import {p256, p384} from "@noble/curves/nist.js";
import {sha384} from "@noble/hashes/sha2.js";
import {shake256} from "@noble/hashes/sha3.js";
import {PublicKeyEncryptionSchemeId} from "./PublicKeyEncryptionSchemeId";
import {etsiCatKdf, lengthPrefixedConcat} from "./EtsiCatKdf";

/** Identifiers of the hybrid (post-quantum + elliptic curve) KEM schemes. */
export type HybridKemSchemeId =
    | PublicKeyEncryptionSchemeId.ML_KEM_768_X25519_AES_256_GCM
    | PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM
    | PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM;

/** How the shared secrets of a hybrid KEM are combined into the AES-256-GCM key. */
export type HybridKemCombiner = "X-Wing" | "ETSI-CatKDF";

/** Everything needed to run a hybrid KEM scheme and to encode its keys. */
export interface HybridKemDescriptor {
    readonly schemeId: HybridKemSchemeId;
    /** The hybrid KEM; its shared secret is the AES-256-GCM key. */
    readonly kem: KEM;
    /** Combiner the KEM uses. */
    readonly combiner: HybridKemCombiner;
    /** Label identifying the scheme in HCV-encoded keys. */
    readonly hcvLabel: string;
    /**
     * Length of the key generation seed, in bytes. For the hybrid KEMs the seed is the
     * secret key itself: the component keys are expanded from it.
     */
    readonly seedLength: number;
}

/** Hash function of the CatKDF schemes, for both the context formatting function and HKDF. */
export const CATKDF_HASH = sha384;

/** CatKDF label (HKDF salt): the separation of use of the derived key (ETSI TS 103 744 §8.2). */
export const CATKDF_LABEL: Uint8Array = new TextEncoder().encode("CARMENTIS-PKE-AES-256-GCM-V1");

/** Length of the derived AES-256-GCM key, in bytes. */
const AES_256_KEY_LENGTH = 32;

/** Length of the root seed of the CatKDF schemes, in bytes. */
const CATKDF_ROOT_SEED_LENGTH = 32;

/**
 * Derives the AES-256-GCM key of a CatKDF scheme from the components of a hybrid exchange.
 *
 * The arrays are in the component order of the KEM, ML-KEM first then ECDH, as
 * `combineKEMS` hands them to its combiner; the CatKDF inputs follow the ETSI order,
 * ECDH first.
 *
 * @param {Uint8Array} info - The scheme name.
 * @param {Uint8Array[]} publicKeys - `[pk_mlkem, pk_ecdh]`.
 * @param {Uint8Array[]} cipherTexts - `[ct_mlkem, ct_ecdh]`.
 * @param {Uint8Array[]} sharedSecrets - `[ss_mlkem, ss_ecdh]`.
 * @return {Uint8Array} The 32-byte key.
 */
export function deriveCatKdfHybridKey(
    info: Uint8Array,
    publicKeys: readonly Uint8Array[],
    cipherTexts: readonly Uint8Array[],
    sharedSecrets: readonly Uint8Array[],
): Uint8Array {
    if (publicKeys.length !== 2 || cipherTexts.length !== 2 || sharedSecrets.length !== 2) {
        throw new Error("CatKDF hybrid KEM: expected exactly two components");
    }
    const [pkMlKem, pkEcdh] = publicKeys;
    const [ctMlKem, ctEcdh] = cipherTexts;
    const [ssMlKem, ssEcdh] = sharedSecrets;
    return etsiCatKdf({
        hash: CATKDF_HASH,
        secrets: [ssEcdh, ssMlKem],
        MA: lengthPrefixedConcat(pkEcdh, pkMlKem),
        MB: lengthPrefixedConcat(ctEcdh, ctMlKem),
        info,
        label: CATKDF_LABEL,
        length: AES_256_KEY_LENGTH,
    });
}

/**
 * Builds a hybrid KEM combining ML-KEM and ECDH with CatKDF.
 *
 * @param {string} name - The scheme name, used as the CatKDF `info`.
 * @param {KEM} mlKem - The ML-KEM parameter set.
 * @param {KEM} ecdh - The ECDH KEM.
 * @return {KEM} The hybrid KEM.
 */
function buildCatKdfHybridKem(name: string, mlKem: KEM, ecdh: KEM): KEM {
    const info = new TextEncoder().encode(name);
    return combineKEMS(
        CATKDF_ROOT_SEED_LENGTH,
        AES_256_KEY_LENGTH,
        expandSeedXof(shake256),
        (publicKeys: Uint8Array[], cipherTexts: Uint8Array[], sharedSecrets: Uint8Array[]): Uint8Array =>
            deriveCatKdfHybridKey(info, publicKeys, cipherTexts, sharedSecrets),
        mlKem,
        ecdh,
    );
}

/** The hybrid KEM schemes, keyed by identifier. */
export const HYBRID_KEM_SCHEMES: Readonly<Record<HybridKemSchemeId, HybridKemDescriptor>> = {
    [PublicKeyEncryptionSchemeId.ML_KEM_768_X25519_AES_256_GCM]: {
        schemeId: PublicKeyEncryptionSchemeId.ML_KEM_768_X25519_AES_256_GCM,
        kem: ml_kem768_x25519,
        combiner: "X-Wing",
        hcvLabel: "MLKEM768X25519AES256GCM",
        seedLength: 32,
    },
    [PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM]: {
        schemeId: PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM,
        kem: buildCatKdfHybridKem("MLKEM768-P256", ml_kem768, _ecdhKem(p256)),
        combiner: "ETSI-CatKDF",
        hcvLabel: "MLKEM768P256AES256GCM",
        seedLength: CATKDF_ROOT_SEED_LENGTH,
    },
    [PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM]: {
        schemeId: PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM,
        kem: buildCatKdfHybridKem("MLKEM1024-P384", ml_kem1024, _ecdhKem(p384)),
        combiner: "ETSI-CatKDF",
        hcvLabel: "MLKEM1024P384AES256GCM",
        seedLength: CATKDF_ROOT_SEED_LENGTH,
    },
};

/**
 * Tells whether a scheme identifier denotes a hybrid KEM scheme.
 *
 * @param {number} schemeId - The public-key encryption scheme identifier.
 * @return {boolean} Whether it is one of {@link HYBRID_KEM_SCHEMES}.
 */
export function isHybridKemScheme(schemeId: number): schemeId is HybridKemSchemeId {
    return Object.hasOwn(HYBRID_KEM_SCHEMES, schemeId);
}

/**
 * Returns the descriptor of a hybrid KEM scheme.
 *
 * @param {number} schemeId - The public-key encryption scheme identifier.
 * @return {HybridKemDescriptor} The scheme descriptor.
 * @throws {Error} If the identifier does not denote a hybrid KEM scheme.
 */
export function getHybridKemScheme(schemeId: number): HybridKemDescriptor {
    if (!isHybridKemScheme(schemeId)) throw new Error(`Not a hybrid KEM scheme ID: ${schemeId}`);
    return HYBRID_KEM_SCHEMES[schemeId];
}
