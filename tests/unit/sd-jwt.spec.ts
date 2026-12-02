import { describe, it, expect } from 'vitest';
import { SDJwtVcInstance } from '@sd-jwt/sd-jwt-vc';
import { digest, generateSalt } from '@sd-jwt/crypto-browser';
import { SdJwt } from '../../src/credentials/SdJwt';
import { JwkPrivateSignatureKey } from '../../src/crypto/signature/jwk/JwkPrivateSignatureKey';
import { JwkSignatureAlgorithmName } from '../../src/crypto/signature/jwk/JwkSignatureAlgorithm';
import { Base64 } from '../../src/data/base64';

async function issueSdJwt(
    alg: JwkSignatureAlgorithmName,
    headerAlg: string = alg,
    signingKey?: JwkPrivateSignatureKey,
) {
    const issuerKey = await JwkPrivateSignatureKey.gen(alg);
    const publicJwk = (await issuerKey.getPublicKey()).getPublicJwk();
    const did = `did:jwk:${Base64.encodeString(JSON.stringify(publicJwk), Base64.URL)}`;
    const signer = signingKey ?? issuerKey;

    const issuer = new SDJwtVcInstance({
        hasher: digest,
        saltGenerator: generateSalt,
        signAlg: headerAlg,
        signer: async (data: string) => Base64.encodeBinary(
            await signer.sign(new TextEncoder().encode(data)),
            Base64.URL,
        ),
    });
    return issuer.issue(
        { iss: did, iat: Math.floor(Date.now() / 1000), vct: 'urn:test', name: 'Alice' },
        { _sd: ['name'] },
    );
}

describe('SdJwt', () => {
    it.each(['ES256', 'ES384', 'ES256K', 'Ed25519', 'RS256', 'PS256'] as JwkSignatureAlgorithmName[])(
        'verifies an SD-JWT issued with a %s did:jwk',
        async (alg) => {
            const decoded = await new SdJwt(await issueSdJwt(alg)).decode();
            expect(decoded.valid).toBe(true);
            expect(decoded.claims.name).toBe('Alice');
        },
    );

    it('accepts the EdDSA header alg for an Ed25519 key', async () => {
        const decoded = await new SdJwt(await issueSdJwt('Ed25519', 'EdDSA')).decode();
        expect(decoded.valid).toBe(true);
    });

    it('rejects a header alg that does not match the issuer key', async () => {
        const decoded = await new SdJwt(await issueSdJwt('ES256', 'ES384')).decode();
        expect(decoded.valid).toBe(false);
    });

    it('rejects a signature produced by another key', async () => {
        const otherKey = await JwkPrivateSignatureKey.gen('ES256');
        const decoded = await new SdJwt(await issueSdJwt('ES256', 'ES256', otherKey)).decode();
        expect(decoded.valid).toBe(false);
    });
});
