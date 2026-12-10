import {IInternalProvider} from "../IInternalProvider";
import {IMicroblockStorage, MicroblockStorageKind} from "./IMicroblockStorage";
import {BlockchainUtils} from "../../utils/BlockchainUtils";
import {Logger} from "../../utils/Logger";
import {Utils} from "../../utils/utils";
import {VirtualBlockchainInfo} from "../../type/valibot/provider/VirtualBlockchainInfo";
import {MicroblockHeader} from "../../type/valibot/blockchain/microblock/MicroblockHeader";
import {MicroblockBody} from "../../type/valibot/blockchain/microblock/MicroblockBody";

/**
 * Adapts a raw binary {@link IMicroblockStorage} to the {@link IInternalProvider} interface expected
 * by the Provider. It owns encoding/decoding and logging, so storage backends stay trivial.
 */
export class StorageBackedInternalProvider implements IInternalProvider {
    private static logger = Logger.getMemoryProviderLogger();

    constructor(private readonly storage: IMicroblockStorage) {}

    async clear(): Promise<void> {
        StorageBackedInternalProvider.logger.info(`Clearing`);
        await this.storage.clear?.();
    }

    private async read(kind: MicroblockStorageKind, key: Uint8Array): Promise<Uint8Array | null> {
        const result = await this.storage.get(kind, key);
        StorageBackedInternalProvider.logger.info(`get ${kind} identifier=${Utils.binaryToHexa(key)} -> ${result ? result.length : 0} bytes`);
        return result;
    }

    private async write(kind: MicroblockStorageKind, key: Uint8Array, value: Uint8Array): Promise<void> {
        StorageBackedInternalProvider.logger.info(`set ${kind} identifier=${Utils.binaryToHexa(key)} (${value.length} bytes)`);
        await this.storage.set(kind, key, value);
    }

    private static heightKey(virtualBlockchainId: Uint8Array, height: number): Uint8Array {
        const key = new Uint8Array(virtualBlockchainId.length + 4);
        key.set(virtualBlockchainId);
        new DataView(key.buffer).setUint32(virtualBlockchainId.length, height);
        return key;
    }

    async getSerializedInformationOfVirtualBlockchainContainingMicroblock(hash: Uint8Array) {
        return this.read('microblockVbInfo', hash);
    }

    async getInformationOfVirtualBlockchainContainingMicroblock(hash: Uint8Array): Promise<VirtualBlockchainInfo | null> {
        const serialized = await this.getSerializedInformationOfVirtualBlockchainContainingMicroblock(hash);
        return serialized === null ? null : BlockchainUtils.decodeVirtualBlockchainInfo(serialized);
    }

    async getMicroblock(identifier: Uint8Array): Promise<Uint8Array> {
        throw new Error("Method not implemented");
    }

    async getSerializedMicroblockHeader(identifier: Uint8Array) {
        return this.read('microblockHeader', identifier);
    }

    async getMicroblockHeader(identifier: Uint8Array): Promise<MicroblockHeader | null> {
        const serialized = await this.getSerializedMicroblockHeader(identifier);
        return serialized === null ? null : BlockchainUtils.decodeMicroblockHeader(serialized);
    }

    async getMicroblockBody(identifier: Uint8Array) {
        return this.read('microblockBody', identifier);
    }

    async getSerializedVirtualBlockchainState(identifier: Uint8Array) {
        return this.read('vbState', identifier);
    }

    async getSerializedMicroblockByHeight(virtualBlockchainId: Uint8Array, height: number) {
        return this.read('microblockByHeight', StorageBackedInternalProvider.heightKey(virtualBlockchainId, height));
    }

    async getAccountByPublicKeyHash(publicKeyHash: Uint8Array) {
        return this.read('accountByPublicKeyHash', publicKeyHash);
    }

    async setMicroblockVbInformation(identifier: Uint8Array, data: Uint8Array) {
        // validate before storing
        BlockchainUtils.decodeVirtualBlockchainInfo(data);
        await this.write('microblockVbInfo', identifier, data);
    }

    async setSerializedMicroblockHeader(identifier: Uint8Array, serializedHeader: Uint8Array) {
        BlockchainUtils.decodeMicroblockHeader(serializedHeader);
        await this.write('microblockHeader', identifier, serializedHeader);
    }

    async setSerializedMicroblockBody(identifier: Uint8Array, serializedBody: Uint8Array) {
        BlockchainUtils.decodeMicroblockBody(serializedBody);
        await this.write('microblockBody', identifier, serializedBody);
    }

    async setMicroblockHeader(identifier: Uint8Array, header: MicroblockHeader) {
        await this.setSerializedMicroblockHeader(identifier, BlockchainUtils.encodeMicroblockHeader(header));
    }

    async setMicroblockBody(identifier: Uint8Array, body: MicroblockBody) {
        await this.setSerializedMicroblockBody(identifier, BlockchainUtils.encodeMicroblockBody(body));
    }

    async setSerializedVirtualBlockchainState(identifier: Uint8Array, data: Uint8Array) {
        BlockchainUtils.decodeVirtualBlockchainState(data);
        await this.write('vbState', identifier, data);
    }

    async setSerializedMicroblockByHeight(virtualBlockchainId: Uint8Array, height: number, serializedMicroblock: Uint8Array) {
        await this.write('microblockByHeight', StorageBackedInternalProvider.heightKey(virtualBlockchainId, height), serializedMicroblock);
    }

    async setAccountByPublicKeyHash(publicKeyHash: Uint8Array, accountHash: Uint8Array) {
        await this.write('accountByPublicKeyHash', publicKeyHash, accountHash);
    }
}
