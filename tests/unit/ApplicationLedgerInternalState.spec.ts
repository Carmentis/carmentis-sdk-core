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
import {
    ActorNotDefinedError,
    ActorNotSubscribedError,
    CannotSubscribeError,
    ChannelNotDefinedError,
    InvalidActorError,
    NotSupportedChannelEncryptionSchemeError,
    NotSupportedChannelKeyDerivationError,
    NotSupportedChannelSectionKeyDerivationError
} from "../../src/errors/carmentis-error";
import {
    ChannelKeyDerivationId,
    ChannelSectionKeyDerivationId
} from "../../src/blockchain/virtualBlockchains/ChannelKeyDerivationId";
import {ChannelEncryptionSchemeId} from "../../src/crypto/encryption/symmetric-encryption/ChannelEncryptionSchemes";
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

function channelCreation(overrides: Record<string, number | undefined> = {}): Section {
    const section: any = {
        type: SectionType.APP_LEDGER_CHANNEL_CREATION,
        id: 0,
        isPrivate: true,
        creatorId: 0,
        name: "main",
        channelKeyDerivationId: ChannelKeyDerivationId.HKDF_SHA256_V1,
        sectionKeyDerivationId: ChannelSectionKeyDerivationId.HKDF_SHA256_V1,
        encryptionSchemeId: ChannelEncryptionSchemeId.AES_256_GCM_SIV,
        ...overrides,
    };
    for (const key of Object.keys(section)) if (section[key] === undefined) delete section[key];
    return section;
}

function invitation(overrides: Record<string, number> = {}): Section {
    return {
        type: SectionType.APP_LEDGER_CHANNEL_INVITATION,
        channelId: 0,
        hostId: 0,
        guestId: 1,
        encryptedChannelKey: new Uint8Array([1]),
        ...overrides,
    } as Section;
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

    it('stores the cryptographic identifiers of the channel', async () => {
        const state = await apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection,
            channelCreation({encryptionSchemeId: ChannelEncryptionSchemeId.AES_256_GCM}));
        expect(state.getChannelKeyDerivationId(0)).toBe(ChannelKeyDerivationId.HKDF_SHA256_V1);
        expect(state.getChannelSectionKeyDerivationId(0)).toBe(ChannelSectionKeyDerivationId.HKDF_SHA256_V1);
        expect(state.getChannelEncryptionSchemeId(0)).toBe(ChannelEncryptionSchemeId.AES_256_GCM);
    });

    it.each([
        ['channel key derivation', {channelKeyDerivationId: 99}, NotSupportedChannelKeyDerivationError],
        ['section key derivation', {sectionKeyDerivationId: 99}, NotSupportedChannelSectionKeyDerivationError],
        ['encryption scheme', {encryptionSchemeId: 99}, NotSupportedChannelEncryptionSchemeError],
        ['missing channel key derivation', {channelKeyDerivationId: undefined}, NotSupportedChannelKeyDerivationError],
        ['missing section key derivation', {sectionKeyDerivationId: undefined}, NotSupportedChannelSectionKeyDerivationError],
        ['missing encryption scheme', {encryptionSchemeId: undefined}, NotSupportedChannelEncryptionSchemeError],
    ])('rejects an unsupported %s', async (_name, overrides, error) => {
        await expect(
            apply(ApplicationLedgerInternalState.createInitialState(), actorCreationSection, channelCreation(overrides))
        ).rejects.toThrow(error);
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
        expect(vb.getInternalState().getChannelSectionKeyDerivationId(0)).toBe(ChannelSectionKeyDerivationId.HKDF_SHA256_V1);
        expect(vb.getInternalState().getChannelEncryptionSchemeId(0)).toBe(ChannelEncryptionSchemeId.AES_256_GCM_SIV);

        // the section key material is deterministic and depends on the encryption scheme of the channel
        const channelKey = new Uint8Array(32).fill(7);
        const siv = vb.deriveChannelSectionKeyMaterial(channelKey, 2, 0, 5);
        expect(siv.schemeId).toBe(ChannelEncryptionSchemeId.AES_256_GCM_SIV);
        expect(siv.key).toHaveLength(32);
        expect(siv.nonce).toHaveLength(12);
        expect(vb.deriveChannelSectionKeyMaterial(channelKey, 2, 0, 5)).toEqual(siv);
        expect(vb.deriveChannelSectionKeyMaterial(channelKey, 3, 0, 5).key).not.toEqual(siv.key);
        const otherSection = vb.deriveChannelSectionKeyMaterial(channelKey, 2, 0, 6);
        expect(otherSection.key).not.toEqual(siv.key);
        expect(otherSection.nonce).not.toEqual(siv.nonce);
        vi.spyOn(vb.getInternalState(), 'getChannelEncryptionSchemeId').mockReturnValue(ChannelEncryptionSchemeId.AES_256_GCM);
        const gcm = vb.deriveChannelSectionKeyMaterial(channelKey, 2, 0, 5);
        expect(gcm.schemeId).toBe(ChannelEncryptionSchemeId.AES_256_GCM);
        expect(gcm.key).not.toEqual(siv.key);
        // the AES-256-GCM nonce is random and embedded in the ciphertext, hence not derived
        expect(gcm.nonce).toBeUndefined();
    });

    describe('atomicity', () => {
        it('does not modify the given state when applying a single section', async () => {
            const initial = ApplicationLedgerInternalState.createInitialState();
            const updater = new AppLedgerLocalStateUpdaterV1();
            const provider = ProviderFactory.createInMemoryProvider();
            const updated = await updater.updateStateFromSection(provider, initial, actorCreationSection, 1);
            expect(updated.getNumberOfActors()).toBe(1);
            expect(initial.getNumberOfActors()).toBe(0);
        });

        it('leaves the given state untouched when a microblock is rejected on a later section', async () => {
            const initial = ApplicationLedgerInternalState.createInitialState();
            const updater = new AppLedgerLocalStateUpdaterV1();
            const provider = ProviderFactory.createInMemoryProvider();
            const microblock: any = {
                getHeight: () => 1,
                // the actor and the channel are valid, the invitation references an unknown guest
                getAllSections: () => [actorCreationSection, channelCreation(), invitation({guestId: 5})],
            };
            await expect(updater.updateState(provider, initial, microblock)).rejects.toThrow(ActorNotDefinedError);
            expect(initial.getNumberOfActors()).toBe(0);
            expect(initial.getNumberOfChannels()).toBe(0);
        });

        it('returns a new state with all the sections of an accepted microblock', async () => {
            const initial = ApplicationLedgerInternalState.createInitialState();
            const updater = new AppLedgerLocalStateUpdaterV1();
            const provider = ProviderFactory.createInMemoryProvider();
            const microblock: any = {getHeight: () => 1, getAllSections: () => [actorCreationSection, channelCreation()]};
            const updated = await updater.updateState(provider, initial, microblock);
            expect(updated.getNumberOfActors()).toBe(1);
            expect(updated.getNumberOfChannels()).toBe(1);
            expect(initial.getNumberOfActors()).toBe(0);
        });
    });

    describe('actor existence checks', () => {
        const secondActorCreation: Section = {...actorCreationSection, id: 1, name: "bob"} as Section;
        const twoActors = async () => apply(
            ApplicationLedgerInternalState.createInitialState(), actorCreationSection, secondActorCreation, channelCreation()
        );

        it('rejects a channel created by an undefined actor', async () => {
            await expect(apply(ApplicationLedgerInternalState.createInitialState(), channelCreation({creatorId: 0})))
                .rejects.toThrow(ActorNotDefinedError);
        });

        it('rejects the subscription of an undefined actor', async () => {
            await expect(apply(ApplicationLedgerInternalState.createInitialState(), actorSubscriptionSection))
                .rejects.toThrow(CannotSubscribeError);
        });

        it('accepts an invitation between two defined actors on a defined channel', async () => {
            const state = await apply(await twoActors(), invitation({hostId: 0, guestId: 1}));
            expect(state.getActorById(1).invitations).toEqual([{channelId: 0, height: 1}]);
        });

        it.each([
            ['an undefined host', {hostId: 7}, ActorNotDefinedError],
            ['an undefined guest', {guestId: 7}, ActorNotDefinedError],
            ['an undefined channel', {channelId: 3}, ChannelNotDefinedError],
            ['the host as guest', {hostId: 1, guestId: 1}, InvalidActorError],
        ])('rejects an invitation with %s', async (_name, overrides, error) => {
            await expect(apply(await twoActors(), invitation(overrides))).rejects.toThrow(error);
        });

        it.each([
            ['an undefined host', {hostId: 7}, ActorNotDefinedError],
            ['an undefined guest', {guestId: 7}, ActorNotDefinedError],
            ['the host as guest', {hostId: 0, guestId: 0}, InvalidActorError],
        ])('rejects a shared secret with %s', async (_name, overrides, error) => {
            const section = {type: SectionType.APP_LEDGER_SHARED_SECRET, hostId: 0, guestId: 1, encryptedSharedKey: new Uint8Array(), ...overrides} as Section;
            await expect(apply(await twoActors(), section)).rejects.toThrow(error);
        });

        it('rejects an author or an endorser that is not defined', async () => {
            const state = await twoActors();
            await expect(apply(state, {type: SectionType.APP_LEDGER_AUTHOR, authorId: 9} as Section))
                .rejects.toThrow(ActorNotDefinedError);
            await expect(apply(state, {type: SectionType.APP_LEDGER_ENDORSEMENT_REQUEST, endorserId: 9, message: ""} as Section))
                .rejects.toThrow(ActorNotDefinedError);
            await expect(apply(state, {type: SectionType.APP_LEDGER_ENDORSEMENT_REQUEST, endorserId: 1, message: ""} as Section))
                .resolves.toBeDefined();
        });
    });
});
