import {describe, expect, it, vi} from "vitest";
import {Provider} from "../../src/providers/Provider";
import {StorageBackedInternalProvider} from "../../src/providers/storage/StorageBackedInternalProvider";
import {InMemoryMicroblockStorage} from "../../src/providers/storage/InMemoryMicroblockStorage";
import {NullNetworkProvider} from "../../src/providers/NullNetworkProvider";
import {IMicroblockStorage, MicroblockStorageKind} from "../../src/providers/storage/IMicroblockStorage";
import {Hash} from "../../src/entities/Hash";

class SpyStorage extends InMemoryMicroblockStorage {
    sets: MicroblockStorageKind[] = [];
    async set(kind: MicroblockStorageKind, key: Uint8Array, value: Uint8Array) {
        this.sets.push(kind);
        return super.set(kind, key, value);
    }
}

describe("Provider with pluggable storage", () => {
    it("caches microblocks by height in the custom storage and avoids a second network call", async () => {
        const storage = new SpyStorage();
        const external = new NullNetworkProvider();
        const spy = vi.spyOn(external, "getSerializedMicroblockByHeight").mockResolvedValue(new Uint8Array([1, 2, 3]));
        const provider = new Provider(new StorageBackedInternalProvider(storage), external);
        const vbId = new Uint8Array(32).fill(7);

        expect(await provider.getSerializedMicroblockByHeight(vbId, 2)).toEqual(new Uint8Array([1, 2, 3]));
        expect(await provider.getSerializedMicroblockByHeight(vbId, 2)).toEqual(new Uint8Array([1, 2, 3]));

        expect(spy).toHaveBeenCalledTimes(1);
        expect(storage.sets).toEqual(['microblockByHeight']);
    });

    it("distinguishes heights of the same virtual blockchain", async () => {
        const storage: IMicroblockStorage = new InMemoryMicroblockStorage();
        const internal = new StorageBackedInternalProvider(storage);
        const vbId = new Uint8Array(32).fill(1);
        await internal.setSerializedMicroblockByHeight(vbId, 1, new Uint8Array([1]));
        await internal.setSerializedMicroblockByHeight(vbId, 2, new Uint8Array([2]));
        expect(await internal.getSerializedMicroblockByHeight(vbId, 1)).toEqual(new Uint8Array([1]));
        expect(await internal.getSerializedMicroblockByHeight(vbId, 2)).toEqual(new Uint8Array([2]));
        expect(await internal.getSerializedMicroblockByHeight(vbId, 3)).toBeNull();
    });
});
