import {IMicroblockStorage, MicroblockStorageKind} from "./IMicroblockStorage";
import {Utils} from "../../utils/utils";

/**
 * Default storage: keeps everything in memory (lost when the instance is discarded).
 */
export class InMemoryMicroblockStorage implements IMicroblockStorage {
    private stores = new Map<MicroblockStorageKind, Map<string, Uint8Array>>();

    async get(kind: MicroblockStorageKind, key: Uint8Array): Promise<Uint8Array | null> {
        const value = this.stores.get(kind)?.get(Utils.binaryToHexa(key));
        // copy to avoid leaking the internal buffer
        return value === undefined ? null : value.slice();
    }

    async set(kind: MicroblockStorageKind, key: Uint8Array, value: Uint8Array): Promise<void> {
        let store = this.stores.get(kind);
        if (store === undefined) {
            store = new Map();
            this.stores.set(kind, store);
        }
        store.set(Utils.binaryToHexa(key), value.slice());
    }

    async clear(): Promise<void> {
        this.stores = new Map();
    }
}
