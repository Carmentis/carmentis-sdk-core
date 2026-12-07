import {randomBytes} from "@noble/post-quantum/utils.js";
import {AbstractPrivateDecryptionKey} from "./PublicKeyEncryptionSchemeInterface";
import {AES256GCMSymmetricEncryptionKey} from "../symmetric-encryption/encryption-interface";
import {MlKemCiphertextEncoder} from "./MlKemCiphertextEncoder";
import {getHybridKemScheme, HybridKemDescriptor, HybridKemSchemeId} from "./HybridKemSchemes";
import {HybridKemPublicKeyEncryptionScheme} from "./HybridKemPublicKeyEncryptionScheme";
import {HybridKemPublicEncryptionKey} from "./HybridKemPublicEncryptionKey";
import {DecryptionError} from "../../../errors/carmentis-error";

/**
 * Private decryption key of a hybrid KEM scheme (ML-KEM combined with X25519, P-256 or P-384).
 *
 * Decryption decapsulates the AES-256-GCM key, output of the scheme's combiner — X-Wing,
 * or the ETSI CatKDF over HKDF-SHA-384 (see {@link HYBRID_KEM_SCHEMES}).
 *
 * The secret key of a hybrid KEM is its key generation seed, from which the component
 * keys are expanded; {@link getRawPrivateKey} therefore returns that seed, and the key can
 * be rebuilt from it with {@link genFromSeed}.
 */
export class HybridKemPrivateDecryptionKey extends AbstractPrivateDecryptionKey {
    /**
     * Builds the private key of a hybrid KEM scheme from its seed.
     *
     * @param {HybridKemSchemeId} schemeId - The hybrid KEM scheme.
     * @param {Uint8Array} seed - The key generation seed, which is also the secret key.
     * @return {Promise<HybridKemPrivateDecryptionKey>} The private key.
     * @throws {Error} If the scheme is not a hybrid KEM scheme or the seed has the wrong size.
     */
    static async genFromSeed(schemeId: HybridKemSchemeId, seed: Uint8Array): Promise<HybridKemPrivateDecryptionKey> {
        const descriptor = getHybridKemScheme(schemeId);
        if (!(seed instanceof Uint8Array) || seed.length !== descriptor.seedLength) {
            throw new Error(
                `Seed must be ${descriptor.seedLength} bytes long for ${descriptor.hcvLabel}: ` +
                `got length: ${seed?.length} bytes`,
            );
        }
        return new HybridKemPrivateDecryptionKey(descriptor, seed);
    }

    /**
     * Generates a random private key for a hybrid KEM scheme.
     *
     * @param {HybridKemSchemeId} schemeId - The hybrid KEM scheme.
     * @return {Promise<HybridKemPrivateDecryptionKey>} The private key.
     */
    static async gen(schemeId: HybridKemSchemeId): Promise<HybridKemPrivateDecryptionKey> {
        const descriptor = getHybridKemScheme(schemeId);
        return new HybridKemPrivateDecryptionKey(descriptor, randomBytes(descriptor.seedLength));
    }

    private readonly secretKey: Uint8Array;
    private readonly publicKey: Uint8Array;

    private constructor(private readonly descriptor: HybridKemDescriptor, seed: Uint8Array) {
        super();
        // keygen may wipe its input; keep our own copy of the seed.
        const {secretKey, publicKey} = descriptor.kem.keygen(Uint8Array.from(seed));
        this.secretKey = secretKey;
        this.publicKey = publicKey;
    }

    getSupportedSeedLength(): number[] {
        return [this.descriptor.seedLength];
    }

    getScheme(): HybridKemPublicKeyEncryptionScheme {
        return new HybridKemPublicKeyEncryptionScheme(this.descriptor.schemeId);
    }

    async getPublicKey(): Promise<HybridKemPublicEncryptionKey> {
        return new HybridKemPublicEncryptionKey(this.descriptor.schemeId, this.publicKey);
    }

    getRawPrivateKey(): Uint8Array {
        return this.secretKey;
    }

    async decrypt(ciphertext: Uint8Array): Promise<Uint8Array> {
        try {
            const {encryptedMessage, encryptedSharedSecret} = new MlKemCiphertextEncoder().decode(ciphertext);
            const sharedSecret = this.descriptor.kem.decapsulate(encryptedSharedSecret, this.secretKey);
            const cipher = AES256GCMSymmetricEncryptionKey.createFromBytes(sharedSecret);
            return await cipher.decrypt(encryptedMessage);
        } catch {
            // A malformed envelope, a rejected KEM ciphertext and a failed GCM tag check all
            // mean the same thing to the caller: this key cannot decrypt the ciphertext.
            throw new DecryptionError();
        }
    }
}
