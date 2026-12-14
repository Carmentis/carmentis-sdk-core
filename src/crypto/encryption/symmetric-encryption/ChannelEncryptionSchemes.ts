/**
 * Authenticated encryption schemes of the application ledger channel data.
 *
 * The scheme of a channel is chosen at its creation and stored on chain (as a `uint8`) in the
 * channel creation section, so existing values must never change; new schemes are appended.
 *
 * Every scheme takes a 32-byte key and a 12-byte nonce, both derived from the channel key for
 * each (height, channel) pair. Since the nonce is deterministic, a microblock built twice at the
 * same height with different data reuses the (key, nonce) pair: AES-256-GCM-SIV (RFC 8452), which
 * is nonce-misuse resistant, is therefore the default scheme.
 *
 * The scheme label is part of the section key derivation, so that each scheme gets its own key.
 */
import {gcm, gcmsiv} from "@noble/ciphers/aes.js";
import type {Cipher} from "@noble/ciphers/utils.js";
import {DecryptionError} from "../../../errors/carmentis-error";

/** Identifiers of the channel data encryption schemes. */
export enum ChannelEncryptionSchemeId {
    AES_256_GCM = 1,
    AES_256_GCM_SIV = 2,
}

/** Scheme used for the channels created by the SDK. */
export const DEFAULT_CHANNEL_ENCRYPTION_SCHEME_ID = ChannelEncryptionSchemeId.AES_256_GCM_SIV;

/** Everything needed to run a channel data encryption scheme. */
export interface ChannelEncryptionSchemeDescriptor {
    readonly schemeId: ChannelEncryptionSchemeId;
    /** Name of the scheme, used for domain separation in the section key derivation. */
    readonly label: string;
    /** Length of the key, in bytes. */
    readonly keyLength: number;
    /** Length of the nonce, in bytes. */
    readonly nonceLength: number;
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
        cipher: gcm,
    },
    [ChannelEncryptionSchemeId.AES_256_GCM_SIV]: {
        schemeId: ChannelEncryptionSchemeId.AES_256_GCM_SIV,
        label: "AES-256-GCM-SIV",
        keyLength: 32,
        nonceLength: 12,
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

function checkLengths(scheme: ChannelEncryptionSchemeDescriptor, key: Uint8Array, nonce: Uint8Array): void {
    if (key.length !== scheme.keyLength) {
        throw new Error(`${scheme.label}: expected a ${scheme.keyLength}-byte key, got ${key.length} bytes`);
    }
    if (nonce.length !== scheme.nonceLength) {
        throw new Error(`${scheme.label}: expected a ${scheme.nonceLength}-byte nonce, got ${nonce.length} bytes`);
    }
}

/**
 * Encrypts channel data.
 *
 * @return The ciphertext followed by the authentication tag (the nonce is not included).
 */
export function encryptChannelData(
    schemeId: number,
    key: Uint8Array,
    nonce: Uint8Array,
    plaintext: Uint8Array,
): Uint8Array {
    const scheme = getChannelEncryptionScheme(schemeId);
    checkLengths(scheme, key, nonce);
    return scheme.cipher(key, nonce).encrypt(plaintext);
}

/**
 * Decrypts channel data.
 *
 * @throws {DecryptionError} If the ciphertext does not authenticate.
 */
export function decryptChannelData(
    schemeId: number,
    key: Uint8Array,
    nonce: Uint8Array,
    ciphertext: Uint8Array,
): Uint8Array {
    const scheme = getChannelEncryptionScheme(schemeId);
    checkLengths(scheme, key, nonce);
    try {
        return scheme.cipher(key, nonce).decrypt(ciphertext);
    } catch {
        throw new DecryptionError();
    }
}
