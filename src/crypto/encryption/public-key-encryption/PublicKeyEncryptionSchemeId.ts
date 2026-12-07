/**
 * Identifiers of the public-key encryption schemes.
 *
 * Every scheme encapsulates a 32-byte secret with a KEM and uses it as an AES-256-GCM key
 * to encrypt the message. The identifiers are stored on chain (as a `uint8`), so existing
 * values must never change; new schemes are appended.
 *
 * - `ML_KEM_768_AES_256_GCM` (0): ML-KEM-768 (FIPS 203) alone, its shared secret being the
 *   AES key. **Not aligned with ANSSI's recommendations**: it is not hybrid, while ANSSI
 *   requires hybridation for end products (PQC transition paper, 2023 follow-up, §4), and
 *   it has no key derivation step. It is kept, and remains the default, for compatibility
 *   with existing keys and data.
 * - `ML_KEM_768_X25519_AES_256_GCM` (1): X-Wing, ML-KEM-768 + X25519, as implemented by
 *   `@noble/post-quantum`. Hybrid, but its SHA3-256 combiner output is the AES key, so it
 *   does not meet the SHA2-384 hash level ANSSI asks for (§1.3).
 * - `ML_KEM_768_P256_AES_256_GCM` (2): ML-KEM-768 + ECDH on P-256, combined with the ETSI
 *   TS 103 744 CatKDF over HKDF-SHA-384 (ANSSI §3.1 and §1.3).
 * - `ML_KEM_1024_P384_AES_256_GCM` (3): ML-KEM-1024 + ECDH on P-384, combined with the ETSI
 *   CatKDF over HKDF-SHA-384. **Preferred scheme for ANSSI-oriented deployments**: it is the
 *   only one at NIST security level 5, which ANSSI recommends whenever possible (§2).
 *
 * The hybrid schemes stay secure as long as either of their two components is. See
 * `HybridKemSchemes.ts` for the details of the combiners and the full list of references.
 *
 * The § numbers above refer to ANSSI, "ANSSI views on the Post-Quantum Cryptography
 * transition (2023 follow up)", 21 December 2023:
 * https://messervices.cyber.gouv.fr/documents-guides/follow_up_position_paper_on_post_quantum_cryptography.pdf
 */
export enum PublicKeyEncryptionSchemeId {
    ML_KEM_768_AES_256_GCM = 0,
    ML_KEM_768_X25519_AES_256_GCM = 1,
    ML_KEM_768_P256_AES_256_GCM = 2,
    ML_KEM_1024_P384_AES_256_GCM = 3,
}

/**
 * @deprecated Will be removed soon!
 */
export enum PublicKeyEncryptionAlgorithmId {
    ML_KEM_768_AES_256_GCM = PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM,
}
