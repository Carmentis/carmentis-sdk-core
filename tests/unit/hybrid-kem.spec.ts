/**
 * Hybrid KEM public-key encryption schemes (ML-KEM + X25519 / P-256 / P-384).
 *
 * `tests/fixtures/hybrid-kem-vectors.json` pins, for every hybrid scheme, a seed, the
 * public key derived from it and a ciphertext, so that data encrypted with these schemes
 * keeps decrypting after a future dependency upgrade. It is generated once and never
 * rewritten; to (re)generate it, run:
 *
 *     HYBRID_KEM_GENERATE=1 pnpm vitest run --globals --project node tests/unit/hybrid-kem.spec.ts
 */
import {describe, expect, it} from "vitest";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {PublicKeyEncryptionSchemeId} from "../../src/crypto/encryption/public-key-encryption/PublicKeyEncryptionSchemeId";
import {
    getHybridKemScheme,
    HYBRID_KEM_SCHEMES,
    HybridKemSchemeId,
    isHybridKemScheme,
} from "../../src/crypto/encryption/public-key-encryption/HybridKemSchemes";
import {HybridKemPrivateDecryptionKey} from "../../src/crypto/encryption/public-key-encryption/HybridKemPrivateDecryptionKey";
import {HybridKemPublicEncryptionKey} from "../../src/crypto/encryption/public-key-encryption/HybridKemPublicEncryptionKey";
import {MlKemPrivateDecryptionKey} from "../../src/crypto/encryption/public-key-encryption/MlKemPrivateDecryptionKey";
import {MlKemCiphertextEncoder} from "../../src/crypto/encryption/public-key-encryption/MlKemCiphertextEncoder";
import {HCVPkeEncoder} from "../../src/crypto/encryption/public-key-encryption/HCVPkeEncoder";
import {CryptoSchemeFactory} from "../../src/crypto/CryptoSchemeFactory";
import {CryptoEncoderFactory} from "../../src/crypto/encoder/CryptoEncoderFactory";
import {WalletCrypto} from "../../src/wallet/WalletCrypto";
import {DecryptionError} from "../../src/errors/carmentis-error";
import {
    CATKDF_HASH,
    CATKDF_LABEL,
    deriveCatKdfHybridKey,
} from "../../src/crypto/encryption/public-key-encryption/HybridKemSchemes";
import {etsiCatKdf, lengthPrefixedConcat} from "../../src/crypto/encryption/public-key-encryption/EtsiCatKdf";
import {ml_kem768_x25519} from "@noble/post-quantum/hybrid.js";
import {ml_kem1024, ml_kem768} from "@noble/post-quantum/ml-kem.js";
import {p256, p384} from "@noble/curves/nist.js";
import {sha384} from "@noble/hashes/sha2.js";
import {shake256} from "@noble/hashes/sha3.js";

const FIXTURE_PATH = resolve(__dirname, "../fixtures/hybrid-kem-vectors.json");
const GENERATE = process.env.HYBRID_KEM_GENERATE === "1";

const MESSAGE = new TextEncoder().encode("Carmentis hybrid KEM message");

/** The hybrid schemes, with their expected public key size. */
const SCHEMES: Array<{ name: string; schemeId: HybridKemSchemeId; publicKeySize: number; label: string }> = [
    {
        name: "ML-KEM-768 + X25519",
        schemeId: PublicKeyEncryptionSchemeId.ML_KEM_768_X25519_AES_256_GCM,
        publicKeySize: 1216,
        label: "MLKEM768X25519AES256GCM",
    },
    {
        name: "ML-KEM-768 + P-256",
        schemeId: PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM,
        publicKeySize: 1217,
        label: "MLKEM768P256AES256GCM",
    },
    {
        name: "ML-KEM-1024 + P-384",
        schemeId: PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM,
        publicKeySize: 1617,
        label: "MLKEM1024P384AES256GCM",
    },
];

interface HybridKemVector {
    schemeId: number;
    seed: string;
    publicKey: string;
    plaintext: string;
    ciphertext: string;
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const unhex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, "hex"));

/** Fixed bytes for a given label; only used to produce deterministic test inputs. */
function fixedSeed(label: string, length: number): Uint8Array {
    const seed = new Uint8Array(length);
    const text = new TextEncoder().encode(label);
    for (let i = 0; i < length; i++) seed[i] = (text[i % text.length] + i * 31) & 0xff;
    return seed;
}

if (GENERATE) {
    describe("hybrid KEM vectors", () => {
        it("generates the fixture", async () => {
            const vectors: HybridKemVector[] = [];
            for (const {schemeId} of SCHEMES) {
                const seed = fixedSeed(`hybrid-kem:${schemeId}`, 32);
                const privateKey = await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, seed);
                const publicKey = await privateKey.getPublicKey();
                vectors.push({
                    schemeId,
                    seed: hex(seed),
                    publicKey: hex(await publicKey.getRawPublicKey()),
                    plaintext: hex(MESSAGE),
                    ciphertext: hex(await publicKey.encrypt(MESSAGE)),
                });
            }
            mkdirSync(dirname(FIXTURE_PATH), {recursive: true});
            writeFileSync(FIXTURE_PATH, JSON.stringify(vectors, null, 2) + "\n");
        });
    });
} else {
    describe("hybrid KEM public-key encryption", () => {
        describe.each(SCHEMES)("$name", ({schemeId, publicKeySize, label}) => {
            it("derives a deterministic key pair of the expected size from a 32-byte seed", async () => {
                const seed = fixedSeed(`seed:${schemeId}`, 32);
                const first = await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, seed);
                const second = await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, seed);
                const publicKey = await first.getPublicKey();

                expect(await publicKey.getRawPublicKey()).toHaveLength(publicKeySize);
                expect(await publicKey.getRawPublicKey()).toEqual(await (await second.getPublicKey()).getRawPublicKey());
                expect(first.getRawPrivateKey()).toEqual(seed);
                expect(first.getSupportedSeedLength()).toEqual([32]);
                expect(publicKey.getSchemeId()).toBe(schemeId);
                expect(first.getScheme().getSchemeId()).toBe(schemeId);
            });

            it("does not depend on the caller keeping the seed intact", async () => {
                const seed = fixedSeed(`seed:${schemeId}`, 32);
                const privateKey = await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, seed);
                const expected = await (await privateKey.getPublicKey()).getRawPublicKey();
                seed.fill(0);
                const ciphertext = await (await privateKey.getPublicKey()).encrypt(MESSAGE);
                expect(await privateKey.decrypt(ciphertext)).toEqual(MESSAGE);
                expect(await (await privateKey.getPublicKey()).getRawPublicKey()).toEqual(expected);
            });

            it("encrypts with the public key and decrypts with the private key", async () => {
                const privateKey = await HybridKemPrivateDecryptionKey.gen(schemeId);
                const publicKey = await privateKey.getPublicKey();

                for (const message of [MESSAGE, new Uint8Array(0), fixedSeed("long", 5000)]) {
                    const ciphertext = await publicKey.encrypt(message);
                    expect(await privateKey.decrypt(ciphertext)).toEqual(message);
                }
                // Encapsulation and the AES-GCM IV are randomised.
                expect(await publicKey.encrypt(MESSAGE)).not.toEqual(await publicKey.encrypt(MESSAGE));
            });

            it("cannot be decrypted with another key", async () => {
                const [privateKey, otherKey] = await Promise.all([
                    HybridKemPrivateDecryptionKey.gen(schemeId),
                    HybridKemPrivateDecryptionKey.gen(schemeId),
                ]);
                const ciphertext = await (await privateKey.getPublicKey()).encrypt(MESSAGE);
                await expect(otherKey.decrypt(ciphertext)).rejects.toThrow(DecryptionError);
            });

            it("rejects a tampered KEM ciphertext, AES-GCM ciphertext or envelope", async () => {
                const privateKey = await HybridKemPrivateDecryptionKey.gen(schemeId);
                const ciphertext = await (await privateKey.getPublicKey()).encrypt(MESSAGE);
                const encoder = new MlKemCiphertextEncoder();
                const {encryptedSharedSecret, encryptedMessage} = encoder.decode(ciphertext);

                const tamperedKem = Uint8Array.from(encryptedSharedSecret);
                tamperedKem[0] ^= 0x01;
                await expect(privateKey.decrypt(encoder.encode(tamperedKem, encryptedMessage)))
                    .rejects.toThrow(DecryptionError);

                const tamperedMessage = Uint8Array.from(encryptedMessage);
                tamperedMessage[tamperedMessage.length - 1] ^= 0x01;
                await expect(privateKey.decrypt(encoder.encode(encryptedSharedSecret, tamperedMessage)))
                    .rejects.toThrow(DecryptionError);

                await expect(privateKey.decrypt(ciphertext.slice(0, 10))).rejects.toThrow(DecryptionError);
            });

            it("is rebuilt by the scheme factory from its raw keys", async () => {
                const privateKey = await HybridKemPrivateDecryptionKey.gen(schemeId);
                const rawPublicKey = await (await privateKey.getPublicKey()).getRawPublicKey();

                const publicKey = await CryptoSchemeFactory.createPublicEncryptionKey(schemeId, rawPublicKey);
                expect(publicKey).toBeInstanceOf(HybridKemPublicEncryptionKey);
                const rebuilt = await CryptoSchemeFactory.createPrivateDecryptionKey(schemeId, privateKey.getRawPrivateKey());
                expect(rebuilt).toBeInstanceOf(HybridKemPrivateDecryptionKey);

                expect(await rebuilt.decrypt(await publicKey.encrypt(MESSAGE))).toEqual(MESSAGE);
                expect(CryptoSchemeFactory.getPkeSeedLength(schemeId)).toBe(32);
            });

            it("round-trips through the HCV string encoding", async () => {
                const encoder = CryptoEncoderFactory.defaultStringPublicKeyEncryptionEncoder();
                const privateKey = await HybridKemPrivateDecryptionKey.gen(schemeId);
                const publicKey = await privateKey.getPublicKey();

                const encodedPublicKey = await encoder.encodePublicEncryptionKey(publicKey);
                const encodedPrivateKey = await encoder.encodePrivateDecryptionKey(privateKey);
                expect(encodedPublicKey).toContain(label);
                expect(encodedPrivateKey).toContain(label);

                const decodedPublicKey = await encoder.decodePublicEncryptionKey(encodedPublicKey);
                const decodedPrivateKey = await encoder.decodePrivateDecryptionKey(encodedPrivateKey);
                expect(decodedPublicKey.getSchemeId()).toBe(schemeId);
                expect(decodedPrivateKey.getScheme().getSchemeId()).toBe(schemeId);
                expect(await decodedPrivateKey.decrypt(await decodedPublicKey.encrypt(MESSAGE))).toEqual(MESSAGE);
            });

            it("rejects a seed or a public key of the wrong size", async () => {
                await expect(HybridKemPrivateDecryptionKey.genFromSeed(schemeId, new Uint8Array(64)))
                    .rejects.toThrow(/Seed must be 32 bytes/);
                await expect(CryptoSchemeFactory.createPrivateDecryptionKey(schemeId, new Uint8Array(31)))
                    .rejects.toThrow(/Seed must be 32 bytes/);
                expect(() => new HybridKemPublicEncryptionKey(schemeId, new Uint8Array(publicKeySize - 1)))
                    .toThrow(/expected/);
            });

            it("derives a wallet key per scheme, distinct from the other schemes", async () => {
                const walletSeed = fixedSeed("wallet", 64);
                const account = WalletCrypto.fromSeed(walletSeed).getDefaultAccountCrypto();
                const actor = account.deriveActorFromVbSeed(fixedSeed("vb", 32));

                for (const handler of [account, actor]) {
                    const privateKey = await handler.getPrivateDecryptionKey(schemeId);
                    expect(privateKey.getScheme().getSchemeId()).toBe(schemeId);
                    const publicKey = await handler.getPublicEncryptionKey(schemeId);
                    expect(await privateKey.decrypt(await publicKey.encrypt(MESSAGE))).toEqual(MESSAGE);

                    // Derivation is deterministic.
                    expect(await (await handler.getPublicEncryptionKey(schemeId)).getRawPublicKey())
                        .toEqual(await publicKey.getRawPublicKey());
                }

                const rawKeys = await Promise.all(SCHEMES.map(async (scheme) => hex(
                    (await account.getPrivateDecryptionKey(scheme.schemeId)).getRawPrivateKey(),
                )));
                expect(new Set(rawKeys).size).toBe(SCHEMES.length);
            });
        });

        describe("combiners", () => {
            /** Opens a ciphertext envelope and decapsulates its KEM part with the raw KEM. */
            const kemSharedSecret = (schemeId: HybridKemSchemeId, secretKey: Uint8Array, ciphertext: Uint8Array) =>
                getHybridKemScheme(schemeId).kem.decapsulate(new MlKemCiphertextEncoder().decode(ciphertext).encryptedSharedSecret, secretKey);

            it("uses noble's X-Wing preset, unchanged, for ML-KEM-768 + X25519", async () => {
                const schemeId = PublicKeyEncryptionSchemeId.ML_KEM_768_X25519_AES_256_GCM;
                const descriptor = getHybridKemScheme(schemeId);
                expect(descriptor.combiner).toBe("X-Wing");
                expect(descriptor.kem).toBe(ml_kem768_x25519);

                // The X-Wing shared secret is the AES-256-GCM key: decrypting with it directly works.
                const seed = fixedSeed("x-wing", 32);
                const privateKey = await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, seed);
                const ciphertext = await (await privateKey.getPublicKey()).encrypt(MESSAGE);
                const {encryptedMessage, encryptedSharedSecret} = new MlKemCiphertextEncoder().decode(ciphertext);
                const aesKey = ml_kem768_x25519.decapsulate(encryptedSharedSecret, seed);
                const {AES256GCMSymmetricEncryptionKey} = await import("../../src/crypto/encryption/symmetric-encryption/encryption-interface");
                expect(await AES256GCMSymmetricEncryptionKey.createFromBytes(aesKey).decrypt(encryptedMessage)).toEqual(MESSAGE);
                expect(ml_kem768_x25519.keygen(seed).publicKey).toEqual(await (await privateKey.getPublicKey()).getRawPublicKey());
            });

            it.each([
                {schemeId: PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM, info: "MLKEM768-P256", mlKem: ml_kem768, curve: p256},
                {schemeId: PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM, info: "MLKEM1024-P384", mlKem: ml_kem1024, curve: p384},
            ] as const)("derives the $info AES key with the ETSI CatKDF over HKDF-SHA-384", async ({schemeId, info, mlKem, curve}) => {
                const descriptor = getHybridKemScheme(schemeId);
                expect(descriptor.combiner).toBe("ETSI-CatKDF");
                expect(CATKDF_HASH).toBe(sha384);

                // Rebuild the component keys from the root seed, as combineKEMS expands it with SHAKE256.
                const seed = fixedSeed(`catkdf:${schemeId}`, 32);
                const mlKemSeedLength = mlKem.lengths.seed!;
                const ecdhSeedLength = curve.lengths.seed!;
                const expanded = shake256(seed, {dkLen: mlKemSeedLength + ecdhSeedLength});
                const mlKemKeys = mlKem.keygen(expanded.slice(0, mlKemSeedLength));
                const ecdhSecretKey = curve.utils.randomSecretKey(expanded.slice(mlKemSeedLength));
                const ecdhPublicKey = curve.getPublicKey(ecdhSecretKey, true);

                const privateKey = await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, seed);
                const publicKey = await privateKey.getPublicKey();
                const rawPublicKey = await publicKey.getRawPublicKey();
                // Public key = ML-KEM ‖ compressed ECDH point.
                expect(rawPublicKey).toEqual(new Uint8Array([...mlKemKeys.publicKey, ...ecdhPublicKey]));

                const ciphertext = await publicKey.encrypt(MESSAGE);
                const kemCiphertext = new MlKemCiphertextEncoder().decode(ciphertext).encryptedSharedSecret;
                const ctMlKem = kemCiphertext.slice(0, mlKem.lengths.cipherText);
                const ctEcdh = kemCiphertext.slice(mlKem.lengths.cipherText);

                // Component secrets: ML-KEM decapsulation, and ECDH x-coordinate (SP 800-56A Z).
                const ssMlKem = mlKem.decapsulate(ctMlKem, mlKemKeys.secretKey);
                const ssEcdh = curve.getSharedSecret(ecdhSecretKey, ctEcdh).slice(1);

                const expected = etsiCatKdf({
                    hash: sha384,
                    secrets: [ssEcdh, ssMlKem],
                    MA: lengthPrefixedConcat(ecdhPublicKey, mlKemKeys.publicKey),
                    MB: lengthPrefixedConcat(ctEcdh, ctMlKem),
                    info: new TextEncoder().encode(info),
                    label: new TextEncoder().encode("CARMENTIS-PKE-AES-256-GCM-V1"),
                    length: 32,
                });
                expect(kemSharedSecret(schemeId, seed, ciphertext)).toEqual(expected);
                expect(CATKDF_LABEL).toEqual(new TextEncoder().encode("CARMENTIS-PKE-AES-256-GCM-V1"));

                // Every CatKDF input changes the key.
                const pks = [mlKemKeys.publicKey, ecdhPublicKey];
                const cts = [ctMlKem, ctEcdh];
                const sss = [ssMlKem, ssEcdh];
                const infoBytes = new TextEncoder().encode(info);
                const flip = (bytes: Uint8Array) => { const copy = Uint8Array.from(bytes); copy[0] ^= 1; return copy; };
                expect(deriveCatKdfHybridKey(infoBytes, pks, cts, sss)).toEqual(expected);
                for (const index of [0, 1]) {
                    expect(deriveCatKdfHybridKey(infoBytes, pks.map((x, i) => i === index ? flip(x) : x), cts, sss)).not.toEqual(expected);
                    expect(deriveCatKdfHybridKey(infoBytes, pks, cts.map((x, i) => i === index ? flip(x) : x), sss)).not.toEqual(expected);
                    expect(deriveCatKdfHybridKey(infoBytes, pks, cts, sss.map((x, i) => i === index ? flip(x) : x))).not.toEqual(expected);
                }
                expect(deriveCatKdfHybridKey(flip(infoBytes), pks, cts, sss)).not.toEqual(expected);
            });

            it("gives each CatKDF scheme a distinct info", () => {
                const seed = fixedSeed("same seed", 32);
                const p256Key = getHybridKemScheme(PublicKeyEncryptionSchemeId.ML_KEM_768_P256_AES_256_GCM).kem.keygen(seed);
                const p384Key = getHybridKemScheme(PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM).kem.keygen(seed);
                expect(p256Key.publicKey).not.toEqual(p384Key.publicKey);
            });

            it("rejects a combiner call that does not have exactly two components", () => {
                const one = [new Uint8Array(32)];
                expect(() => deriveCatKdfHybridKey(new Uint8Array(1), one, one, one)).toThrow(/two components/);
            });
        });

        it("describes exactly the three hybrid schemes", () => {
            expect(Object.keys(HYBRID_KEM_SCHEMES).map(Number).sort()).toEqual([1, 2, 3]);
            expect(isHybridKemScheme(PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM)).toBe(false);
            expect(isHybridKemScheme(42)).toBe(false);
            expect(() => getHybridKemScheme(PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM)).toThrow(/Not a hybrid/);
        });

        it("still rejects unknown scheme identifiers", async () => {
            await expect(CryptoSchemeFactory.createPublicEncryptionKey(42, new Uint8Array(32))).rejects.toThrow(/Not supported/);
            await expect(CryptoSchemeFactory.createPrivateDecryptionKey(42, new Uint8Array(32))).rejects.toThrow(/Not supported/);
            expect(() => CryptoSchemeFactory.getPkeSeedLength(42)).toThrow(/Not supported/);
        });

        describe("ML-KEM-768 private keys", () => {
            it("round-trip through the HCV string encoding", async () => {
                const encoder = HCVPkeEncoder.createBase64HCVPkeEncoder();
                const privateKey = await MlKemPrivateDecryptionKey.genFromSeed(fixedSeed("ml-kem", 64));
                const publicKey = await privateKey.getPublicKey();

                const decoded = await encoder.decodePrivateDecryptionKey(await encoder.encodePrivateDecryptionKey(privateKey));
                expect(await (await decoded.getPublicKey()).getRawPublicKey()).toEqual(await publicKey.getRawPublicKey());
                expect(await decoded.decrypt(await publicKey.encrypt(MESSAGE))).toEqual(MESSAGE);
            });

            it("rebuild from the secret key the same key pair as from the seed", async () => {
                const fromSeed = await MlKemPrivateDecryptionKey.genFromSeed(fixedSeed("ml-kem", 64));
                const fromSecretKey = await CryptoSchemeFactory.createPrivateDecryptionKey(
                    PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM, fromSeed.getRawPrivateKey(),
                );
                expect(fromSecretKey.getRawPrivateKey()).toEqual(fromSeed.getRawPrivateKey());
                expect(await (await fromSecretKey.getPublicKey()).getRawPublicKey())
                    .toEqual(await (await fromSeed.getPublicKey()).getRawPublicKey());
                expect(CryptoSchemeFactory.getPkeSeedLength(PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM)).toBe(64);
            });

            it("reject a private key that is neither a seed nor a secret key", async () => {
                await expect(CryptoSchemeFactory.createPrivateDecryptionKey(
                    PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM, new Uint8Array(100),
                )).rejects.toThrow(/64 bytes/);
            });
        });

        describe("pinned vectors", () => {
            if (!existsSync(FIXTURE_PATH)) {
                throw new Error(`Missing ${FIXTURE_PATH}; see the header of this spec to generate it`);
            }
            const vectors: HybridKemVector[] = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));

            it("covers every hybrid scheme", () => {
                expect(vectors.map(({schemeId}) => schemeId).sort()).toEqual(SCHEMES.map(({schemeId}) => schemeId).sort());
            });

            it.each(vectors.map((vector) => [vector.schemeId, vector] as const))(
                "scheme %s: re-derives the public key and decrypts the stored ciphertext",
                async (_, vector) => {
                    const privateKey = await CryptoSchemeFactory.createPrivateDecryptionKey(vector.schemeId, unhex(vector.seed));
                    expect(hex(await (await privateKey.getPublicKey()).getRawPublicKey())).toBe(vector.publicKey);
                    expect(hex(await privateKey.decrypt(unhex(vector.ciphertext)))).toBe(vector.plaintext);
                },
            );
        });
    });
}
