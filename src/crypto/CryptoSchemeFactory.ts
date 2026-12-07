import {
    AES256GCMSymmetricEncryptionKey,
    AES256GCMSymmetricEncryptionScheme,
    DecapsulationKey,
    SymmetricEncryptionKey,
    SymmetricEncryptionKeyScheme,
    SymmetricEncryptionSchemeId,
} from "./encryption/symmetric-encryption/encryption-interface";
import {MLDSA65PrivateSignatureKey, MLDSA65PublicSignatureKey, MLDSA65SignatureScheme} from "./signature/ml-dsa-65";
import {CryptographicHash, CryptographicHashSchemeId, Sha256CryptographicHash} from "./hash/hash-interface";

import {PBKDF2} from "./kdf/PBKDF2";
import {Scrypt} from "./kdf/Scrypt";
import {Argon2id, Argon2idParams} from "./kdf/Argon2id";
import {PasswordBasedKeyDerivationFunction} from "./kdf/PasswordBasedKeyDerivationFunction";
import {KeyDerivationFunction} from "./kdf/KeyDerivationFunction";
import {HKDF} from "./kdf/HKDF";
import {PasswordBasedKeyDerivationFunctionSchemeId} from "./kdf/PasswordBasedKeyDerivationFunctionSchemeId";
import {
    AbstractPrivateDecryptionKey,
    AbstractPublicEncryptionKey
} from "./encryption/public-key-encryption/PublicKeyEncryptionSchemeInterface";
import {PublicKeyEncryptionSchemeId} from "./encryption/public-key-encryption/PublicKeyEncryptionSchemeId";
import {MlKemPublicEncryptionKey} from "./encryption/public-key-encryption/MlKemPublicEncryptionKey";
import {MlKemPrivateDecryptionKey} from "./encryption/public-key-encryption/MlKemPrivateDecryptionKey";
import {HybridKemPublicEncryptionKey} from "./encryption/public-key-encryption/HybridKemPublicEncryptionKey";
import {HybridKemPrivateDecryptionKey} from "./encryption/public-key-encryption/HybridKemPrivateDecryptionKey";
import {getHybridKemScheme, isHybridKemScheme} from "./encryption/public-key-encryption/HybridKemSchemes";
import {PublicSignatureKey} from "./signature/PublicSignatureKey";
import {SignatureScheme} from "./signature/SignatureScheme";
import {PrivateSignatureKey} from "./signature/PrivateSignatureKey";
import {SignatureSchemeId} from "./signature/SignatureSchemeId";
import {Secp256k1SignatureScheme} from "./signature/secp256k1/Secp256k1SignatureScheme";
import {Secp256k1PublicSignatureKey} from "./signature/secp256k1/Secp256k1PublicSignatureKey";
import {Secp256k1PrivateSignatureKey} from "./signature/secp256k1/Secp256k1PrivateSignatureKey";
import {Ed25519SignatureScheme} from "./signature/ed25519/Ed25519SignatureScheme";
import {Ed25519PrivateSignatureKey} from "./signature/ed25519/Ed25519PrivateSignatureKey";
import {Ed25519PublicSignatureKey} from "./signature/ed25519/Ed25519PublicSignatureKey";
import {JwkPublicSignatureKey} from "./signature/jwk/JwkPublicSignatureKey";
import {JwkPrivateSignatureKey} from "./signature/jwk/JwkPrivateSignatureKey";

export class CryptoSchemeFactory {
    static createPrivateSignatureKey( schemeId: number, seed: Uint8Array ): PrivateSignatureKey {
        switch (schemeId) {
            case SignatureSchemeId.SECP256K1: return new Secp256k1PrivateSignatureKey(seed);
            case SignatureSchemeId.ML_DSA_65: return new MLDSA65PrivateSignatureKey(seed);
            case SignatureSchemeId.ED25519: return new Ed25519PrivateSignatureKey(seed.slice(0, 32))
            default: throw `Not supported signature scheme ID: ${schemeId}`
        }
    }

    static createVirtualBlockchainPrivateSignature( kdf: KeyDerivationFunction, schemeId: SignatureSchemeId, walletSeed: Uint8Array , vbSeed: Uint8Array ): PrivateSignatureKey {
        const actorSeed = new Uint8Array([...walletSeed, ...vbSeed])
        const encoder = new TextEncoder();
        const seed = kdf.deriveKeyNoSalt(actorSeed, encoder.encode("VB_ACTOR_KEY"), 32);

        switch (schemeId) {
            case SignatureSchemeId.ML_DSA_65: return new MLDSA65PrivateSignatureKey(seed);
            case SignatureSchemeId.SECP256K1: return Secp256k1PrivateSignatureKey.genFromSeed(seed);
            case SignatureSchemeId.ED25519: return new Ed25519PrivateSignatureKey(seed.slice(0, 32));
            default: throw `Not supported signature scheme ID: ${schemeId}`
        }
    }

    /**
     * Derives a symmetric encryption key from the provided password using the specified key derivation and encryption algorithms.
     *
     * @param {string} password - The password from which the encryption key will be derived.
     * @param {PasswordBasedKeyDerivationFunctionSchemeId} [pbkdfSchemeId=PasswordBasedKeyDerivationFunctionSchemeId.PBKDF2] - The ID of the password-based key derivation function algorithm to use.
     * @param {SymmetricEncryptionSchemeId} [symmetricEncryptionSchemeId=SymmetricEncryptionSchemeId.AES_256_GCM] - The ID of the symmetric encryption algorithm to create the key for.
     * @return {SymmetricEncryptionKey} A symmetric encryption key derived from the password using the specified algorithms.
     */
    static deriveKeyFromPassword(
        password: string,
        pbkdfSchemeId: PasswordBasedKeyDerivationFunctionSchemeId = PasswordBasedKeyDerivationFunctionSchemeId.PBKDF2,
        symmetricEncryptionSchemeId: SymmetricEncryptionSchemeId = SymmetricEncryptionSchemeId.AES_256_GCM,
    ): SymmetricEncryptionKey {
        const symmetricEncryptionScheme = CryptoSchemeFactory.createSymmetricEncryptionKeyScheme(symmetricEncryptionSchemeId);
        const keyLength = symmetricEncryptionScheme.getDefaultKeyLength();
        const pbkdf = CryptoSchemeFactory.createDefaultPBKDF();
        const rawKey = pbkdf.deriveKeyNoSalt(password, keyLength);
        return CryptoSchemeFactory.createSymmetricEncryptionKey(symmetricEncryptionSchemeId, rawKey);
    }


    createDecapsulationKey( schemeId: number, walletSeed: Uint8Array  ): DecapsulationKey {
        switch (schemeId) {
            default: throw `Not supported encryption scheme ID: ${schemeId}`
        }
    }

    createVirtualBlockchainDecapsulationKey( schemeId: number, walletSeed: Uint8Array, vbSeed: Uint8Array ): DecapsulationKey {
        switch (schemeId) {
            default: throw `Not supported encryption scheme ID: ${schemeId}`
        }
    }

    async createPublicSignatureKey( schemeId: number, publicKey: Uint8Array ): Promise<PublicSignatureKey> {
       return CryptoSchemeFactory.createPublicSignatureKey(schemeId, publicKey);
    }

    static async createPublicSignatureKey( schemeId: number, publicKey: Uint8Array ): Promise<PublicSignatureKey> {
        switch (schemeId) {
            case SignatureSchemeId.SECP256K1: return new Secp256k1PublicSignatureKey(publicKey);
            case SignatureSchemeId.ML_DSA_65: return new MLDSA65PublicSignatureKey(publicKey);
            case SignatureSchemeId.ED25519: return new Ed25519PublicSignatureKey(publicKey);
            case SignatureSchemeId.JWK: return JwkPublicSignatureKey.fromBytes(publicKey)
            default: throw new Error(`Not supported signature scheme ID: ${schemeId}`)
        }
    }

    static async createPublicEncryptionKey( schemeId: number, publicKey: Uint8Array ): Promise<AbstractPublicEncryptionKey> {
        if (schemeId === PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM) return new MlKemPublicEncryptionKey(publicKey);
        if (isHybridKemScheme(schemeId)) return new HybridKemPublicEncryptionKey(schemeId, publicKey);
        throw Error(`Not supported scheme ID: ${schemeId}`)
    }

    /**
     * Creates the private decryption key of a public-key encryption scheme.
     *
     * For ML-KEM-768, `privateKeyOrSeed` is either the 64-byte key generation seed or the
     * 2400-byte secret key that {@link AbstractPrivateDecryptionKey.getRawPrivateKey} returns.
     * For the hybrid KEM schemes, the seed and the secret key are the same 32 bytes.
     *
     * @param {number} schemeId - The public-key encryption scheme identifier.
     * @param {Uint8Array} privateKeyOrSeed - The seed or the raw private key.
     * @return {Promise<AbstractPrivateDecryptionKey>} The private decryption key.
     */
    static async createPrivateDecryptionKey(schemeId: number, privateKeyOrSeed: Uint8Array): Promise<AbstractPrivateDecryptionKey> {
        if (schemeId === PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM) {
            if (privateKeyOrSeed?.length === MlKemPrivateDecryptionKey.SECRET_KEY_LENGTH) {
                return await MlKemPrivateDecryptionKey.fromSecretKey(privateKeyOrSeed);
            }
            return await MlKemPrivateDecryptionKey.genFromSeed(privateKeyOrSeed);
        }
        if (isHybridKemScheme(schemeId)) return await HybridKemPrivateDecryptionKey.genFromSeed(schemeId, privateKeyOrSeed);
        throw Error(`Not supported scheme ID: ${schemeId}`)
    }

    /**
     * Returns the length of the seed a private decryption key is derived from.
     *
     * @param {number} schemeId - The public-key encryption scheme identifier.
     * @return {number} The seed length, in bytes.
     */
    static getPkeSeedLength(schemeId: number): number {
        if (schemeId === PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM) return MlKemPrivateDecryptionKey.SEED_LENGTH;
        if (isHybridKemScheme(schemeId)) return getHybridKemScheme(schemeId).seedLength;
        throw Error(`Not supported scheme ID: ${schemeId}`)
    }

    /**
     * Creates a symmetric encryption key based on the provided encryption scheme ID and raw key data.
     *
     * @param {number} symmetricEncryptionSchemeId - The ID of the symmetric encryption scheme to use.
     * @param {Uint8Array<ArrayBufferLike>} rawKey - The raw key data used to create the symmetric encryption key.
     * @return {SymmetricEncryptionKey} The generated symmetric encryption key.
     */
    createSymmetricEncryptionKey(symmetricEncryptionSchemeId: number, rawKey: Uint8Array<ArrayBufferLike>): SymmetricEncryptionKey {
        return CryptoSchemeFactory.createSymmetricEncryptionKey(symmetricEncryptionSchemeId, rawKey);
    }

    static createSymmetricEncryptionKey(symmetricEncryptionSchemeId: number, rawKey: Uint8Array<ArrayBufferLike>): SymmetricEncryptionKey {
        switch (symmetricEncryptionSchemeId) {
            case SymmetricEncryptionSchemeId.AES_256_GCM:
                return AES256GCMSymmetricEncryptionKey.createFromBytes(rawKey);
            default:
                throw `Not supported encryption scheme ID: ${symmetricEncryptionSchemeId}`
        }
    }

    static createSymmetricEncryptionKeyScheme(symmetricEncryptionSchemeId: number): SymmetricEncryptionKeyScheme {
        switch (symmetricEncryptionSchemeId) {
            case SymmetricEncryptionSchemeId.AES_256_GCM: return new AES256GCMSymmetricEncryptionScheme();
            default: throw `Not supported encryption scheme ID: ${symmetricEncryptionSchemeId}`
        }
    }

    static createCryptographicHash(schemeId: CryptographicHashSchemeId): CryptographicHash {
        switch (schemeId) {
            case CryptographicHashSchemeId.SHA256: return new Sha256CryptographicHash();
            default: throw `Not supported hash scheme ID: ${schemeId}`
        }
    }


    static createDefaultCryptographicHash(): CryptographicHash {
        return new Sha256CryptographicHash()
    }

    static createDefaultPBKDF(): PasswordBasedKeyDerivationFunction {
        return new PBKDF2();
    }

    static createPBKDF(schemeId: PasswordBasedKeyDerivationFunctionSchemeId, argon2idParams?: Argon2idParams): PasswordBasedKeyDerivationFunction {
        switch (schemeId) {
            case PasswordBasedKeyDerivationFunctionSchemeId.PBKDF2: return new PBKDF2();
            case PasswordBasedKeyDerivationFunctionSchemeId.SCRYPT: return new Scrypt();
            case PasswordBasedKeyDerivationFunctionSchemeId.ARGON2ID: return new Argon2id(argon2idParams);
            default: throw new Error(`Not supported password-based KDF scheme ID: ${schemeId}`)
        }
    }

    static createDefaultKDF() {
        return new HKDF();
    }

    static createSignatureScheme(schemeId: SignatureSchemeId): SignatureScheme {
        switch (schemeId) {
            case SignatureSchemeId.SECP256K1: return new Secp256k1SignatureScheme();
            case SignatureSchemeId.ML_DSA_65: return new MLDSA65SignatureScheme();
            case SignatureSchemeId.ED25519: return new Ed25519SignatureScheme();
            default: throw new Error(`Not supported signature scheme ID: ${schemeId}`)
        }
    }
}