import {describe, it, expect, vi} from 'vitest'
import {ProviderFactory} from "../../src/providers/ProviderFactory";
import {ApplicationLedgerVb} from "../../src/blockchain/virtualBlockchains/ApplicationLedgerVb";
import {
    WalletRequestBasedApplicationLedgerMicroblockBuilder
} from "../../src/blockchain/virtualBlockchains/WalletRequestBasedApplicationLedgerMicroblockBuilder";
import {
    CryptoHandlerApplicationLedgerActorIdentityAdapter
} from "../../src/blockchain/virtualBlockchains/IApplicationLedgerActorIdentity";
import {VirtualBlockchainSeed} from "../../src/blockchain/virtualBlockchains/VirtualBlockchainSeed";
import {ProtocolInternalState} from "../../src/blockchain/internalStates/ProtocolInternalState";
import {VirtualBlockchainType} from "../../src/type/VirtualBlockchainType";
import {SectionType} from "../../src/type/valibot/blockchain/section/SectionType";
import {WalletCrypto} from "../../src/wallet/WalletCrypto";
import {Hash} from "../../src/entities/Hash";
import {Utils} from "../../src/utils/utils";
import {decryptChannelData} from "../../src/crypto/encryption/symmetric-encryption/ChannelEncryptionSchemes";
import {DecryptionError, InvalidProofError, ProofVerificationFailedError} from "../../src/errors/carmentis-error";

describe('WalletRequestBasedApplicationLedgerMicroblockBuilder', () => {
    it('should not invite the creator of a channel on its own channel', async () => {
        // the builder only requires the protocol state from the provider: no node is needed
        const provider = ProviderFactory.createInMemoryProvider();
        vi.spyOn(provider, 'getProtocolState').mockResolvedValue(ProtocolInternalState.createInitialState());

        const vb = ApplicationLedgerVb.createApplicationLedgerVirtualBlockchain(provider);
        const vbSeed = VirtualBlockchainSeed.create(VirtualBlockchainType.APP_LEDGER_VIRTUAL_BLOCKCHAIN, 0);
        const builder = await WalletRequestBasedApplicationLedgerMicroblockBuilder.createFromEmptyVirtualBlockchain(
            Hash.from(Utils.getNullHash()),
            vb,
            vbSeed
        );
        const identity = new CryptoHandlerApplicationLedgerActorIdentityAdapter(
            WalletCrypto.generateWallet().getDefaultAccountCrypto()
        );

        // the author (actor 0) creates the private channel "main" and is assigned to it
        const mb = await builder.createMicroblockFromStateUpdateRequest(identity, {
            channels: [
                {
                    name: "main",
                    public: false
                }
            ],
            actors: [
                {
                    name: "test"
                }
            ],
            data: {
                __digest__: {
                    digest: "BD0D627406CE45439AB17B9E26ED56DE666517E00705D4EA85754EF624BE28E4",
                    type: "json",
                    encoding: "canonical",
                    digestAlg: "sha256"
                }
            },
            channelAssignations: [
                {
                    channelName: "main",
                    fieldPath: "this.*"
                }
            ],
            actorAssignations: [
                {
                    actorName: "test",
                    channelName: "main"
                }
            ],
            author: "test"
        });

        // the channel is created by actor 0, who derives the channel key locally
        const channelCreations = mb.getSectionsByType(SectionType.APP_LEDGER_CHANNEL_CREATION);
        expect(channelCreations).toHaveLength(1);
        expect((channelCreations[0] as any).creatorId).toBe(0);

        // no invitation should be included: the creator cannot invite himself
        expect(mb.getSectionsByType(SectionType.APP_LEDGER_CHANNEL_INVITATION)).toHaveLength(0);

        // should contain an application ledger creation
        expect(mb.getSectionsByType(SectionType.APP_LEDGER_CREATION)).toHaveLength(1);

        // the data are still encrypted in the private channel
        expect(mb.getSectionsByType(SectionType.APP_LEDGER_PRIVATE_CHANNEL_DATA)).toHaveLength(1);
    })

    it('encrypts each private channel section with its own key and nonce, and decrypts it back', async () => {
        const provider = ProviderFactory.createInMemoryProvider();
        vi.spyOn(provider, 'getProtocolState').mockResolvedValue(ProtocolInternalState.createInitialState());
        const vb = ApplicationLedgerVb.createApplicationLedgerVirtualBlockchain(provider);
        const builder = await WalletRequestBasedApplicationLedgerMicroblockBuilder.createFromEmptyVirtualBlockchain(
            Hash.from(Utils.getNullHash()),
            vb,
            VirtualBlockchainSeed.create(VirtualBlockchainType.APP_LEDGER_VIRTUAL_BLOCKCHAIN, 0)
        );
        const identity = new CryptoHandlerApplicationLedgerActorIdentityAdapter(
            WalletCrypto.generateWallet().getDefaultAccountCrypto()
        );

        // two private channels written in the same microblock
        const mb = await builder.createMicroblockFromStateUpdateRequest(identity, {
            channels: [{name: "a", public: false}, {name: "b", public: false}],
            actors: [{name: "test"}],
            data: {first: "same", second: "same"},
            channelAssignations: [
                {channelName: "a", fieldPath: "this.first"},
                {channelName: "b", fieldPath: "this.second"},
            ],
            author: "test"
        });

        const sections = mb.getAllSections();
        const privateSections = [...sections.entries()]
            .filter(([, section]) => section.type === SectionType.APP_LEDGER_PRIVATE_CHANNEL_DATA);
        expect(privateSections).toHaveLength(2);

        // the key material is bound to the index of the section in the microblock
        for (const [sectionIndex, section] of privateSections) {
            const {channelId, encryptedData} = section as any;
            const channelKey = await vb.getChannelKey(0, channelId, identity);
            const {schemeId, key, nonce} = vb.deriveChannelSectionKeyMaterial(channelKey, 1, channelId, sectionIndex);
            expect(() => decryptChannelData(schemeId, key, nonce, encryptedData)).not.toThrow();
            const shifted = vb.deriveChannelSectionKeyMaterial(channelKey, 1, channelId, sectionIndex + 1);
            expect(() => decryptChannelData(shifted.schemeId, shifted.key, shifted.nonce, encryptedData))
                .toThrow(DecryptionError);
        }

        // the reader recovers both private channels from the microblock
        vi.spyOn(vb, 'getMicroblock').mockResolvedValue(mb);
        const merkleRecord = await (vb as any).getMicroblockMerkleRecord(1, identity);
        expect(merkleRecord.getChannelIds().sort()).toEqual([0, 1]);
    })

    describe('public channel Merkle tree', () => {
        const buildMicroblock = async () => {
            const provider = ProviderFactory.createInMemoryProvider();
            vi.spyOn(provider, 'getProtocolState').mockResolvedValue(ProtocolInternalState.createInitialState());
            const vb = ApplicationLedgerVb.createApplicationLedgerVirtualBlockchain(provider);
            const builder = await WalletRequestBasedApplicationLedgerMicroblockBuilder.createFromEmptyVirtualBlockchain(
                Hash.from(Utils.getNullHash()),
                vb,
                VirtualBlockchainSeed.create(VirtualBlockchainType.APP_LEDGER_VIRTUAL_BLOCKCHAIN, 0)
            );
            const identity = new CryptoHandlerApplicationLedgerActorIdentityAdapter(
                WalletCrypto.generateWallet().getDefaultAccountCrypto()
            );
            // a public channel and a private channel in the same microblock
            const mb = await builder.createMicroblockFromStateUpdateRequest(identity, {
                channels: [{name: "pub", public: true}, {name: "priv", public: false}],
                actors: [{name: "test"}],
                data: {title: "Public report", year: 2026, secret: "hidden"},
                channelAssignations: [
                    {channelName: "pub", fieldPath: "this.title"},
                    {channelName: "pub", fieldPath: "this.year"},
                    {channelName: "priv", fieldPath: "this.secret"},
                ],
                author: "test"
            });
            vi.spyOn(vb, 'getMicroblock').mockResolvedValue(mb);
            const proofChannels = await (vb as any).getProofChannels(identity, 1);
            const publicChannelId = vb.getInternalState().getChannelIdFromChannelName("pub");
            const privateChannelId = vb.getInternalState().getChannelIdFromChannelName("priv");
            return {vb, mb, proofChannels, publicChannelId, privateChannelId};
        };

        it('stores a non-null Merkle root hash in the public channel section', async () => {
            const {mb} = await buildMicroblock();
            const publicSections = mb.getSectionsByType(SectionType.APP_LEDGER_PUBLIC_CHANNEL_DATA) as any[];
            expect(publicSections).toHaveLength(1);
            expect(Utils.binaryToHexa(publicSections[0].merkleRootHash)).not.toEqual("0".repeat(64));
        });

        it('imports a valid proof containing a public and a private channel', async () => {
            const {vb, proofChannels} = await buildMicroblock();
            const {data, undisclosedChannelIds} = await vb.importMicroblockProof({height: 1, channels: proofChannels});
            expect(data).toEqual({title: "Public report", year: 2026, secret: "hidden"});
            expect(undisclosedChannelIds).toEqual([]);
        });

        it('imports a proof that does not disclose every channel of the microblock', async () => {
            const {vb, proofChannels, privateChannelId} = await buildMicroblock();
            const partialChannels = proofChannels.filter((channel: any) => channel.id !== privateChannelId);
            const {data, undisclosedChannelIds} = await vb.importMicroblockProof({height: 1, channels: partialChannels});
            expect(data).toEqual({title: "Public report", year: 2026});
            expect(undisclosedChannelIds).toEqual([privateChannelId]);
        });

        it('imports the proof of an actor who cannot decrypt the private channel', async () => {
            const {vb, privateChannelId} = await buildMicroblock();
            const outsider = new CryptoHandlerApplicationLedgerActorIdentityAdapter(
                WalletCrypto.generateWallet().getDefaultAccountCrypto()
            );
            const outsiderChannels = await (vb as any).getProofChannels(outsider, 1);
            expect(outsiderChannels.every((channel: any) => channel.isPublic)).toBe(true);
            const {data, undisclosedChannelIds} = await vb.importMicroblockProof({height: 1, channels: outsiderChannels});
            expect(data).toEqual({title: "Public report", year: 2026});
            expect(undisclosedChannelIds).toEqual([privateChannelId]);
        });

        it('rejects a proof containing a channel that is not in the microblock', async () => {
            const {vb, proofChannels, publicChannelId} = await buildMicroblock();
            const publicChannel = proofChannels.find((channel: any) => channel.id === publicChannelId);
            // a well-formed channel, with its own field paths, that does not exist on chain
            const unknownChannel = {
                ...publicChannel,
                id: 42,
                fields: publicChannel.fields.map((field: any) => ({...field, path: ["injected", ...field.path]})),
            };
            await expect(vb.importMicroblockProof({height: 1, channels: [...proofChannels, unknownChannel]}))
                .rejects.toThrow(InvalidProofError);
        });

        it('rejects a proof whose channel type differs from the chain', async () => {
            const {vb, proofChannels, privateChannelId} = await buildMicroblock();
            const privateChannel = proofChannels.find((channel: any) => channel.id === privateChannelId);
            privateChannel.isPublic = true;
            await expect(vb.importMicroblockProof({height: 1, channels: proofChannels}))
                .rejects.toThrow(InvalidProofError);
        });

        it('rejects a proof containing the same channel twice', async () => {
            const {vb, proofChannels, publicChannelId} = await buildMicroblock();
            const publicChannel = proofChannels.find((channel: any) => channel.id === publicChannelId);
            await expect(vb.importMicroblockProof({height: 1, channels: [...proofChannels, {...publicChannel, fields: []}]}))
                .rejects.toThrow(InvalidProofError);
        });

        it('rejects a proof whose public field has been modified', async () => {
            const {vb, proofChannels} = await buildMicroblock();
            const publicChannel = proofChannels.find((channel: any) => channel.isPublic);
            const titleField = publicChannel.fields.find((field: any) => JSON.stringify(field.path) === '["title"]');
            titleField.value = "Forged report";
            await expect(vb.importMicroblockProof({height: 1, channels: proofChannels}))
                .rejects.toThrow(ProofVerificationFailedError);
        });

        it('rejects a proof whose private field has been modified', async () => {
            const {vb, proofChannels} = await buildMicroblock();
            const privateChannel = proofChannels.find((channel: any) => !channel.isPublic);
            privateChannel.fields[0].value = "forged";
            await expect(vb.importMicroblockProof({height: 1, channels: proofChannels}))
                .rejects.toThrow(ProofVerificationFailedError);
        });
    });
});
