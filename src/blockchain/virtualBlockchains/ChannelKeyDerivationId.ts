/**
 * Identifiers of the derivations used to obtain the symmetric keys of an application ledger channel
 * (channel key and channel section key/IV).
 *
 * The identifiers are stored on chain (as a `uint8`) in the channel creation section, so existing
 * values must never change; new derivations are appended.
 *
 * - `HKDF_SHA256_V1` (1): HKDF-SHA-256 based derivation, used by every channel created so far.
 */
export enum ChannelKeyDerivationId {
    HKDF_SHA256_V1 = 1,
}

/**
 * Derivation applied when the channel creation section does not specify one.
 */
export const DEFAULT_CHANNEL_KEY_DERIVATION_ID = ChannelKeyDerivationId.HKDF_SHA256_V1;

/**
 * Returns true if the given identifier denotes a supported channel key derivation.
 */
export function isSupportedChannelKeyDerivationId(keyDerivationId: number): keyDerivationId is ChannelKeyDerivationId {
    return Object.values(ChannelKeyDerivationId).includes(keyDerivationId);
}
