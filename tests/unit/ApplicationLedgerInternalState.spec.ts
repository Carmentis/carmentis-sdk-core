import {describe, it, expect, vi} from 'vitest'
import {AppLedgerLocalStateUpdaterV1} from "../../src/blockchain/internalStatesUpdater/ApplicationLedgerLocalStateUpdater";
import {ApplicationLedgerInternalState} from "../../src/blockchain/internalStates/ApplicationLedgerInternalState";
import {ProviderFactory} from "../../src/providers/ProviderFactory";
import {SectionType} from "../../src/type/valibot/blockchain/section/SectionType";
import {Section} from "../../src/type/valibot/blockchain/section/sections";
import {Crypto} from "../../src/crypto/crypto";
import {Utils} from "../../src/utils/utils";
import {BlockchainUtils} from "../../src/utils/BlockchainUtils";
import {VirtualBlockchainType} from "../../src/type/VirtualBlockchainType";
import {ActorNotSubscribedError, NotSupportedChannelKeyDerivationError} from "../../src/errors/carmentis-error";
import {ChannelKeyDerivationId} from "../../src/blockchain/virtualBlockchains/ChannelKeyDerivationId";
import {ProtocolInternalState} from "../../src/blockchain/internalStates/ProtocolInternalState";
import {ApplicationLedgerVb} from "../../src/blockchain/virtualBlockchains/ApplicationLedgerVb";
import {VirtualBlockchainSeed} from "../../src/blockchain/virtualBlockchains/VirtualBlockchainSeed";
import {
    WalletRequestBasedApplicationLedgerMicroblockBuilder
} from "../../src/blockchain/virtualBlockchains/WalletRequestBasedApplicationLedgerMicroblockBuilder";
import {Hash} from "../../src/entities/Hash";
import {
    CryptoHandlerApplicationLedgerActorIdentityAdapter
} from "../../src/blockchain/virtualBlockchains/IApplicationLedgerActorIdentity";
import {WalletCrypto} from "../../src/wallet/WalletCrypto";

const SIGNATURE_PUBLIC_KEY = new Uint8Array([1, 2, 3, 4, 5]);

async function apply(state: ApplicationLedgerInternalState, ...sections: Section[]) {
    const updater = new AppLedgerLocalStateUpdaterV1();
    const provider = ProviderFactory.createInMemoryProvider();
    for (const section of sections) {
        state = await updater.updateStateFromSection(provider, state, section, 1);
    }
    return state;
}

const actorCreationSection: Section = {
    type: SectionType.APP_LEDGER_ACTOR_CREATION,
    id: 0,
    actorType: 0,
    name: "alice",
};

const actorSubscriptionSection: Section = {
    type: SectionType.APP_LEDGER_ACTOR_SUBSCRIPTION,
    actorId: 0,
    actorType: 0,
    organizationId: Utils.getNullHash(),
    signatureSchemeId: 1,
    signaturePublicKey: SIGNATURE_PUBLIC_KEY,
    pkeSchemeId: 3,
    pkePublicKey: new Uint8Array([9, 9, 9]),
};

function channelCreation(keyDerivationId?: number): Section {
    const section: any = {
        type: SectionType.APP_LEDGER_CHANNEL_CREATION,
        id: 0,
        isPrivate: true,
        creatorId: 0,
        name: "main",
    };
    if (keyDerivationId !== undefined) section.keyDerivationId = keyDerivationId;
    return section;
}

describe('ApplicationLedger internal state: actor schemes and channel key derivation', () => {
    it('does not define the scheme fields of a declared but not subscribed actor', async () => {
        const state = await apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection);
        const actor = state.getActorById(0);
        expect(actor.signatureSchemeId).toBeUndefined();
        expect(actor.signaturePublicKeyHash).toBeUndefined();
        expect(actor.pkeSchemeId).toBeUndefined();
        expect(() => state.getActorPkeSchemeId(0)).toThrow(ActorNotSubscribedError);
        expect(() => state.getActorSignatureSchemeId(0)).toThrow(ActorNotSubscribedError);
    });

    it('stores the schemes and the hash of the signature key on subscription', async () => {
        const state = await apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection, actorSubscriptionSection);
        expect(state.getActorSignatureSchemeId(0)).toBe(1);
        expect(state.getActorPkeSchemeId(0)).toBe(3);
        expect(state.getActorSignaturePublicKeyHash(0)).toEqual(Crypto.Hashes.sha256AsBinary(SIGNATURE_PUBLIC_KEY));
    });

    it('applies the default key derivation when the channel creation does not specify one', async () => {
        const state = await apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection, channelCreation());
        expect(state.getChannelKeyDerivationId(0)).toBe(ChannelKeyDerivationId.HKDF_SHA256_V1);
    });

    it('keeps an explicit supported key derivation', async () => {
        const state = await apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection, channelCreation(1));
        expect(state.getChannelKeyDerivationId(0)).toBe(1);
    });

    it('rejects an unsupported key derivation', async () => {
        await expect(
            apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection, channelCreation(2))
        ).rejects.toThrow(NotSupportedChannelKeyDerivationError);
    });

    it('encodes and decodes a state with and without the optional actor fields', async () => {
        let state = await apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection, channelCreation());
        for (let i = 0; i < 2; i++) {
            const vbState = {
                type: VirtualBlockchainType.APP_LEDGER_VIRTUAL_BLOCKCHAIN,
                height: 1,
                expirationDay: 0,
                lastMicroblockHash: Utils.getNullHash(),
                merkleRootHash: Utils.getNullHash(),
                internalState: state.toObject(),
            } as const;
            const decoded = BlockchainUtils.decodeVirtualBlockchainState(BlockchainUtils.encodeVirtualBlockchainState(vbState));
            // binary fields are decoded as Buffer: compare their bytes through a normalized JSON form
            const normalize = (o: unknown) => JSON.parse(JSON.stringify(o, (_k, v) =>
                v instanceof Uint8Array ? Utils.binaryToHexa(v) : (v?.type === 'Buffer' ? Utils.binaryToHexa(new Uint8Array(v.data)) : v)
            ));
            expect(normalize(decoded.internalState)).toEqual(normalize(state.toObject()));
            if (i === 0) state = await apply(state, actorSubscriptionSection);
        }
    });

    it('identifies the author by its public signature key from the state only', async () => {
        const provider = ProviderFactory.createInMemoryProvider();
        vi.spyOn(provider, 'getProtocolState').mockResolvedValue(ProtocolInternalState.createInitialState());
        const vb = ApplicationLedgerVb.createApplicationLedgerVirtualBlockchain(provider);
        const builder = await WalletRequestBasedApplicationLedgerMicroblockBuilder.createFromEmptyVirtualBlockchain(
            Hash.from(Utils.getNullHash()),
            vb,
            VirtualBlockchainSeed.create(VirtualBlockchainType.APP_LEDGER_VIRTUAL_BLOCKCHAIN, 0)
        );
        const accountCrypto = WalletCrypto.generateWallet().getDefaultAccountCrypto();
        const identity = new CryptoHandlerApplicationLedgerActorIdentityAdapter(accountCrypto);
        await builder.createMicroblockFromStateUpdateRequest(identity, {
            channels: [{name: "main", public: false}],
            actors: [{name: "test"}],
            data: {
                __digest__: {
                    digest: "BD0D627406CE45439AB17B9E26ED56DE666517E00705D4EA85754EF624BE28E4",
                    type: "json",
                    encoding: "canonical",
                    digestAlg: "sha256"
                }
            },
            channelAssignations: [{channelName: "main", fieldPath: "this.*"}],
            author: "test"
        });

        const publicKey = await identity.getActorPublicSignatureKey();
        const getMicroblock = vi.spyOn(vb, 'getMicroblock');
        expect(await vb.getActorIdByPublicSignatureKey(publicKey)).toBe(0);
        expect(getMicroblock).not.toHaveBeenCalled();
        const actor = await vb.getActorByPublicSignatureKey(publicKey);
        expect(actor.name).toBe("test");
        expect(getMicroblock).not.toHaveBeenCalled();
        expect(vb.getSignatureSchemeIdForActorId(0)).toBe(publicKey.getSignatureSchemeId());
        expect(vb.getInternalState().getChannelKeyDerivationId(0)).toBe(ChannelKeyDerivationId.HKDF_SHA256_V1);
    });
});
