import {AbstractPublicKeyEncryptionScheme} from "./PublicKeyEncryptionSchemeInterface";
import {PublicKeyEncryptionSchemeId} from "./PublicKeyEncryptionSchemeId";
import {getHybridKemScheme, HybridKemSchemeId} from "./HybridKemSchemes";

/**
 * Public-key encryption scheme backed by a hybrid KEM (see {@link HYBRID_KEM_SCHEMES})
 * and AES-256-GCM.
 */
export class HybridKemPublicKeyEncryptionScheme extends AbstractPublicKeyEncryptionScheme {
    constructor(private readonly schemeId: HybridKemSchemeId) {
        super();
        // Fails early on an identifier that is not a hybrid KEM scheme.
        getHybridKemScheme(schemeId);
    }

    getSchemeId(): PublicKeyEncryptionSchemeId {
        return this.schemeId;
    }
}
