/**
 * Identifiers of the derivations used to obtain the symmetric keys of an application ledger channel.
 *
 * Both identifiers are mandatory and stored on chain (as a `uint8`) in the channel creation
 * section, so existing values must never change; new derivations are appended.
 */

/**
 * Derivation of the channel key from the channel keys derivation seed of the channel creator.
 *
 * - `HKDF_SHA256_V1` (1): HKDF-SHA-256 over the creator seed, bound to the genesis seed and the channel id.
 */
export enum ChannelKeyDerivationId {
    HKDF_SHA256_V1 = 1,
}

/**
 * Derivation of the key and nonce encrypting a private channel data section, from the channel key.
 *
 * - `HKDF_SHA256_V1` (1): HKDF-SHA-256 over the channel key, bound to the usage (key or nonce),
 *   the channel encryption scheme, the microblock height, the channel id and the section index.
 *   The nonce is only derived for the encryption schemes whose nonce is not embedded in the ciphertext.
 */
export enum ChannelSectionKeyDerivationId {
    HKDF_SHA256_V1 = 1,
}

/** Channel key derivation used for the channels created by the SDK. */
export const DEFAULT_CHANNEL_KEY_DERIVATION_ID = ChannelKeyDerivationId.HKDF_SHA256_V1;

/** Section key derivation used for the channels created by the SDK. */
export const DEFAULT_CHANNEL_SECTION_KEY_DERIVATION_ID = ChannelSectionKeyDerivationId.HKDF_SHA256_V1;

/**
 * Returns true if the given identifier denotes a supported channel key derivation.
 */
export function isSupportedChannelKeyDerivationId(keyDerivationId: number): keyDerivationId is ChannelKeyDerivationId {
    return Object.values(ChannelKeyDerivationId).includes(keyDerivationId);
}

/**
 * Returns true if the given identifier denotes a supported channel section key derivation.
 */
export function isSupportedChannelSectionKeyDerivationId(keyDerivationId: number): keyDerivationId is ChannelSectionKeyDerivationId {
    return Object.values(ChannelSectionKeyDerivationId).includes(keyDerivationId);
}
