import { SDJwtVcInstance } from '@sd-jwt/sd-jwt-vc';
import { digest } from '@sd-jwt/crypto-browser';
import { decodeProtectedHeader } from "jose";
import { Base64 } from "../data/base64";
import { JwkPublicSignatureKey } from "../crypto/signature/jwk/JwkPublicSignatureKey";
import { JwkSignatureAlgorithmName, SignatureJwk } from "../crypto/signature/jwk/JwkSignatureAlgorithm";

export class SdJwt {
    private jwt: string;
    private claims: { [key: string]: string } = {};
    private claimsExtracted = false;

    constructor(jwt: string) {
        this.jwt = jwt;
    }

    private async extractClaims() {
        if (!this.claimsExtracted) {
            const sdJwt = new SDJwtVcInstance({
                hasher: digest,
            });
            this.claims = await sdJwt.getClaims(this.jwt) as { [key: string]: string };
            this.claimsExtracted = true;
        }
    }

    async getIssuer() {
        await this.extractClaims();
        return this.claims.iss;
    }

    async getDates() {
        await this.extractClaims();
        let issuedOn: Date | null = null;
        let validFrom: Date | null = null;
        let validUntil: Date | null = null;

        if (this.claims.iat !== undefined) {
            issuedOn = new Date(Number(this.claims.iat) * 1000);
        }
        if (this.claims.nbf !== undefined) {
            validFrom = new Date(Number(this.claims.nbf) * 1000);
        }
        if (this.claims.exp !== undefined) {
            validUntil = new Date(Number(this.claims.exp) * 1000);
        }
        return { issuedOn, validFrom, validUntil };
    }

    async decode() {
        const sdJwt = new SDJwtVcInstance({
            hasher: digest,
        });
        const claims = await sdJwt.getClaims(this.jwt) as { [key: string]: string };
        let issuer = "-";
        let issuedOn: Date | null = null;
        let validFrom: Date | null = null;
        let validUntil: Date | null = null;
        let issuerJwk = null;
        let valid = false;

        if (claims.iss !== undefined) {
            issuer = claims.iss;
            valid = await this.verify(issuer);
            issuerJwk = this.extractJwk(issuer);
        }
        if (claims.iat !== undefined) {
            issuedOn = new Date(Number(claims.iat) * 1000);
        }
        if (claims.nbf !== undefined) {
            validFrom = new Date(Number(claims.nbf) * 1000);
        }
        if (claims.exp !== undefined) {
            validUntil = new Date(Number(claims.exp) * 1000);
        }
        return {
            info: {
                issuedOn, validFrom, validUntil,
            },
            claims,
            issuerJwk,
            valid,
        };
    }

    extractJwk(issuer: string) {
        const parts = issuer.split(":");
        const issuerJwt = parts[2];
        if (issuerJwt === undefined) {
            throw new Error("Invalid DID format");
        }
        const jwk = JSON.parse(
            Base64.decodeString(issuerJwt, Base64.URL)
        );
        return jwk;
    }

    /**
     * Verifies the SD-JWT signature against the key embedded in the issuer's `did:jwk`.
     *
     * Any key supported by {@link JwkPublicSignatureKey} is accepted (EC, OKP, RSA, AKP).
     * The `alg` of the JWT header must match the algorithm of the issuer key, to prevent
     * algorithm confusion. Never throws: any failure, including an unsupported or
     * malformed key, makes the verification fail.
     */
    async verify(issuer: string): Promise<boolean> {
        try {
            const headerAlg = SdJwt.getHeaderAlgorithm(this.jwt);
            const jwk: SignatureJwk = { ...this.extractJwk(issuer) };
            // `alg` is optional in an RSA JWK, and RS256 is assumed when absent: take the one
            // of the JWT header instead, so that a PS* signature is checked with the right padding.
            if (jwk.kty === "RSA" && jwk.alg === undefined && headerAlg !== undefined) {
                jwk.alg = headerAlg;
            }
            const key = await JwkPublicSignatureKey.fromJwk(jwk);
            if (!SdJwt.isAlgorithmCompatible(headerAlg, key.getAlgorithm())) {
                console.error(`verification failed: JWT 'alg' ${headerAlg} does not match the issuer key (${key.getAlgorithm()})`);
                return false;
            }

            const verifySignature = async (data: string, signature: string) => key.verify(
                new TextEncoder().encode(data),
                Base64.decodeBinary(signature, Base64.URL),
            );
            const sdjwtVerifier = new SDJwtVcInstance({
                hasher: digest,
                statusListFetcher: async (uri: string) => {
                    const response = await fetch(uri);
                    if (!response.ok) {
                        throw new Error(`Failed to fetch statusList (${response.status}) from ${uri}`);
                    }
                    return response.text();
                },
                statusVerifier: verifySignature,
                verifier: verifySignature,
            });
            const result = await sdjwtVerifier.safeVerify(this.jwt);
            return result.success;
        }
        catch (error) {
            console.error("verification failed", error);
            return false;
        }
    }

    /**
     * Returns the `alg` of the protected header of the issuer-signed JWT, i.e. the part of
     * the SD-JWT before the first `~`.
     */
    private static getHeaderAlgorithm(sdJwt: string): string | undefined {
        const issuerJwt = sdJwt.split("~")[0];
        return decodeProtectedHeader(issuerJwt).alg;
    }

    /**
     * Tells whether the `alg` of a JWT header designates the algorithm of the key. A
     * missing header `alg` is rejected. `EdDSA` (RFC 8037) is accepted for both Edwards
     * curves, along with the fully-specified `Ed25519` and `Ed448` (RFC 9864).
     */
    private static isAlgorithmCompatible(headerAlg: string | undefined, keyAlg: JwkSignatureAlgorithmName): boolean {
        if (headerAlg === undefined) return false;
        if (headerAlg === keyAlg) return true;
        return headerAlg === "EdDSA" && (keyAlg === "Ed25519" || keyAlg === "Ed448");
    }

    static timestampToDate(ts: number) {
        return new Date(ts * 1000).toISOString().slice(0, -5);
    }
}
