/**
 * Authenticated encryption schemes of the application ledger channel data.
 *
 * The scheme of a channel is chosen at its creation and stored on chain (as a `uint8`) in the
 * channel creation section, so existing values must never change; new schemes are appended.
 *
 * Every scheme takes a 32-byte key, derived from the channel key for each (height, channel, section)
 * triple, and a 12-byte nonce, obtained in one of two ways (see {@link ChannelEncryptionNonceSource}):
 *
 * - `embedded`: the nonce is drawn at random at encryption time and prepended to the ciphertext
 *   (`nonce ‖ ciphertext ‖ tag`). Used by AES-256-GCM, which is not nonce-misuse resistant: a random
 *   nonce prevents any (key, nonce) reuse, even when a microblock is built twice at the same height
 *   with different data.
 * - `derived`: the nonce is derived from the channel key along with the key, and is not stored.
 *   Used by AES-256-GCM-SIV (RFC 8452), which is nonce-misuse resistant: rebuilding a microblock at
 *   the same height only reveals whether the two plaintexts are equal.
 *
 * The scheme label is part of the section key derivation, so that each scheme gets its own key.
 */
import {gcm, gcmsiv} from "@noble/ciphers/aes.js";
import {concatBytes, randomBytes} from "@noble/ciphers/utils.js";
import type {Cipher} from "@noble/ciphers/utils.js";
import {DecryptionError} from "../../../errors/carmentis-error";

/** Identifiers of the channel data encryption schemes. */
export enum ChannelEncryptionSchemeId {
    AES_256_GCM = 1,
    AES_256_GCM_SIV = 2,
}

/** Scheme used for the channels created by the SDK. */
export const DEFAULT_CHANNEL_ENCRYPTION_SCHEME_ID = ChannelEncryptionSchemeId.AES_256_GCM_SIV;

/**
 * Origin of the nonce of a channel data encryption scheme:
 * - `embedded`: random, generated at encryption time and prepended to the ciphertext;
 * - `derived`: derived from the channel key, not stored.
 */
export type ChannelEncryptionNonceSource = "embedded" | "derived";

/** Everything needed to run a channel data encryption scheme. */
export interface ChannelEncryptionSchemeDescriptor {
    readonly schemeId: ChannelEncryptionSchemeId;
    /** Name of the scheme, used for domain separation in the section key derivation. */
    readonly label: string;
    /** Length of the key, in bytes. */
    readonly keyLength: number;
    /** Length of the nonce, in bytes. */
    readonly nonceLength: number;
    /** Length of the authentication tag, in bytes. */
    readonly tagLength: number;
    /** Origin of the nonce. */
    readonly nonceSource: ChannelEncryptionNonceSource;
    /** The AEAD construction. */
    readonly cipher: (key: Uint8Array, nonce: Uint8Array) => Cipher;
}

/** The channel data encryption schemes, keyed by identifier. */
export const CHANNEL_ENCRYPTION_SCHEMES: Readonly<Record<ChannelEncryptionSchemeId, ChannelEncryptionSchemeDescriptor>> = {
    [ChannelEncryptionSchemeId.AES_256_GCM]: {
        schemeId: ChannelEncryptionSchemeId.AES_256_GCM,
        label: "AES-256-GCM",
        keyLength: 32,
        nonceLength: 12,
        tagLength: 16,
        nonceSource: "embedded",
        cipher: gcm,
    },
    [ChannelEncryptionSchemeId.AES_256_GCM_SIV]: {
        schemeId: ChannelEncryptionSchemeId.AES_256_GCM_SIV,
        label: "AES-256-GCM-SIV",
        keyLength: 32,
        nonceLength: 12,
        tagLength: 16,
        nonceSource: "derived",
        cipher: gcmsiv,
    },
};

/**
 * Tells whether an identifier denotes a supported channel data encryption scheme.
 */
export function isChannelEncryptionScheme(schemeId: number): schemeId is ChannelEncryptionSchemeId {
    return Object.hasOwn(CHANNEL_ENCRYPTION_SCHEMES, schemeId);
}

/**
 * Returns the descriptor of a channel data encryption scheme.
 *
 * @throws {Error} If the identifier does not denote a supported scheme.
 */
export function getChannelEncryptionScheme(schemeId: number): ChannelEncryptionSchemeDescriptor {
    if (!isChannelEncryptionScheme(schemeId)) throw new Error(`Not a channel encryption scheme ID: ${schemeId}`);
    return CHANNEL_ENCRYPTION_SCHEMES[schemeId];
}

/**
 * Checks the key and the externally provided nonce: required for a `derived` nonce, forbidden for
 * an `embedded` one.
 */
function checkKeyAndNonce(
    scheme: ChannelEncryptionSchemeDescriptor,
    key: Uint8Array,
    nonce: Uint8Array | undefined,
): void {
    if (key.length !== scheme.keyLength) {
        throw new Error(`${scheme.label}: expected a ${scheme.keyLength}-byte key, got ${key.length} bytes`);
    }
    if (scheme.nonceSource === "embedded") {
        if (nonce !== undefined) {
            throw new Error(`${scheme.label}: the nonce is generated at encryption time and must not be provided`);
        }
        return;
    }
    if (nonce === undefined) {
        throw new Error(`${scheme.label}: a ${scheme.nonceLength}-byte nonce is required`);
    }
    if (nonce.length !== scheme.nonceLength) {
        throw new Error(`${scheme.label}: expected a ${scheme.nonceLength}-byte nonce, got ${nonce.length} bytes`);
    }
}

/**
 * Encrypts channel data.
 *
 * @param nonce The derived nonce for a `derived` scheme; must be undefined for an `embedded` one.
 * @return For an `embedded` scheme, the random nonce followed by the ciphertext and the
 * authentication tag; for a `derived` scheme, the ciphertext and the authentication tag only.
 */
export function encryptChannelData(
    schemeId: number,
    key: Uint8Array,
    nonce: Uint8Array | undefined,
    plaintext: Uint8Array,
): Uint8Array {
    const scheme = getChannelEncryptionScheme(schemeId);
    checkKeyAndNonce(scheme, key, nonce);
    if (scheme.nonceSource === "embedded") {
        const randomNonce = randomBytes(scheme.nonceLength);
        return concatBytes(randomNonce, scheme.cipher(key, randomNonce).encrypt(plaintext));
    }
    return scheme.cipher(key, nonce!).encrypt(plaintext);
}

/**
 * Decrypts channel data.
 *
 * @param nonce The derived nonce for a `derived` scheme; must be undefined for an `embedded` one.
 * @throws {DecryptionError} If the ciphertext is malformed or does not authenticate.
 */
export function decryptChannelData(
    schemeId: number,
    key: Uint8Array,
    nonce: Uint8Array | undefined,
    ciphertext: Uint8Array,
): Uint8Array {
    const scheme = getChannelEncryptionScheme(schemeId);
    checkKeyAndNonce(scheme, key, nonce);
    let effectiveNonce: Uint8Array;
    let sealed: Uint8Array;
    if (scheme.nonceSource === "embedded") {
        if (ciphertext.length < scheme.nonceLength + scheme.tagLength) throw new DecryptionError();
        effectiveNonce = ciphertext.subarray(0, scheme.nonceLength);
        sealed = ciphertext.subarray(scheme.nonceLength);
    } else {
        effectiveNonce = nonce!;
        sealed = ciphertext;
    }
    try {
        return scheme.cipher(key, effectiveNonce).decrypt(sealed);
    } catch {
        throw new DecryptionError();
    }
}
