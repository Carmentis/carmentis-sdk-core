/**
 * Retro-compatibility of the cryptography backed by the `@noble/*` packages.
 *
 * `tests/fixtures/noble-compat-vectors.json` pins what the SDK produced with the noble
 * versions it shipped before an upgrade: signatures, public keys derived from seeds,
 * hashes, KDF outputs and ciphertexts. This spec checks that the current implementation
 * still verifies, re-derives and decrypts all of them, so that data signed or encrypted
 * by an earlier SDK release stays usable.
 *
 * The fixture is meant to be generated once and never rewritten. To (re)generate it, which
 * should only be done with noble versions known to be correct, run:
 *
 *     NOBLE_COMPAT_GENERATE=1 pnpm vitest run --globals --project node tests/unit/noble-compat.spec.ts
 */
import {describe, expect, it} from "vitest";
import {existsSync, readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {Secp256k1PrivateSignatureKey} from "../../src/crypto/signature/secp256k1/Secp256k1PrivateSignatureKey";
import {Secp256k1PublicSignatureKey} from "../../src/crypto/signature/secp256k1/Secp256k1PublicSignatureKey";
import {Ed25519PrivateSignatureKey} from "../../src/crypto/signature/ed25519/Ed25519PrivateSignatureKey";
import {Ed25519PublicSignatureKey} from "../../src/crypto/signature/ed25519/Ed25519PublicSignatureKey";
import {MLDSA65PrivateSignatureKey, MLDSA65PublicSignatureKey} from "../../src/crypto/signature/ml-dsa-65";
import {JwkPrivateSignatureKey} from "../../src/crypto/signature/jwk/JwkPrivateSignatureKey";
import {JwkPublicSignatureKey} from "../../src/crypto/signature/jwk/JwkPublicSignatureKey";
import {JwkSignatureAlgorithmName, SignatureJwk} from "../../src/crypto/signature/jwk/JwkSignatureAlgorithm";
import {PrivateSignatureKey} from "../../src/crypto/signature/PrivateSignatureKey";
import {PublicSignatureKey} from "../../src/crypto/signature/PublicSignatureKey";
import {SignatureSchemeId} from "../../src/crypto/signature/SignatureSchemeId";
import {CryptoSchemeFactory} from "../../src/crypto/CryptoSchemeFactory";
import {CryptoEncoderFactory} from "../../src/crypto/encoder/CryptoEncoderFactory";
import {Secp256k1} from "../../src/crypto/secp256k1";
import {MLDsa} from "../../src/crypto/ml-dsa";
import {MLKem} from "../../src/crypto/ml-kem";
import {Aes} from "../../src/crypto/aes";
import {Hashes} from "../../src/crypto/hashes";
import {HKDF} from "../../src/crypto/kdf/HKDF";
import {PBKDF2} from "../../src/crypto/kdf/PBKDF2";
import {Scrypt} from "../../src/crypto/kdf/Scrypt";
import {Argon2id} from "../../src/crypto/kdf/Argon2id";
import {AES256GCMSymmetricEncryptionKey} from "../../src/crypto/encryption/symmetric-encryption/encryption-interface";
import {MlKemPrivateDecryptionKey} from "../../src/crypto/encryption/public-key-encryption/MlKemPrivateDecryptionKey";
import {PublicKeyEncryptionSchemeId} from "../../src/crypto/encryption/public-key-encryption/PublicKeyEncryptionSchemeId";
import {WalletCrypto} from "../../src/wallet/WalletCrypto";
import {WalletKeyFileService} from "../../src/wallet/export/WalletKeyFileService";
import {WalletKeyFileBuilder} from "../../src/wallet/export/WalletKeyFileBuilder";
import {KeyFileEncryptionSchemeRegistry} from "../../src/wallet/export/KeyFileEncryptionSchemeRegistry";
import {Argon2idAes256GcmV1Scheme} from "../../src/wallet/export/Argon2idAes256GcmV1Scheme";
import {ExportedWalletMapper} from "../../src/wallet/export/ExportedWalletMapper";

const FIXTURE_PATH = resolve(__dirname, "../fixtures/noble-compat-vectors.json");
const GENERATE = process.env.NOBLE_COMPAT_GENERATE === "1";

/** Generous timeout: generating the SLH-DSA `s` vectors takes seconds in pure JS. */
const TIMEOUT = 300_000;

const MESSAGE = new TextEncoder().encode("Carmentis noble retro-compatibility vector");
const OTHER_MESSAGE = new TextEncoder().encode("Carmentis noble retro-compatibility vectoR");

/** Fast Argon2id costs, so that the key-file and KDF vectors stay quick to check. */
const FAST_ARGON2ID = {t: 1, m: 256, p: 1};

// ---------------------------------------------------------------------------------------
// Fixture format
// ---------------------------------------------------------------------------------------

/** How to rebuild the keys of a signature vector. */
type SignerKind =
    | "secp256k1"            // Secp256k1PrivateSignatureKey built from a raw private key
    | "secp256k1-from-seed"  // Secp256k1PrivateSignatureKey.genFromSeed (VB actor keys)
    | "ed25519"              // Ed25519PrivateSignatureKey
    | "ml-dsa-65"            // MLDSA65PrivateSignatureKey built from a 32-byte seed
    | "secp256k1-helper"     // the low-level Secp256k1 helper of src/crypto/secp256k1.ts
    | "ml-dsa-helper"        // the low-level MLDsa helper of src/crypto/ml-dsa.ts
    | "jwk";                 // JwkPrivateSignatureKey

interface SignatureVector {
    name: string;
    kind: SignerKind;
    /** Private key or seed, hex; absent for JWK vectors. */
    secret?: string;
    /** Private JWK, for JWK vectors. */
    privateJwk?: SignatureJwk;
    /** Public JWK, for JWK vectors. */
    publicJwk?: SignatureJwk;
    /** Raw public key bytes, hex. */
    publicKey?: string;
    /** Public key as encoded by the default string signature encoder. */
    encodedPublicKey?: string;
    message: string;
    signature: string;
    /** Whether signing is deterministic, so that re-signing must give the same bytes. */
    deterministic: boolean;
}

interface Vectors {
    signatures: SignatureVector[];
    derivation: {
        walletSeed: string;
        accountSeed: string;
        accountSignaturePublicKeys: Record<string, string>;
        accountEncryptionPublicKey: string;
        vbSeed: string;
        vbActorPublicKeys: Record<string, string>;
    };
    hashes: { input: string; sha256: string; sha512: string }[];
    kdf: {
        hkdf: { ikm: string; salt: string; info: string; length: number; output: string };
        hkdfNoSalt: { ikm: string; info: string; length: number; output: string };
        pbkdf2: { password: string; salt: string; length: number; output: string };
        scrypt: { password: string; salt: string; length: number; output: string };
        argon2id: { params: typeof FAST_ARGON2ID; password: string; salt: string; length: number; output: string };
    };
    aesGcm: {
        key: string;
        plaintext: string;
        associatedData: string;
        ciphertext: string;
        raw: { key: string; iv: string; plaintext: string; ciphertext: string };
    };
    mlKem: {
        seed: string;
        publicKey: string;
        plaintext: string;
        ciphertext: string;
        helper: { seed: string; publicKey: string; cipherText: string; sharedSecret: string };
    };
    keyFile: { password: string; file: string; payload: unknown };
}

// ---------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const unhex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, "hex"));

/** Fixed, label-dependent bytes; only used at generation time, the fixture stores the result. */
function fixedBytes(label: string, length: number): Uint8Array {
    const out = new Uint8Array(length);
    let block = Hashes.sha512AsBinary(new TextEncoder().encode(`noble-compat:${label}`));
    for (let offset = 0; offset < length; offset += block.length) {
        out.set(block.subarray(0, Math.min(block.length, length - offset)), offset);
        block = Hashes.sha512AsBinary(block);
    }
    return out;
}

/** JWK algorithms pinned by the fixture; covers every noble-backed JWK backend. */
const JWK_ALGORITHMS: JwkSignatureAlgorithmName[] = [
    "ES256K",
    "Ed25519",
    "ML-DSA-44",
    "ML-DSA-65",
    "ML-DSA-87",
    "SLH-DSA-SHA2-128f",
    "SLH-DSA-SHAKE-128f",
    "SLH-DSA-SHA2-128s",
    "SLH-DSA-SHAKE-192s",
    "SLH-DSA-SHA2-256s",
];

const DETERMINISTIC_JWK: ReadonlySet<string> = new Set(["ES256K", "Ed25519"]);

/** Builds the private key of a native signature vector from its secret. */
function nativePrivateKey(kind: SignerKind, secret: Uint8Array): PrivateSignatureKey {
    switch (kind) {
        case "secp256k1":
            return new Secp256k1PrivateSignatureKey(secret);
        case "secp256k1-from-seed":
            return Secp256k1PrivateSignatureKey.genFromSeed(secret);
        case "ed25519":
            return new Ed25519PrivateSignatureKey(secret);
        case "ml-dsa-65":
            return new MLDSA65PrivateSignatureKey(secret);
        default:
            throw new Error(`Not a native signature key kind: ${kind}`);
    }
}

/** Builds the public key of a native signature vector from its raw bytes. */
function nativePublicKey(kind: SignerKind, publicKey: Uint8Array): PublicSignatureKey {
    switch (kind) {
        case "secp256k1":
        case "secp256k1-from-seed":
            return new Secp256k1PublicSignatureKey(publicKey);
        case "ed25519":
            return new Ed25519PublicSignatureKey(publicKey);
        case "ml-dsa-65":
            return new MLDSA65PublicSignatureKey(publicKey);
        default:
            throw new Error(`Not a native signature key kind: ${kind}`);
    }
}

/** Signs `message` the way the vector's signer does. */
async function signWith(vector: SignatureVector, message: Uint8Array): Promise<Uint8Array> {
    switch (vector.kind) {
        case "secp256k1-helper":
            return Secp256k1.sign(unhex(vector.secret!), message);
        case "ml-dsa-helper":
            return MLDsa.sign(MLDsa.generateKeyPair(unhex(vector.secret!)).privateKey, message);
        case "jwk":
            return (await JwkPrivateSignatureKey.fromJwk(vector.privateJwk!)).sign(message);
        default:
            return nativePrivateKey(vector.kind, unhex(vector.secret!)).sign(message);
    }
}

/** Verifies `signature` over `message` the way the vector's verifier does. */
async function verifyWith(vector: SignatureVector, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
    switch (vector.kind) {
        case "secp256k1-helper":
            return Secp256k1.verify(unhex(vector.publicKey!), message, signature);
        case "ml-dsa-helper":
            return MLDsa.verify(unhex(vector.publicKey!), message, signature);
        case "jwk":
            return (await JwkPublicSignatureKey.fromJwk(vector.publicJwk!)).verify(message, signature);
        default:
            return nativePublicKey(vector.kind, unhex(vector.publicKey!)).verify(message, signature);
    }
}

/**
 * Re-derives the public key of a vector from its secret.
 * Returns `undefined` for the signers that cannot derive one.
 */
async function derivePublicKey(vector: SignatureVector): Promise<Uint8Array | undefined> {
    switch (vector.kind) {
        case "secp256k1-helper":
            return Secp256k1.publicKeyFromPrivateKey(unhex(vector.secret!));
        case "ml-dsa-helper":
            return MLDsa.generateKeyPair(unhex(vector.secret!)).publicKey;
        case "jwk":
            return (await (await JwkPrivateSignatureKey.fromJwk(vector.privateJwk!)).getPublicKey()).getRawPublicKeyBytes();
        case "secp256k1-from-seed":
            // genFromSeed historically stored the seed hex-encoded, so getPublicKey threw;
            // its public key is the one of the same bytes used as a raw private key.
            return (await new Secp256k1PrivateSignatureKey(unhex(vector.secret!)).getPublicKey()).getPublicKeyAsBytes();
        default:
            return (await nativePrivateKey(vector.kind, unhex(vector.secret!)).getPublicKey()).getPublicKeyAsBytes();
    }
}

function keyFileService(): WalletKeyFileService {
    return new WalletKeyFileService(new KeyFileEncryptionSchemeRegistry(new Argon2idAes256GcmV1Scheme(FAST_ARGON2ID)));
}

/** JSON round trip, so that payloads compare the way they are stored in the fixture. */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

// ---------------------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------------------

async function nativeSignatureVector(name: string, kind: SignerKind, secret: Uint8Array): Promise<SignatureVector> {
    const privateKey = nativePrivateKey(kind, secret);
    // genFromSeed keys cannot expose their public key (see derivePublicKey).
    const publicKey = kind === "secp256k1-from-seed"
        ? await new Secp256k1PrivateSignatureKey(secret).getPublicKey()
        : await privateKey.getPublicKey();
    // Not every scheme has a string encoding (Ed25519 has none).
    const encodedPublicKey = await CryptoEncoderFactory.defaultStringSignatureEncoder()
        .encodePublicKey(publicKey)
        .catch(() => undefined);
    return {
        name,
        kind,
        secret: hex(secret),
        publicKey: hex(await publicKey.getPublicKeyAsBytes()),
        encodedPublicKey,
        message: hex(MESSAGE),
        signature: hex(await privateKey.sign(MESSAGE)),
        deterministic: kind !== "ml-dsa-65",
    };
}

async function generateVectors(): Promise<Vectors> {
    const signatures: SignatureVector[] = [
        await nativeSignatureVector("native secp256k1", "secp256k1", fixedBytes("secp256k1", 32)),
        await nativeSignatureVector("native secp256k1 from seed", "secp256k1-from-seed", fixedBytes("secp256k1-seed", 32)),
        await nativeSignatureVector("native ed25519", "ed25519", fixedBytes("ed25519", 32)),
        await nativeSignatureVector("native ML-DSA-65", "ml-dsa-65", fixedBytes("ml-dsa-65", 32)),
    ];

    const secpHelperKey = fixedBytes("secp256k1-helper", 32);
    signatures.push({
        name: "Secp256k1 helper",
        kind: "secp256k1-helper",
        secret: hex(secpHelperKey),
        publicKey: hex(Secp256k1.publicKeyFromPrivateKey(secpHelperKey)),
        message: hex(MESSAGE),
        signature: hex(Secp256k1.sign(secpHelperKey, MESSAGE)),
        deterministic: true,
    });

    const mlDsaHelperSeed = fixedBytes("ml-dsa-helper", 32);
    const mlDsaHelperKeys = MLDsa.generateKeyPair(mlDsaHelperSeed);
    signatures.push({
        name: "MLDsa helper",
        kind: "ml-dsa-helper",
        secret: hex(mlDsaHelperSeed),
        publicKey: hex(mlDsaHelperKeys.publicKey),
        message: hex(MESSAGE),
        signature: hex(MLDsa.sign(mlDsaHelperKeys.privateKey, MESSAGE)),
        deterministic: false,
    });

    for (const alg of JWK_ALGORITHMS) {
        const privateKey = await JwkPrivateSignatureKey.gen(alg);
        const publicKey = await privateKey.getPublicKey();
        signatures.push({
            name: `JWK ${alg}`,
            kind: "jwk",
            privateJwk: privateKey.getPrivateJwk(),
            publicJwk: privateKey.getPublicJwk(),
            publicKey: hex(publicKey.getRawPublicKeyBytes()),
            message: hex(MESSAGE),
            signature: hex(await privateKey.sign(MESSAGE)),
            deterministic: DETERMINISTIC_JWK.has(alg),
        });
    }

    // Wallet → account → keys, the derivation chain wallets rely on.
    const walletSeed = fixedBytes("wallet", 64);
    const account = WalletCrypto.fromSeed(walletSeed).getDefaultAccountCrypto();
    const accountSignaturePublicKeys: Record<string, string> = {};
    for (const schemeId of [SignatureSchemeId.SECP256K1, SignatureSchemeId.ML_DSA_65, SignatureSchemeId.ED25519]) {
        const publicKey = await account.getPublicSignatureKey(schemeId);
        accountSignaturePublicKeys[String(schemeId)] = hex(await publicKey.getPublicKeyAsBytes());
    }
    const accountEncryptionPublicKey = await (await account.getPublicEncryptionKey(
        PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM,
    )).getRawPublicKey();

    const vbSeed = fixedBytes("vb", 32);
    const vbActorPublicKeys: Record<string, string> = {};
    for (const schemeId of [SignatureSchemeId.ML_DSA_65, SignatureSchemeId.ED25519]) {
        const privateKey = CryptoSchemeFactory.createVirtualBlockchainPrivateSignature(
            CryptoSchemeFactory.createDefaultKDF(), schemeId, walletSeed, vbSeed,
        );
        vbActorPublicKeys[String(schemeId)] = hex(await (await privateKey.getPublicKey()).getPublicKeyAsBytes());
    }

    const hashInputs = [new Uint8Array(0), MESSAGE, fixedBytes("hash-input", 1000)];

    const hkdfIkm = fixedBytes("hkdf-ikm", 32);
    const hkdfSalt = fixedBytes("hkdf-salt", 16);
    const hkdfInfo = new TextEncoder().encode("SIG_0");
    const kdfPassword = "correct horse battery staple";
    const kdfSalt = hex(fixedBytes("kdf-salt", 16));

    const aesKey = fixedBytes("aes-key", 32);
    const aesPlaintext = fixedBytes("aes-plaintext", 77);
    const aesAssociatedData = new TextEncoder().encode("associated data");
    const aesRawIv = fixedBytes("aes-iv", 12);

    const mlKemSeed = fixedBytes("ml-kem", 64);
    const mlKemKey = await MlKemPrivateDecryptionKey.genFromSeed(mlKemSeed);
    const mlKemPlaintext = fixedBytes("ml-kem-plaintext", 50);
    const mlKemHelperSeed = fixedBytes("ml-kem-helper", 64);
    const mlKemHelperKeys = MLKem.generateKeyPair(mlKemHelperSeed);
    const mlKemHelperEncapsulation = MLKem.encapsulate(mlKemHelperKeys.publicKey);

    const keyFilePassword = "noble compat password";
    const keyFilePayload = new WalletKeyFileBuilder()
        .addWallet({
            name: "seed-wallet",
            privateKey: ExportedWalletMapper.seedKeyFromWallet(WalletCrypto.fromSeed(walletSeed), SignatureSchemeId.SECP256K1),
            actorPassphrase: "actor passphrase",
            createdAt: "2026-01-01T00:00:00.000Z",
        })
        .build(new Date("2026-01-01T00:00:00.000Z"));
    const keyFile = await keyFileService().exportToBase64(keyFilePayload, keyFilePassword);

    return {
        signatures,
        derivation: {
            walletSeed: hex(walletSeed),
            accountSeed: hex(account.getAccountSeed()),
            accountSignaturePublicKeys,
            accountEncryptionPublicKey: hex(accountEncryptionPublicKey),
            vbSeed: hex(vbSeed),
            vbActorPublicKeys,
        },
        hashes: hashInputs.map((input) => ({
            input: hex(input),
            sha256: hex(Hashes.sha256AsBinary(input)),
            sha512: hex(Hashes.sha512AsBinary(input)),
        })),
        kdf: {
            hkdf: {
                ikm: hex(hkdfIkm), salt: hex(hkdfSalt), info: hex(hkdfInfo), length: 64,
                output: hex(new HKDF().deriveKey(hkdfIkm, hkdfSalt, hkdfInfo, 64)),
            },
            hkdfNoSalt: {
                ikm: hex(hkdfIkm), info: hex(hkdfInfo), length: 32,
                output: hex(new HKDF().deriveKeyNoSalt(hkdfIkm, hkdfInfo, 32)),
            },
            pbkdf2: {
                password: kdfPassword, salt: kdfSalt, length: 32,
                output: hex(new PBKDF2().deriveKey(kdfPassword, kdfSalt, 32)),
            },
            scrypt: {
                password: kdfPassword, salt: kdfSalt, length: 32,
                output: hex(new Scrypt().deriveKey(kdfPassword, kdfSalt, 32)),
            },
            argon2id: {
                params: FAST_ARGON2ID, password: kdfPassword, salt: kdfSalt, length: 32,
                output: hex(new Argon2id(FAST_ARGON2ID).deriveKey(kdfPassword, kdfSalt, 32)),
            },
        },
        aesGcm: {
            key: hex(aesKey),
            plaintext: hex(aesPlaintext),
            associatedData: hex(aesAssociatedData),
            ciphertext: hex(await AES256GCMSymmetricEncryptionKey.createFromBytes(aesKey)
                .encrypt(aesPlaintext, aesAssociatedData)),
            raw: {
                key: hex(aesKey),
                iv: hex(aesRawIv),
                plaintext: hex(aesPlaintext),
                ciphertext: hex(Aes.encryptGcm(aesKey, aesPlaintext, aesRawIv)),
            },
        },
        mlKem: {
            seed: hex(mlKemSeed),
            publicKey: hex(await (await mlKemKey.getPublicKey()).getRawPublicKey()),
            plaintext: hex(mlKemPlaintext),
            ciphertext: hex(await (await mlKemKey.getPublicKey()).encrypt(mlKemPlaintext)),
            helper: {
                seed: hex(mlKemHelperSeed),
                publicKey: hex(mlKemHelperKeys.publicKey),
                cipherText: hex(mlKemHelperEncapsulation.cipherText),
                sharedSecret: hex(mlKemHelperEncapsulation.sharedSecret),
            },
        },
        keyFile: {password: keyFilePassword, file: keyFile, payload: asJson(keyFilePayload)},
    };
}

// ---------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------

if (GENERATE) {
    describe("noble retro-compatibility vectors", () => {
        it("generates the fixture", async () => {
            const vectors = await generateVectors();
            mkdirSync(dirname(FIXTURE_PATH), {recursive: true});
            writeFileSync(FIXTURE_PATH, JSON.stringify(vectors, null, 2) + "\n");
        }, TIMEOUT);
    });
} else {
    if (!existsSync(FIXTURE_PATH)) {
        throw new Error(`Missing ${FIXTURE_PATH}; see the header of this spec to generate it`);
    }
    const vectors: Vectors = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));

    describe("noble retro-compatibility", () => {
        describe("signatures produced by earlier releases", () => {
            it.each(vectors.signatures.map((vector) => [vector.name, vector] as const))(
                "%s: verifies the stored signature",
                async (_, vector) => {
                    const message = unhex(vector.message);
                    const signature = unhex(vector.signature);
                    await expect(verifyWith(vector, message, signature)).resolves.toBe(true);
                    await expect(verifyWith(vector, OTHER_MESSAGE, signature)).resolves.toBe(false);
                },
                TIMEOUT,
            );

            it.each(vectors.signatures.map((vector) => [vector.name, vector] as const))(
                "%s: re-derives the same public key",
                async (_, vector) => {
                    const derived = await derivePublicKey(vector);
                    expect(derived && hex(derived)).toBe(vector.publicKey);
                },
                TIMEOUT,
            );

            it.each(vectors.signatures.filter((vector) => vector.deterministic).map((vector) => [vector.name, vector] as const))(
                "%s: re-signs to the same bytes",
                async (_, vector) => {
                    expect(hex(await signWith(vector, unhex(vector.message)))).toBe(vector.signature);
                },
                TIMEOUT,
            );

            it.each(vectors.signatures.filter((vector) => vector.encodedPublicKey).map((vector) => [vector.name, vector] as const))(
                "%s: decodes the encoded public key and verifies with it",
                async (_, vector) => {
                    const encoder = CryptoEncoderFactory.defaultStringSignatureEncoder();
                    const publicKey = await encoder.decodePublicKey(vector.encodedPublicKey!);
                    expect(hex(await publicKey.getPublicKeyAsBytes())).toBe(vector.publicKey);
                    await expect(publicKey.verify(unhex(vector.message), unhex(vector.signature))).resolves.toBe(true);
                },
                TIMEOUT,
            );
        });

        describe("key derivation", () => {
            const {derivation} = vectors;

            it("derives the same account seed and account keys from a wallet seed", async () => {
                const account = WalletCrypto.fromSeed(unhex(derivation.walletSeed)).getDefaultAccountCrypto();
                expect(hex(account.getAccountSeed())).toBe(derivation.accountSeed);

                for (const [schemeId, expected] of Object.entries(derivation.accountSignaturePublicKeys)) {
                    const publicKey = await account.getPublicSignatureKey(Number(schemeId));
                    expect(hex(await publicKey.getPublicKeyAsBytes()), `scheme ${schemeId}`).toBe(expected);
                }

                const encryptionKey = await account.getPublicEncryptionKey(PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM);
                expect(hex(await encryptionKey.getRawPublicKey())).toBe(derivation.accountEncryptionPublicKey);
            });

            it("derives the same virtual blockchain actor keys", async () => {
                for (const [schemeId, expected] of Object.entries(derivation.vbActorPublicKeys)) {
                    const privateKey = CryptoSchemeFactory.createVirtualBlockchainPrivateSignature(
                        CryptoSchemeFactory.createDefaultKDF(), Number(schemeId),
                        unhex(derivation.walletSeed), unhex(derivation.vbSeed),
                    );
                    expect(hex(await (await privateKey.getPublicKey()).getPublicKeyAsBytes()), `scheme ${schemeId}`)
                        .toBe(expected);
                }
            });
        });

        describe("hashes and key derivation functions", () => {
            it("computes the same SHA-256 and SHA-512 digests", () => {
                for (const {input, sha256, sha512} of vectors.hashes) {
                    expect(hex(Hashes.sha256AsBinary(unhex(input)))).toBe(sha256);
                    expect(hex(Hashes.sha512AsBinary(unhex(input)))).toBe(sha512);
                }
            });

            it("derives the same HKDF outputs", () => {
                const {hkdf, hkdfNoSalt} = vectors.kdf;
                expect(hex(new HKDF().deriveKey(unhex(hkdf.ikm), unhex(hkdf.salt), unhex(hkdf.info), hkdf.length)))
                    .toBe(hkdf.output);
                expect(hex(new HKDF().deriveKeyNoSalt(unhex(hkdfNoSalt.ikm), unhex(hkdfNoSalt.info), hkdfNoSalt.length)))
                    .toBe(hkdfNoSalt.output);
            });

            it("derives the same password-based keys", () => {
                const {pbkdf2, scrypt, argon2id} = vectors.kdf;
                expect(hex(new PBKDF2().deriveKey(pbkdf2.password, pbkdf2.salt, pbkdf2.length))).toBe(pbkdf2.output);
                expect(hex(new Scrypt().deriveKey(scrypt.password, scrypt.salt, scrypt.length))).toBe(scrypt.output);
                expect(hex(new Argon2id(argon2id.params).deriveKey(argon2id.password, argon2id.salt, argon2id.length)))
                    .toBe(argon2id.output);
            }, TIMEOUT);
        });

        describe("encrypted data produced by earlier releases", () => {
            it("decrypts the stored AES-256-GCM ciphertexts", async () => {
                const {aesGcm} = vectors;
                const key = AES256GCMSymmetricEncryptionKey.createFromBytes(unhex(aesGcm.key));
                expect(hex(await key.decrypt(unhex(aesGcm.ciphertext), unhex(aesGcm.associatedData))))
                    .toBe(aesGcm.plaintext);

                const {raw} = aesGcm;
                expect(hex(Aes.encryptGcm(unhex(raw.key), unhex(raw.plaintext), unhex(raw.iv)))).toBe(raw.ciphertext);
                expect(hex(Aes.decryptGcm(unhex(raw.key), unhex(raw.ciphertext), unhex(raw.iv)))).toBe(raw.plaintext);
            });

            it("re-derives the ML-KEM-768 key and decrypts the stored ciphertext", async () => {
                const {mlKem} = vectors;
                const key = await MlKemPrivateDecryptionKey.genFromSeed(unhex(mlKem.seed));
                expect(hex(await (await key.getPublicKey()).getRawPublicKey())).toBe(mlKem.publicKey);
                expect(hex(await key.decrypt(unhex(mlKem.ciphertext)))).toBe(mlKem.plaintext);

                const {helper} = mlKem;
                const helperKeys = MLKem.generateKeyPair(unhex(helper.seed));
                expect(hex(helperKeys.publicKey)).toBe(helper.publicKey);
                expect(hex(MLKem.decapsulate(unhex(helper.cipherText), helperKeys.secretKey))).toBe(helper.sharedSecret);
            });

            it("imports the stored wallet key file", async () => {
                const {keyFile} = vectors;
                const imported = await keyFileService().importFromBase64(keyFile.file, keyFile.password);
                expect(asJson(imported)).toEqual(keyFile.payload);
            }, TIMEOUT);
        });
    });
}
