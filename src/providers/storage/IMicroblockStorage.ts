/**
 * The namespaces used by the provider to organise cached data.
 *
 * Each kind is an independent key/value space: an IndexedDB implementation can map a kind to an
 * object store, a SQL implementation to a table (or to a `kind` column).
 */
export type MicroblockStorageKind =
    | 'microblockHeader'
    | 'microblockBody'
    | 'microblockVbInfo'
    | 'microblockByHeight'
    | 'vbState'
    | 'accountByPublicKeyHash';

/**
 * Minimal binary key/value storage used by the provider as a local cache.
 *
 * Implementations only deal with raw bytes: encoding, decoding and logging are handled by
 * {@link StorageBackedInternalProvider}. This makes it simple to plug any backend (IndexedDB in a
 * browser, a database on a Node server, ...).
 *
 * Keys and values are opaque. Implementations must return `null` on a miss and may overwrite on `set`.
 */
export interface IMicroblockStorage {
    get(kind: MicroblockStorageKind, key: Uint8Array): Promise<Uint8Array | null>;
    set(kind: MicroblockStorageKind, key: Uint8Array, value: Uint8Array): Promise<void>;

    /** Removes all stored data. Optional. */
    clear?(): Promise<void>;
}
