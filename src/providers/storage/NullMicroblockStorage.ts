import {IMicroblockStorage, MicroblockStorageKind} from "./IMicroblockStorage";

/**
 * Storage that stores nothing, forcing every lookup to hit the network (debugging purposes).
 */
export class NullMicroblockStorage implements IMicroblockStorage {
    async get(kind: MicroblockStorageKind, key: Uint8Array): Promise<Uint8Array | null> {
        return null;
    }

    async set(kind: MicroblockStorageKind, key: Uint8Array, value: Uint8Array): Promise<void> {
    }

    async clear(): Promise<void> {
    }
}
