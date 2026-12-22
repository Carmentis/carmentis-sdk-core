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
import {gcm} from "@noble/ciphers/aes.js";
import {concatBytes} from "@noble/ciphers/utils.js";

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

    it('prepends a random nonce to the AES-256-GCM ciphertext (NIST test cases 13 and 14)', () => {
        const key = new Uint8Array(32);
        const id = ChannelEncryptionSchemeId.AES_256_GCM;
        const empty = encryptChannelData(id, key, undefined, new Uint8Array());
        const block = encryptChannelData(id, key, undefined, new Uint8Array(16));
        expect(empty).toHaveLength(12 + 16);
        expect(block).toHaveLength(12 + 16 + 16);
        // with the all-zero nonce of the NIST vectors, the output after the nonce matches the vectors
        expect(hex(gcm(key, empty.subarray(0, 12)).encrypt(new Uint8Array()))).toBe(hex(empty.subarray(12)));
        expect(hex(gcm(key, new Uint8Array(12)).encrypt(new Uint8Array()))).toBe('530f8afbc74536b9a963b4f1c4cb738b');
        expect(hex(gcm(key, new Uint8Array(12)).encrypt(new Uint8Array(16))))
            .toBe('cea7403d4d606b6e074ec5d3baf39d18' + 'd0d1c8a799996bf0265b98b5d48ab919');
        const forged = concatBytes(new Uint8Array(12), unhex('530f8afbc74536b9a963b4f1c4cb738b'));
        expect(decryptChannelData(id, key, undefined, forged)).toEqual(new Uint8Array());
        expect(hex(decryptChannelData(id, key, undefined, block))).toBe(hex(new Uint8Array(16)));
    });

    describe('AES-256-GCM (embedded nonce)', () => {
        const id = ChannelEncryptionSchemeId.AES_256_GCM;
        const key = crypto.getRandomValues(new Uint8Array(32));
        const plaintext = new TextEncoder().encode('channel data');

        it('draws a fresh nonce for each encryption', () => {
            const first = encryptChannelData(id, key, undefined, plaintext);
            const second = encryptChannelData(id, key, undefined, plaintext);
            expect(hex(first.subarray(0, 12))).not.toBe(hex(second.subarray(0, 12)));
            expect(hex(first)).not.toBe(hex(second));
            expect(decryptChannelData(id, key, undefined, first)).toEqual(plaintext);
            expect(decryptChannelData(id, key, undefined, second)).toEqual(plaintext);
        });

        it('rejects a tampered nonce with a DecryptionError', () => {
            const ciphertext = encryptChannelData(id, key, undefined, plaintext);
            ciphertext[0] ^= 1;
            expect(() => decryptChannelData(id, key, undefined, ciphertext)).toThrow(DecryptionError);
        });

        it('rejects a too short ciphertext with a DecryptionError', () => {
            expect(() => decryptChannelData(id, key, undefined, new Uint8Array(27))).toThrow(DecryptionError);
            expect(() => decryptChannelData(id, key, undefined, new Uint8Array())).toThrow(DecryptionError);
        });

        it('rejects an externally provided nonce', () => {
            expect(() => encryptChannelData(id, key, new Uint8Array(12), plaintext)).toThrow();
            const ciphertext = encryptChannelData(id, key, undefined, plaintext);
            expect(() => decryptChannelData(id, key, new Uint8Array(12), ciphertext)).toThrow();
        });
    });

    describe('AES-256-GCM-SIV (derived nonce)', () => {
        it('requires the nonce', () => {
            const id = ChannelEncryptionSchemeId.AES_256_GCM_SIV;
            expect(() => encryptChannelData(id, new Uint8Array(32), undefined, new Uint8Array())).toThrow();
        });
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
        const nonce = scheme.nonceSource === 'derived' ? crypto.getRandomValues(new Uint8Array(scheme.nonceLength)) : undefined;
        const plaintext = new TextEncoder().encode('channel data');

        it('round-trips', () => {
            const ciphertext = encryptChannelData(scheme.schemeId, key, nonce, plaintext);
            expect(decryptChannelData(scheme.schemeId, key, nonce, ciphertext)).toEqual(plaintext);
        });

        it('rejects a tampered ciphertext with a DecryptionError', () => {
            const ciphertext = encryptChannelData(scheme.schemeId, key, nonce, plaintext);
            ciphertext[ciphertext.length - scheme.tagLength - 1] ^= 1;
            expect(() => decryptChannelData(scheme.schemeId, key, nonce, ciphertext)).toThrow(DecryptionError);
        });

        it('rejects keys and nonces of the wrong length', () => {
            expect(() => encryptChannelData(scheme.schemeId, key.subarray(1), nonce, plaintext)).toThrow();
            if (nonce !== undefined) {
                expect(() => encryptChannelData(scheme.schemeId, key, nonce.subarray(1), plaintext)).toThrow();
            }
        });
    });
});
