import {AbstractPrivateDecryptionKey} from "./PublicKeyEncryptionSchemeInterface";
import {ml_kem768} from "@noble/post-quantum/ml-kem.js";
import {randomBytes} from "@noble/post-quantum/utils.js";
import {AES256GCMSymmetricEncryptionKey} from "../symmetric-encryption/encryption-interface";
import {MlKemPublicEncryptionKey} from "./MlKemPublicEncryptionKey";
import {MlKemPublicKeyEncryptionScheme} from "./MlKemPublicKeyEncryptionScheme";
import {MlKemCiphertextEncoder} from "./MlKemCiphertextEncoder";
import {CarmentisError, DecryptionError} from "../../../errors/carmentis-error";

export class MlKemPrivateDecryptionKey extends AbstractPrivateDecryptionKey {
    /**
     * Generates a private decryption key from a seed.
     * @param seed
     */
    static async genFromSeed(seed: Uint8Array) {
        if (seed.length !== MlKemPrivateDecryptionKey.SEED_LENGTH) {
            throw new Error(`Seed must be 64 bytes long: got length: ${seed?.length} bytes`);
        }
        const {secretKey, publicKey} = ml_kem768.keygen(seed);
        return new MlKemPrivateDecryptionKey(secretKey, publicKey);
    }

    /**
     * Rebuilds a private decryption key from its expanded ML-KEM-768 secret key, as
     * returned by {@link getRawPrivateKey}.
     *
     * @param {Uint8Array} secretKey - The 2400-byte ML-KEM-768 secret key.
     * @return {Promise<MlKemPrivateDecryptionKey>} The private decryption key.
     * @throws {Error} If the secret key has the wrong size.
     */
    static async fromSecretKey(secretKey: Uint8Array): Promise<MlKemPrivateDecryptionKey> {
        if (secretKey?.length !== MlKemPrivateDecryptionKey.SECRET_KEY_LENGTH) {
            throw new Error(
                `ML-KEM-768 secret key must be ${MlKemPrivateDecryptionKey.SECRET_KEY_LENGTH} bytes long: ` +
                `got length: ${secretKey?.length} bytes`,
            );
        }
        // The FIPS 203 decapsulation key embeds the encapsulation (public) key.
        return new MlKemPrivateDecryptionKey(Uint8Array.from(secretKey), ml_kem768.getPublicKey(secretKey));
    }

    /**
     * Generates a random private decryption key.
     */
    static async gen() {
        return MlKemPrivateDecryptionKey.genFromSeed(randomBytes(MlKemPrivateDecryptionKey.SEED_LENGTH));
    }

    /** Length of the key generation seed, in bytes. */
    static readonly SEED_LENGTH = 64;
    /** Length of the expanded ML-KEM-768 secret key, in bytes. */
    static readonly SECRET_KEY_LENGTH = ml_kem768.lengths.secretKey ?? 2400;

    private constructor(
        private readonly privateKey: Uint8Array,
        private readonly publicKey: Uint8Array,
    ) {
        super()
    }

    getSupportedSeedLength(): number[] {
        return [64]
    }

    getScheme(): MlKemPublicKeyEncryptionScheme {
        return new MlKemPublicKeyEncryptionScheme();
    }

    async getPublicKey(): Promise<MlKemPublicEncryptionKey> {
        return new MlKemPublicEncryptionKey(this.publicKey);
    }

    getRawPrivateKey(): Uint8Array {
        return this.privateKey;
    }

    async decrypt(ciphertext: Uint8Array): Promise<Uint8Array> {
        try {
            const encoder = new MlKemCiphertextEncoder();
            const {
                encryptedMessage,
                encryptedSharedSecret
            } = encoder.decode(ciphertext);
            const sharedSecret = ml_kem768.decapsulate(encryptedSharedSecret, this.privateKey);
            const cipher = AES256GCMSymmetricEncryptionKey.createFromBytes(sharedSecret);
            return cipher.decrypt(encryptedMessage);
        } catch (e) {
            if (CarmentisError.isCarmentisError(e)) {
                throw new DecryptionError();
            } else {
                throw e;
            }
        }
    }
}
