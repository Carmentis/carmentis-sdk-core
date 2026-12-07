import {AbstractPublicEncryptionKey} from "./PublicKeyEncryptionSchemeInterface";
import {AES256GCMSymmetricEncryptionKey} from "../symmetric-encryption/encryption-interface";
import {MlKemCiphertextEncoder} from "./MlKemCiphertextEncoder";
import {getHybridKemScheme, HybridKemDescriptor, HybridKemSchemeId} from "./HybridKemSchemes";
import {HybridKemPublicKeyEncryptionScheme} from "./HybridKemPublicKeyEncryptionScheme";

/**
 * Public encryption key of a hybrid KEM scheme (ML-KEM combined with X25519, P-256 or P-384).
 *
 * Encryption encapsulates a 32-byte key with the hybrid KEM and uses it as an AES-256-GCM
 * key. That key is the output of the scheme's combiner — X-Wing, or the ETSI CatKDF over
 * HKDF-SHA-384 (see {@link HYBRID_KEM_SCHEMES}). The ciphertext has the same layout as the
 * ML-KEM-768 scheme: the KEM ciphertext followed by the AES-GCM ciphertext, encoded by
 * {@link MlKemCiphertextEncoder}.
 */
export class HybridKemPublicEncryptionKey extends AbstractPublicEncryptionKey {
    private readonly descriptor: HybridKemDescriptor;

    /**
     * @param {HybridKemSchemeId} schemeId - The hybrid KEM scheme of the key.
     * @param {Uint8Array} publicKey - The raw public key of that scheme.
     * @throws {Error} If the scheme is not a hybrid KEM scheme or the key has the wrong size.
     */
    constructor(schemeId: HybridKemSchemeId, private readonly publicKey: Uint8Array) {
        super();
        this.descriptor = getHybridKemScheme(schemeId);
        const expected = this.descriptor.kem.lengths.publicKey;
        if (publicKey.length !== expected) {
            throw new Error(
                `Invalid ${this.descriptor.hcvLabel} public key: got ${publicKey.length} bytes, expected ${expected}`,
            );
        }
    }

    async encrypt(message: Uint8Array): Promise<Uint8Array> {
        const {cipherText: encryptedSharedSecret, sharedSecret} = this.descriptor.kem.encapsulate(this.publicKey);
        const cipher = AES256GCMSymmetricEncryptionKey.createFromBytes(sharedSecret);
        const encryptedMessage = await cipher.encrypt(message);
        return new MlKemCiphertextEncoder().encode(encryptedSharedSecret, encryptedMessage);
    }

    async getRawPublicKey(): Promise<Uint8Array> {
        return this.publicKey;
    }

    getScheme(): HybridKemPublicKeyEncryptionScheme {
        return new HybridKemPublicKeyEncryptionScheme(this.descriptor.schemeId);
    }
}
