import {StorageBackedInternalProvider} from "./storage/StorageBackedInternalProvider";
import {InMemoryMicroblockStorage} from "./storage/InMemoryMicroblockStorage";

/**
 * In-memory internal provider. Kept for backward compatibility: it is a
 * {@link StorageBackedInternalProvider} on top of an {@link InMemoryMicroblockStorage}.
 */
export class MemoryProvider extends StorageBackedInternalProvider {
    private static instance: MemoryProvider = new MemoryProvider();

    static getInstance() {
        return this.instance;
    }

    constructor() {
        super(new InMemoryMicroblockStorage());
    }
}
