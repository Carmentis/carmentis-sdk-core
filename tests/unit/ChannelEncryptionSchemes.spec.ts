import {describe, it, expect} from 'vitest'
import {
    CHANNEL_ENCRYPTION_SCHEMES,
    ChannelEncryptionSchemeId,
    DEFAULT_CHANNEL_ENCRYPTION_SCHEME_ID,
    decryptChannelData,
    encryptChannelData,
    getChannelEncryptionScheme,
    isChannelEncryptionScheme,
} from "../../src/crypto/encryption/symmetric-encryption/ChannelEncryptionSchemes";
import {DecryptionError} from "../../src/errors/carmentis-error";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const unhex = (value: string) => new Uint8Array(Buffer.from(value, 'hex'));

describe('Channel encryption schemes', () => {
    it('uses AES-256-GCM-SIV by default', () => {
        expect(DEFAULT_CHANNEL_ENCRYPTION_SCHEME_ID).toBe(ChannelEncryptionSchemeId.AES_256_GCM_SIV);
    });

    it('pins the on-chain identifiers', () => {
        expect(ChannelEncryptionSchemeId.AES_256_GCM).toBe(1);
        expect(ChannelEncryptionSchemeId.AES_256_GCM_SIV).toBe(2);
        expect(isChannelEncryptionScheme(0)).toBe(false);
        expect(isChannelEncryptionScheme(3)).toBe(false);
        expect(() => getChannelEncryptionScheme(3)).toThrow();
    });

    it('matches the NIST AES-256-GCM test vectors (test cases 13 and 14)', () => {
        const key = new Uint8Array(32);
        const nonce = new Uint8Array(12);
        const id = ChannelEncryptionSchemeId.AES_256_GCM;
        expect(hex(encryptChannelData(id, key, nonce, new Uint8Array()))).toBe('530f8afbc74536b9a963b4f1c4cb738b');
        expect(hex(encryptChannelData(id, key, nonce, new Uint8Array(16))))
            .toBe('cea7403d4d606b6e074ec5d3baf39d18' + 'd0d1c8a799996bf0265b98b5d48ab919');
    });

    it('matches the RFC 8452 AES-256-GCM-SIV test vectors (appendix C.2)', () => {
        const key = unhex('0100000000000000000000000000000000000000000000000000000000000000');
        const nonce = unhex('030000000000000000000000');
        const id = ChannelEncryptionSchemeId.AES_256_GCM_SIV;
        expect(hex(encryptChannelData(id, key, nonce, new Uint8Array()))).toBe('07f5f4169bbf55a8400cd47ea6fd400f');
        expect(hex(encryptChannelData(id, key, nonce, unhex('0100000000000000'))))
            .toBe('c2ef328e5c71c83b843122130f7364b761e0b97427e3df28');
    });

    describe.each(Object.values(CHANNEL_ENCRYPTION_SCHEMES))('$label', (scheme) => {
        const key = crypto.getRandomValues(new Uint8Array(scheme.keyLength));
        const nonce = crypto.getRandomValues(new Uint8Array(scheme.nonceLength));
        const plaintext = new TextEncoder().encode('channel data');

        it('round-trips', () => {
            const ciphertext = encryptChannelData(scheme.schemeId, key, nonce, plaintext);
            expect(decryptChannelData(scheme.schemeId, key, nonce, ciphertext)).toEqual(plaintext);
        });

        it('rejects a tampered ciphertext with a DecryptionError', () => {
            const ciphertext = encryptChannelData(scheme.schemeId, key, nonce, plaintext);
            ciphertext[0] ^= 1;
            expect(() => decryptChannelData(scheme.schemeId, key, nonce, ciphertext)).toThrow(DecryptionError);
        });

        it('rejects keys and nonces of the wrong length', () => {
            expect(() => encryptChannelData(scheme.schemeId, key.subarray(1), nonce, plaintext)).toThrow();
            expect(() => encryptChannelData(scheme.schemeId, key, nonce.subarray(1), plaintext)).toThrow();
        });
    });
});
