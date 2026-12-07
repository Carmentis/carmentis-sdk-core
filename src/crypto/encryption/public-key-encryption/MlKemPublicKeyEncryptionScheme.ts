import {AbstractPublicKeyEncryptionScheme} from "./PublicKeyEncryptionSchemeInterface";
import {PublicKeyEncryptionSchemeId} from "./PublicKeyEncryptionSchemeId";

/**
 * Public-key encryption with ML-KEM-768 alone and AES-256-GCM.
 *
 * Not aligned with ANSSI's recommendations: the scheme is not hybrid and uses the KEM
 * shared secret directly as the AES key. It is kept for compatibility with existing keys
 * and data; see {@link PublicKeyEncryptionSchemeId} for the hybrid alternatives, and prefer
 * {@link PublicKeyEncryptionSchemeId.ML_KEM_1024_P384_AES_256_GCM} where ANSSI applies.
 */
export class MlKemPublicKeyEncryptionScheme extends AbstractPublicKeyEncryptionScheme {
    getSchemeId(): PublicKeyEncryptionSchemeId {
        return PublicKeyEncryptionSchemeId.ML_KEM_768_AES_256_GCM;
    }

    /**
     * @deprecated Do not use this method. Not relevant.
     */
    getSupportedSeedLength(): number[] {
        return [32];
    }
}