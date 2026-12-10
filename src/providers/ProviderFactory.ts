import {Provider} from "./Provider";
import {NetworkProvider} from "./NetworkProvider";
import {NullNetworkProvider} from "./NullNetworkProvider";
import {MemoryProvider} from "./MemoryProvider";
import {NullMemoryProvider} from "./NullMemoryProvider";
import {IMicroblockStorage} from "./storage/IMicroblockStorage";
import {StorageBackedInternalProvider} from "./storage/StorageBackedInternalProvider";
import {IInternalProvider} from "./IInternalProvider";
import {IExternalProvider} from "./IExternalProvider";

/**
 * Factory class for creating instances of the Provider class with various configurations.
 */
export class ProviderFactory {
    /**
     * Creates and returns an in-memory provider instance. This provider utilizes a memory storage backend
     * without network provider.
     *
     **/
    static createInMemoryProvider(): Provider {
        return new Provider(new MemoryProvider(), new NullNetworkProvider());
    }

    /**
     * Creates an in-memory provider that works in conjunction with an external network provider.
     *
     * @param {string} nodeUrl*/
    static createInMemoryProviderWithExternalProvider(nodeUrl: string): Provider {
        return new Provider(new MemoryProvider(), NetworkProvider.createFromUrl(nodeUrl));
    }

    /**
     * Creates a provider whose local cache is backed by the given storage (IndexedDB, database, ...)
     * and which queries the node at `nodeUrl` for missing data.
     *
     * @param nodeUrl URL of the node.
     * @param storage Binary key/value storage used as local cache.
     */
    static createProviderWithStorage(nodeUrl: string, storage: IMicroblockStorage): Provider {
        return new Provider(new StorageBackedInternalProvider(storage), NetworkProvider.createFromUrl(nodeUrl));
    }

    /**
     * Creates a provider from explicit internal (cache) and external (network) providers.
     */
    static createProviderWithInternalProvider(internalProvider: IInternalProvider, externalProvider: IExternalProvider): Provider {
        return new Provider(internalProvider, externalProvider);
    }

    /**
     * Creates a null in-memory provider that works in conjunction with an external network provider.
     * This is for debugging purposes only.
     *
     * @param {string} nodeUrl*/
    static createNullInMemoryProviderWithExternalProvider(nodeUrl: string): Provider {
        return new Provider(new NullMemoryProvider(), NetworkProvider.createFromUrl(nodeUrl));
    }
}