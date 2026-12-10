import {StorageBackedInternalProvider} from "./storage/StorageBackedInternalProvider";
import {NullMicroblockStorage} from "./storage/NullMicroblockStorage";

/**
 * This class is for debugging purposes.
 * It describes a memory provider that does not actually store anything,
 * forcing the data to be fetched from the network.
 */
export class NullMemoryProvider extends StorageBackedInternalProvider {
    private static instance: NullMemoryProvider = new NullMemoryProvider();

    static getInstance() {
        return this.instance;
    }

    constructor() {
        super(new NullMicroblockStorage());
    }
}
