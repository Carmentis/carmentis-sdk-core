import {VirtualBlockchain} from "./VirtualBlockchain";
import {HKDF} from "../../crypto/kdf/HKDF";
import {Utils} from "../../utils/utils";
import {
    ActorNotInvitedError,
    ActorNotSubscribedError,
    CurrentActorNotFoundError,
    DecryptionError,
    MicroBlockNotFoundInVirtualBlockchainAtHeightError,
    NoSharedSecretError,
    NotSupportedChannelKeyDerivationError,
    NotSupportedChannelSectionKeyDerivationError,
    NotSupportedChannelEncryptionSchemeError,
    InvalidProofError,
    ProofVerificationFailedError,
    ProtocolError,
    SectionNotFoundError,
} from "../../errors/carmentis-error";
import {Microblock} from "../microblock/Microblock";
import {
    AbstractPublicEncryptionKey
} from "../../crypto/encryption/public-key-encryption/PublicKeyEncryptionSchemeInterface";
import {Logger} from "../../utils/Logger";
import {Crypto} from "../../crypto/crypto";
import {Assertion} from "../../utils/Assertion";
import {PublicSignatureKey} from "../../crypto/signature/PublicSignatureKey";
import {
    ApplicationLedgerMicroblockStructureChecker
} from "../structureCheckers/ApplicationLedgerMicroblockStructureChecker";
import {VirtualBlockchainType} from "../../type/VirtualBlockchainType";
import {Hash} from "../../entities/Hash";
import {Height} from "../../type/Height";
import {CryptoSchemeFactory} from "../../crypto/CryptoSchemeFactory";
import {SectionType} from "../../type/valibot/blockchain/section/SectionType";
import {IProvider} from "../../providers/IProvider";
import {ApplicationLedgerInternalState} from "../internalStates/ApplicationLedgerInternalState";
import {InternalStateUpdaterFactory} from "../internalStatesUpdater/InternalStateUpdaterFactory";
import {ProtocolInternalState} from "../internalStates/ProtocolInternalState";
import {ApplicationLedgerChannelInvitationSection} from "../../type/valibot/blockchain/section/sections";
import {AppLedgerProof, ProofMicroblock, ProofChannel} from "../../type/valibot/proofs/AppLedgerProof";
import {AppLedgerProofVB} from "../../proofs/AppLedgerProofVB";
import {AppLedgerProofWrapper} from "../../proofs/AppLedgerProofWrapper";
import {WrappedAppLedgerProof} from "../../type/valibot/proofs/CarmentisProof";
import {JsonData} from "../../type/valibot/json/Json";
import {ImportedProof} from "../../type/types";
import {ProofRecord} from "../../records/ProofRecord";
import {OnChainRecord} from "../../records/OnChainRecord";
import {IDecryptor} from "../../crypto/IDecryptor";
import {IApplicationLedgerActorIdentity} from "./IApplicationLedgerActorIdentity";
import {ApplicationLedgerActor} from "../../type/valibot/blockchain/virtualBlockchain/internalStates";
import {
    ChannelKeyDerivationId,
    ChannelSectionKeyDerivationId,
    isSupportedChannelKeyDerivationId,
    isSupportedChannelSectionKeyDerivationId
} from "./ChannelKeyDerivationId";
import {
    ChannelEncryptionSchemeDescriptor,
    ChannelEncryptionSchemeId,
    decryptChannelData,
    getChannelEncryptionScheme,
    isChannelEncryptionScheme
} from "../../crypto/encryption/symmetric-encryption/ChannelEncryptionSchemes";
import {lengthPrefixedConcat} from "../../crypto/encryption/public-key-encryption/EtsiCatKdf";
import {PublicKeyEncryptionSchemeId} from "../../crypto/encryption/public-key-encryption/PublicKeyEncryptionSchemeId";
import {SignatureSchemeId} from "../../crypto/signature/SignatureSchemeId";


export class ApplicationLedgerVb extends VirtualBlockchain<ApplicationLedgerInternalState> {
    static createApplicationLedgerVirtualBlockchain(provider: IProvider) {
        return new ApplicationLedgerVb(provider);
    }

    /**
     * The draft mode allows to write unchecked microblock to the virtual blockchain
     * @private
     */
    private draftModeEnabled: boolean  = false;

    constructor(provider: IProvider, state: ApplicationLedgerInternalState = ApplicationLedgerInternalState.createInitialState()) {
        super(provider, VirtualBlockchainType.APP_LEDGER_VIRTUAL_BLOCKCHAIN, state )
    }

    async isAccountIdAllowedToWrite(accountId:Hash) {
        // when the virtual blockchain is empty, any account can write to it
        if (this.getHeight() === 0) return true;

        // otherwise, we check that the account ID is contained in the set of allowed writers.
        const owner = await this.getVirtualBlockchainOwnerId();
        const additionalWriters = this.internalState.getAdditionalAllowedWriters();
        const allowedWriters: Uint8Array[] = [
            owner.toBytes(),
            ...additionalWriters
        ]
        return allowedWriters.some(allowedWriter => Utils.binaryIsEqual(allowedWriter, accountId.toBytes()))
    }

    async getVirtualBlockchainState() {
        const height = this.getHeight();
        const lastMicroblockHash = height === 0 ?
            Utils.getNullHash() :
            (await this.getLastMicroblock()).getHash().toBytes();
        return {
            expirationDay: await this.getExpirationDay(),
            height: height,
            internalState: this.internalState.toObject(),
            lastMicroblockHash: lastMicroblockHash,
            type: this.getType(),
            merkleRootHash: this.getMerkleRootHash(),
        };
    }

    async getVirtualBlockchainOwnerId() {
        const appId = this.internalState.getApplicationId();
        const applicationVb = await this.provider.loadApplicationVirtualBlockchain(appId);
        return applicationVb.getVirtualBlockchainOwnerId();
    }

    protected async updateInternalState(protocolState: ProtocolInternalState, state: ApplicationLedgerInternalState, microblock: Microblock) {
        const applicationLedgerInternalStateUpdaterVersion = protocolState.getApplicationLedgerInternalStateUpdaterVersion();
        const stateUpdater = InternalStateUpdaterFactory.createApplicationLedgerInternalStateUpdater(
            applicationLedgerInternalStateUpdaterVersion
        );
        return stateUpdater.updateState(this.provider, state, microblock);
    }
    
    protected checkMicroblockStructure(microblock:Microblock) {
        if (this.draftModeEnabled) return true;
        const checker = new ApplicationLedgerMicroblockStructureChecker();
        return checker.checkMicroblockStructure(microblock)
    }

    enableDraftMode() {
        this.draftModeEnabled = true;
    }

    disableDraftMode() {
        this.draftModeEnabled = false;
    }

    setInternalState(state: ApplicationLedgerInternalState) {
        this.internalState = state;
    }

    isActorDefined(name: string) {
        return this.internalState.isActorDefinedByName(name)
    }

    actorIsSubscribed(name: string) {
        const actor = this.getActor(name);
        return actor.subscribed;
    }

    getInternalState() {
        return this.internalState;
    }

    /**
     * Retrieves the actor using the given public signature key.
     *
     * The search only relies on the internal state (no microblock is fetched).
     *
     * @param publicKey The public signature key of the searched actor.
     * @returns The actor (as stored in the internal state) owning this public signature key.
     * @throws CurrentActorNotFoundError if no subscribed actor uses this public signature key.
     */
    async getActorByPublicSignatureKey(publicKey: PublicSignatureKey): Promise<ApplicationLedgerActor> {
        const actorId = await this.getActorIdByPublicSignatureKey(publicKey);
        return this.internalState.getActorById(actorId);
    }

    /**
     * Tells whether the given public signature key is registered as a subscribed actor.
     *
     * @param publicKey The public signature key to look for.
     * @returns true if a subscribed actor uses this key, false otherwise.
     */
    async isPublicSignatureKeyRegistered(publicKey: PublicSignatureKey): Promise<boolean> {
        try {
            await this.getActorIdByPublicSignatureKey(publicKey);
            return true;
        } catch (e) {
            if (e instanceof CurrentActorNotFoundError) return false;
            throw e;
        }
    }

    /**
     * Retrieves the identifier of the actor using the given public signature key.
     *
     * @param publicKey The public signature key of the searched actor.
     * @returns The identifier of the actor owning this public signature key.
     * @throws CurrentActorNotFoundError if no subscribed actor uses this public signature key.
     */
    async getActorIdByPublicSignatureKey(publicKey: PublicSignatureKey): Promise<number> {
        const logger = Logger.getLogger([ApplicationLedgerVb.name]);

        // the scheme and the hash of the public signature key of every subscribed actor are stored in the state:
        // no microblock has to be fetched to identify the actor
        const state = this.internalState;
        const searchedSchemeId = publicKey.getSignatureSchemeId();
        const searchedKeyHash = Crypto.Hashes.sha256AsBinary(await publicKey.getPublicKeyAsBytes());
        const actors = state.getAllActors();
        for (let actorId = 0; actorId < actors.length; actorId++) {
            const actor = actors[actorId];
            if (!actor.subscribed) continue;
            if (actor.signatureSchemeId !== searchedSchemeId) continue;
            if (actor.signaturePublicKeyHash === undefined) continue;
            if (!Utils.binaryIsEqual(actor.signaturePublicKeyHash, searchedKeyHash)) continue;

            logger.debug(`Matching public signature key: {actor.name} (id ${actorId})`, {actor})
            return actorId;
        }

        logger.debug('Current actor not found')
        throw new CurrentActorNotFoundError();
    }

    /**
     * Retrieves the public encryption key of an actor by its identifier.
     *
     * @param actorId The identifier of the actor.
     * @returns The public encryption key of the actor.
     */
    async getPublicEncryptionKeyByActorId(actorId: number): Promise<AbstractPublicEncryptionKey> {
        // recover the actor's public encryption key from the virtual blockchain state
        // and ensure that the public encryption key is defined
        const actor = this.internalState.getActorById(actorId);
        const actorPublicKeyEncryptionHeightDefinition = actor.pkeKeyHeight;
        const isPkeDefined =
            typeof actorPublicKeyEncryptionHeightDefinition === 'number' &&
            actorPublicKeyEncryptionHeightDefinition !== 0;
        if (isPkeDefined) {
            // search the microblock containing the actor subscription (and the public encryption key definition)
            const microBlock = await this.getMicroblock(actorPublicKeyEncryptionHeightDefinition);
            for (const section of microBlock.getAllSections()) {
                // we search a section declaring an actor subscription for a specific actor id
                if (section.type !== SectionType.APP_LEDGER_ACTOR_SUBSCRIPTION) continue;
                const isMatchingActorId = section.actorId == actorId
                if (!isMatchingActorId) continue;

                // reconstruct the public encryption key
                const rawPkePublicKey = section.pkePublicKey;
                const pkeSchemeId = section.pkeSchemeId;
                return CryptoSchemeFactory.createPublicEncryptionKey(pkeSchemeId, rawPkePublicKey);
            }
        }
        const actorName = this.getActorNameById(actorId);
        throw new ActorNotSubscribedError(actorId, actorName)
    }

    /**
     * Returns the identifier of the public key encryption scheme used by an actor, directly from the state.
     *
     * @param actorId The identifier of the actor.
     * @throws ActorNotSubscribedError if the actor has not subscribed yet.
     */
    getPublicKeyEncryptionSchemeIdForActorId(actorId: number): PublicKeyEncryptionSchemeId {
        return this.internalState.getActorPkeSchemeId(actorId);
    }

    /**
     * Returns the identifier of the signature scheme used by an actor, directly from the state.
     *
     * @param actorId The identifier of the actor.
     * @throws ActorNotSubscribedError if the actor has not subscribed yet.
     */
    getSignatureSchemeIdForActorId(actorId: number): SignatureSchemeId {
        return this.internalState.getActorSignatureSchemeId(actorId);
    }

    /**
     * Retrieves the public encryption key of an actor by its identifier.
     *
     * @param actorId The identifier of the actor.
     * @returns The public encryption key of the actor.
     */
    async getPublicSignatureKeyByActorId(actorId: number): Promise<PublicSignatureKey> {
        // recover the actor's public encryption key from the virtual blockchain state
        // and ensure that the public encryption key is defined
        const actor = this.internalState.getActorById(actorId);
        const actorPublicKeySigHeightDefinition = actor.signatureKeyHeight;
        const isSigKeyDefined =
            typeof actorPublicKeySigHeightDefinition === 'number' &&
            actorPublicKeySigHeightDefinition !== 0;
        if (isSigKeyDefined) {
            // search the microblock containing the actor subscription (and the public encryption key definition)
            const microBlock = await this.getMicroblock(actorPublicKeySigHeightDefinition);
            for (const section of microBlock.getAllSections()) {
                // we search a section declaring an actor subscription for a specific actor id
                if (section.type !== SectionType.APP_LEDGER_ACTOR_SUBSCRIPTION) continue;
                const isMatchingActorId = section.actorId == actorId
                if (!isMatchingActorId) continue;

                // reconstruct the public signature key
                const rawSigKey = section.signaturePublicKey;
                const schemeId = section.signatureSchemeId;
                return CryptoSchemeFactory.createPublicSignatureKey(schemeId, rawSigKey);
            }
        }
        throw new ProtocolError(`Actor ${actorId} has not subscribed to a public signature key.`)
    }

    /**
     * Retrieves an existing shared key between two peers, or undefined.
     */
    async getExistingSharedKey(hostId: number, guestId: number): Promise<Uint8Array | undefined> {
        // search the guest actor associated with the provided guest id
        const guestActor = this.internalState.getActorById(guestId);

        // we search in the state the height of the microblock where the (encrypted) shared key is declared
        const sharedSecretFromState = guestActor.sharedSecrets.find(
            (object) => object.peerActorId == hostId
        );

        // if no shared secret is defined, then return undefined
        if (sharedSecretFromState === undefined) {
            return undefined;
        }

        // search the section declaring the (encrypted) shared key in the microblock specified in the state.
        const microBlock = await this.getMicroblock(sharedSecretFromState.height);
        for (const section of microBlock.getAllSections()) {
            if (section.type !== SectionType.APP_LEDGER_SHARED_SECRET) continue;
            if (section.hostId !== hostId || section.guestId !== guestId) continue;
            return section.encryptedSharedKey;
        }

        // At this step, there is a shared secret section in the vb declaring
        // a shared secret between guest and host but no shared key is included in the section: very very bad!
        throw new NoSharedSecretError(guestId, hostId);
    }

    getChannelIdByChannelName(channelName: string) {
        return this.internalState.getChannelIdFromChannelName(channelName)
    }

    private getActorNameById(actorId: number) {
        const actor = this.internalState.getActorById(actorId);
        return actor.name;
    }

    getChannelNameById(channelId: number) {
        const channel = this.internalState.getChannelFromChannelId(channelId);
        return channel.name;
    }

    getActorIdFromActorName(name: string) {
        return this.internalState.getActorIdByName(name);
    }

    getActor(name: string) {
        return this.internalState.getActorByName(name);
    }

    getAllActors() {
        return this.internalState.getAllActors();
    }

    getAllChannels() {
        return this.internalState.getAllChannels();
    }

    async getOrganizationId(): Promise<Hash> {
        const applicationId = this.getApplicationId();
        const applicationVb = await this.provider.loadApplicationVirtualBlockchain(applicationId);
        const orgId = applicationVb.getOrganizationId();
        return orgId;
    }

    /**
     * Retrieves the application ID from the current state.
     *
     * @return {Hash} The application ID.
     */
    getApplicationId(): Hash {
        return this.internalState.getApplicationId();
    }

    /**
     * Retrieves the total number of channels currently available.
     *
     * @return {number} The number of channels.
     */
    getNumberOfChannels(): number {
        return this.internalState.getNumberOfChannels();
    }

    /**
     * Retrieves a channel object by its unique identifier.
     *
     * @param {number} channelId - The unique identifier of the channel
     */
    getChannelById(channelId: number) {
        return this.internalState.getChannelFromChannelId(channelId);
    }

    /**
     * Retrieves the total number of actors currently present in the state.
     *
     * @return {number} The number of actors.
     */
    getNumberOfActors(): number {
        return this.internalState.getNumberOfActors()
    }

    private async getMicroblockMerkleRecord(height: number, hostIdentity?: IApplicationLedgerActorIdentity) {
        const microblock = await this.getMicroblock(height);
        const listOfChannels: { channelId: number, isPublic: boolean, merkleRootHash: Uint8Array, data: Uint8Array }[] = [];

        // we load the public channels that should be always accessible
        for (const section of microblock.getAllSections()) {
            if (section.type !== SectionType.APP_LEDGER_PUBLIC_CHANNEL_DATA) continue;
            const {channelId, merkleRootHash, data} = section;
            listOfChannels.push({
                channelId: channelId,
                isPublic: true,
                merkleRootHash: merkleRootHash,
                data: data
            });
        }

        // we now load private channels that might be protected (encrypted)
        const logger = Logger.getLogger([ApplicationLedgerVb.name]);
        if ( hostIdentity !== undefined ) {
            const hostPublicSignatureKey = await hostIdentity.getActorPublicSignatureKey();

            // we attempt to identify the current actor
            let currentActorId: number | undefined;
            try {
                currentActorId = await this.getActorIdByPublicSignatureKey(hostPublicSignatureKey)
            } catch (e) {
                if (e instanceof CurrentActorNotFoundError) {
                    // This case occurs when the current actor is not found in the application ledger
                    // which happen when an external actor attempts to read the content of the application ledger.
                    const logger = Logger.getLogger([ApplicationLedgerVb.name]);
                    logger.debug("Unabled to recover private channels: {e}", {e})
                } else {
                    throw e;
                }
            }

            // if the current actor is found, then we attempt to decrypt the private channels
            if (typeof currentActorId === 'number') {
                for (const [sectionIndex, section] of microblock.getAllSections().entries()) {
                    // we only focus on private channel data sections
                    if (section.type !== SectionType.APP_LEDGER_PRIVATE_CHANNEL_DATA) continue;
                    const {channelId, encryptedData, merkleRootHash} = section;
                    try {
                        const channelKey = await this.getChannelKey(currentActorId, channelId, hostIdentity);
                        const {schemeId, key, nonce} = this.deriveChannelSectionKeyMaterial(channelKey, height, channelId, sectionIndex);
                        const data = decryptChannelData(schemeId, key, nonce, encryptedData);

                        logger.debug(`Allowed to access private channel {channelName} (channel id={channelId})`, () => ({
                            channelName: this.getChannelNameById(channelId),
                            channelId
                        }))

                        listOfChannels.push({
                            channelId: channelId,
                            isPublic: false,
                            merkleRootHash: merkleRootHash,
                            data: data
                        });
                    } catch (e) {
                        if (e instanceof DecryptionError || e instanceof ActorNotInvitedError) {
                            logger.debug(`Access to private channel {channelName} forbidden (channel id={channelId}): {e}`, () => ({
                                e,
                                channelName: this.getChannelNameById(channelId),
                                channelId
                            }))
                        } else {
                            throw e;
                        }
                    }
                }
            }
        } else {
            logger.warn("No private channel loaded: no private decryption key provided.")
        }

        // import the channels to an OnChainRecord, then export a MerkleRecord
        const onChainRecord = new OnChainRecord();
        for (const channel of listOfChannels) {
            onChainRecord.addOnChainData(channel.channelId, channel.isPublic, channel.merkleRootHash, channel.data);
        }
        const merkleRecord = onChainRecord.toMerkleRecord(false);
        return merkleRecord;
    }

    /**
     * Derives the key and nonce encrypting a private channel data section, for the encryption scheme
     * of the channel. The section is identified by the height of its microblock and by its index in
     * the microblock, so that two sections never share a key.
     *
     * The nonce is only derived for schemes whose nonce is `derived`; for the schemes whose nonce is
     * `embedded` in the ciphertext, it is generated at encryption time and left undefined here.
     *
     * @throws NotSupportedChannelSectionKeyDerivationError if the section key derivation is not supported.
     * @throws NotSupportedChannelEncryptionSchemeError if the encryption scheme is not supported.
     */
    deriveChannelSectionKeyMaterial(channelKey: Uint8Array, height: number, channelId: number, sectionIndex: number): {
        schemeId: ChannelEncryptionSchemeId,
        key: Uint8Array,
        nonce: Uint8Array | undefined
    } {
        const scheme = this.getChannelEncryptionScheme(channelId);
        const sectionKeyDerivationId = this.getChannelSectionKeyDerivationId(channelId);
        switch (sectionKeyDerivationId) {
            case ChannelSectionKeyDerivationId.HKDF_SHA256_V1:
                return {
                    schemeId: scheme.schemeId,
                    key: this.deriveChannelSectionMaterialHkdfSha256V1(channelKey, "KEY", scheme, height, channelId, sectionIndex, scheme.keyLength),
                    nonce: scheme.nonceSource === "derived"
                        ? this.deriveChannelSectionMaterialHkdfSha256V1(channelKey, "NONCE", scheme, height, channelId, sectionIndex, scheme.nonceLength)
                        : undefined,
                };
        }
    }

    /**
     * Returns the channel key derivation of a channel, as defined in the state.
     *
     * @throws NotSupportedChannelKeyDerivationError if the derivation is not supported.
     */
    private getChannelKeyDerivationId(channelId: number): ChannelKeyDerivationId {
        const keyDerivationId = this.internalState.getChannelKeyDerivationId(channelId);
        if (!isSupportedChannelKeyDerivationId(keyDerivationId)) {
            throw new NotSupportedChannelKeyDerivationError(keyDerivationId);
        }
        return keyDerivationId;
    }

    /**
     * Returns the section key derivation of a channel, as defined in the state.
     *
     * @throws NotSupportedChannelSectionKeyDerivationError if the derivation is not supported.
     */
    private getChannelSectionKeyDerivationId(channelId: number): ChannelSectionKeyDerivationId {
        const keyDerivationId = this.internalState.getChannelSectionKeyDerivationId(channelId);
        if (!isSupportedChannelSectionKeyDerivationId(keyDerivationId)) {
            throw new NotSupportedChannelSectionKeyDerivationError(keyDerivationId);
        }
        return keyDerivationId;
    }

    /**
     * Returns the encryption scheme of a channel, as defined in the state.
     *
     * @throws NotSupportedChannelEncryptionSchemeError if the scheme is not supported.
     */
    private getChannelEncryptionScheme(channelId: number): ChannelEncryptionSchemeDescriptor {
        const encryptionSchemeId = this.internalState.getChannelEncryptionSchemeId(channelId);
        if (!isChannelEncryptionScheme(encryptionSchemeId)) {
            throw new NotSupportedChannelEncryptionSchemeError(encryptionSchemeId);
        }
        return getChannelEncryptionScheme(encryptionSchemeId);
    }

    /**
     * HKDF-SHA-256 section key derivation, version 1.
     *
     * `info = LP("CARMENTIS-CHANNEL-SECTION-V1") ‖ LP(usage) ‖ LP(scheme label) ‖ LP(u48(height)) ‖ LP(u48(channelId)) ‖ LP(u48(sectionIndex))`,
     * where LP is the 4-byte big-endian length prefix. The scheme label gives each encryption scheme its own key.
     * The salt is empty since the channel key has full entropy.
     */
    private deriveChannelSectionMaterialHkdfSha256V1(
        channelKey: Uint8Array,
        usage: "KEY" | "NONCE",
        scheme: ChannelEncryptionSchemeDescriptor,
        height: number,
        channelId: number,
        sectionIndex: number,
        length: number,
    ): Uint8Array {
        const encoder = new TextEncoder();
        const info = lengthPrefixedConcat(
            encoder.encode("CARMENTIS-CHANNEL-SECTION-V1"),
            encoder.encode(usage),
            encoder.encode(scheme.label),
            new Uint8Array(Utils.intToByteArray(height, 6)),
            new Uint8Array(Utils.intToByteArray(channelId, 6)),
            new Uint8Array(Utils.intToByteArray(sectionIndex, 6)),
        );
        return new HKDF().deriveKeyNoSalt(channelKey, info, length);
    }

    /**
     *
     * @param actorId
     * @param channelId
     *
     * @param identity
     * @throws ActorNotInvitedError Occurs when no invitation of the actor has been found.
     * @throws NoSharedSecretError Occurs when no shared secret key has been found.
     * @throws DecryptionError Occurs when one of the encrypted channel key or encrypted shared key cannot be decrypted.
     */
    async getChannelKey(
        actorId: number,
        channelId: number,
        identity: IApplicationLedgerActorIdentity
    ) {
        // defensive programming
        Assertion.assert(Number.isInteger(actorId), 'Expected actor id with type number')
        Assertion.assert(Number.isInteger(channelId), `Expected channel id of type number: got ${typeof channelId}`)


        // if the actor id is the creator of the channel, then we have to derive the channel key locally...
        const state = this.internalState;
        const creatorId = state.getChannelCreatorIdFromChannelId(channelId);
        if (creatorId === actorId) {
            const usedSeed = await identity.getChannelKeysDerivationSeed();
            const channelKey = await this.deriveChannelKey(
                usedSeed,
                channelId
            );
            return channelKey;
        }

        // ... otherwise we have to obtain the (encryption of the) channel key from an invitation section
        const actorPrivateDecryptionKey = await identity.getActorPrivateDecryptionKey();
        const channelKey = await this.getChannelKeyFromInvitation(actorId, channelId, actorPrivateDecryptionKey);
        return channelKey;
    }

    /**
     * Returns a channel key derived directly from the private seed of the current actor.
     * @param seed
     * @param channelId
     */
    async deriveChannelKey(seed: Uint8Array, channelId: number) {
        const keyDerivationId = this.getChannelKeyDerivationId(channelId);
        switch (keyDerivationId) {
            case ChannelKeyDerivationId.HKDF_SHA256_V1:
                return this.deriveChannelKeyHkdfSha256V1(seed, channelId);
        }
    }

    private async deriveChannelKeyHkdfSha256V1(seed: Uint8Array, channelId: number) {
        const genesisSeed = await this.getGenesisSeed();
        const encoder = new TextEncoder;
        const info = Utils.binaryFrom(
            encoder.encode("CHANNEL_KEY"),
            encoder.encode("GENESIS_SEED"),
            genesisSeed.toBytes(),
            encoder.encode("CHANNEL_ID"),
            new Uint8Array(Utils.intToByteArray(channelId, 6))
        );
        const hkdf = new HKDF();
        const key = hkdf.deriveKeyNoSalt(seed, info, 32);
        return key;
    }

    /**
     * Returns a channel key from an invitation obtained directly from a microblock.
     *
     * An invitation contains, in particular, contains the encryption of a channel key that should be decrypted
     * by a shared key, encrypted using the public key of the actor id.
     *
     * @param actorId
     * @param channelId
     * @param decryptor
     * @private
     *
     * @throws ActorNotInvitedError Occurs when no invitation of the actor has been found.
     * @throws NoSharedSecretError Occurs when no shared secret key has been found.
     * @throws DecryptionError Occurs when one of the encrypted channel key or encrypted shared key cannot be decrypted.
     */
    private async getChannelKeyFromInvitation(
        actorId: number,
        channelId: number,
        decryptor: IDecryptor
    ) {
        // defensive programming
        Assertion.assert(Number.isInteger(actorId), 'Expected actor id with type number')
        Assertion.assert(Number.isInteger(channelId), `Expected channel id of type number: got ${typeof channelId}`)

        // look for an invitation of actorId to channelId and extract the encrypted channel key
        const actor = this.internalState.getActorById(actorId);
        const actorOnChannelInvitation = actor.invitations.find(
            (invitation) => invitation.channelId == channelId
        );

        // if there is no invitation, then the actor is not allowed, easy
        if (!actorOnChannelInvitation) {
            const actor = this.internalState.getActorById(actorId);
            const actorName = actor.name;
            const channel = this.internalState.getChannelFromChannelId(channelId);
            const channelName = channel.name;
            throw new ActorNotInvitedError(actorName, channelName);
        }

        // we search for the channel invitation
        const invitationMicroblock = await this.getMicroblock(actorOnChannelInvitation.height);
        let invitationSection: ApplicationLedgerChannelInvitationSection | undefined;
        for (const section of invitationMicroblock.getAllSections()) {
            if (section.type !== SectionType.APP_LEDGER_CHANNEL_INVITATION) continue;
            if (section.guestId !== actorId || section.channelId !== channelId) continue;
            invitationSection = section;
        }
        // raise an error if the actor is not invited to the channel
        if (invitationSection === undefined) throw new ActorNotInvitedError(actorId, channelId);
        const encryptedChannelKey = invitationSection.encryptedChannelKey;
        return await decryptor.decrypt(encryptedChannelKey);
    }

    /**
     * Exports a proof containing intermediate representations for all microblocks up to the current height of the virtual blockchain.
     *
     * @param {Object} customInfo - Custom information to include in the proof.
     * @param hostIdentity
     * @param {string} customInfo.author - The author of the proof file.
     * @param {Array<number>} [heights] - The heights of the microblocks to include in the proof. Defaults to all of them.
     * @return {Promise<Object>} A promise that resolves to an object containing metadata and the exported proof data.
     * @return {Object} return.info - Metadata about the proof.
     * @return {string} return.info.title - A title describing the proof file.
     * @return {string} return.info.date - The date the proof was created, in ISO format.
     * @return {string} return.info.author - The author of the proof file.
     * @return {string} return.info.virtualBlockchainIdentifier - The identifier of the virtual blockchain.
     * @return {Array<Object>} return.proofs - An array of exported proof data for each microblock.
     * @return {number} return.proofs[].height - The height of the microblock.
     * @return {Object} return.proofs[].data - The proof data for the corresponding microblock.
     */
    async exportProof(
        customInfo: { author: string },
        hostIdentity: IApplicationLedgerActorIdentity,
        heights?: number[],
    ): Promise<WrappedAppLedgerProof> {
        const appLedgerProofVB = new AppLedgerProofVB();
        appLedgerProofVB.setIdentifier(this.getIdentifier().encode());
        const currentHeight = this.getHeight();
        const heightList = heights ?? [...Array(currentHeight)].map((_, ndx) => ndx + 1);

        for (const height of heightList) {
            const proofChannels = await this.getProofChannels(hostIdentity, height);
            appLedgerProofVB.addMicroblock(height, proofChannels);
        }
        const chainId = await this.provider.getChainId();
        const appLedgerProof = AppLedgerProofWrapper.createEmptyProof(chainId);
        appLedgerProof.setAuthor(customInfo.author);
        appLedgerProof.addVirtualBlockchain(appLedgerProofVB);

        return appLedgerProof.getObject();
    }

    /**
     * Exports an AppLedgerProof with a single VB and a single microblock, which is what the resolver needs to do.
     */
    async exportMicroblockProof(
        hostIdentity: IApplicationLedgerActorIdentity,
        height: number,
    ): Promise<AppLedgerProof> {
        const appLedgerProofVB = new AppLedgerProofVB();
        appLedgerProofVB.setIdentifier(this.getIdentifier().encode());

        const proofChannels = await this.getProofChannels(hostIdentity, height);
        appLedgerProofVB.addMicroblock(height, proofChannels);

        return { virtualBlockchains: [ appLedgerProofVB.toObject() ] };
    }

    private async getProofChannels(
        hostIdentity: IApplicationLedgerActorIdentity,
        height: number,
    ): Promise<ProofChannel[]> {
        const merkleRecord = await this.getMicroblockMerkleRecord(height, hostIdentity);
        const proofRecord = ProofRecord.fromMerkleRecord(merkleRecord);
        const proofChannels = proofRecord.toProofChannels();
        return proofChannels;
    }

    /**
     * @param proofObject
     * @param hostPrivateSignatureKey
     * @param hostPrivateDecryptionKey
     * @throws ProofVerificationFailedError Occurs when the provided proof is not verified.
     */
    async importProof(
        proofWrapper: WrappedAppLedgerProof,
    ): Promise<ImportedProof[]> {
        const data: ImportedProof[] = [];
        const appLedgerProof = AppLedgerProofWrapper.fromObject(proofWrapper);
        const proofVirtualBlockchain = appLedgerProof.getSingleVirtualBlockchainOrFail();
        const proofMicroblocks = proofVirtualBlockchain.getMicroblocks();

        for (const proofMicroblock of proofMicroblocks) {
            const {data: mbProofData, undisclosedChannelIds} = await this.importMicroblockProof(proofMicroblock);

            data.push({
                height: proofMicroblock.height,
                data: mbProofData,
                undisclosedChannelIds,
            });
        }

        return data;
    }

    /**
     * Verifies the proof of a single microblock against the chain.
     *
     * A proof may disclose only some of the channels of the microblock (for instance, the exporter cannot include
     * the private channels it cannot decrypt). Every channel of the proof must exist in the microblock with the same
     * type (public or private) and the same Merkle root hash; the channels of the microblock that are absent from
     * the proof are reported as undisclosed.
     *
     * @throws InvalidProofError if the proof contains a channel that is not in the microblock, a channel whose type
     * differs from the chain, a duplicated channel or a duplicated field.
     * @throws ProofVerificationFailedError if the Merkle root hash of a channel differs from the chain.
     */
    async importMicroblockProof(proofMicroblock: ProofMicroblock): Promise<{ data: JsonData, undisclosedChannelIds: number[] }> {
        // index the channel data sections of the on-chain microblock
        const height = proofMicroblock.height;
        const onChainMicroblock = await this.getMicroblock(height);
        const onChainChannels = new Map<number, { isPublic: boolean, merkleRootHash: Uint8Array }>();
        for (const section of onChainMicroblock.getAllSections()) {
            if (
                section.type !== SectionType.APP_LEDGER_PUBLIC_CHANNEL_DATA &&
                section.type !== SectionType.APP_LEDGER_PRIVATE_CHANNEL_DATA
            ) continue;
            const {channelId, merkleRootHash} = section;
            if (onChainChannels.has(channelId)) {
                // the expected Merkle root hash would be ambiguous
                throw new InvalidProofError(`channel ${channelId} has several data sections in the microblock at height ${height}`);
            }
            onChainChannels.set(channelId, {
                isPublic: section.type === SectionType.APP_LEDGER_PUBLIC_CHANNEL_DATA,
                merkleRootHash,
            });
        }

        // verify each channel disclosed by the proof against the chain
        const proofRecord = ProofRecord.fromProofChannels(proofMicroblock.channels);
        for (const channelId of proofRecord.getChannelIds()) {
            const onChainChannel = onChainChannels.get(channelId);
            if (onChainChannel === undefined) {
                throw new InvalidProofError(`channel ${channelId} is not in the microblock at height ${height}`);
            }
            if (proofRecord.isPublicChannel(channelId) !== onChainChannel.isPublic) {
                const expectedType = onChainChannel.isPublic ? 'public' : 'private';
                throw new InvalidProofError(`channel ${channelId} is ${expectedType} in the microblock at height ${height}`);
            }
            const computedMerkleRootHash = proofRecord.getRootHashAsBinary(channelId);
            if (!Utils.binaryIsEqual(onChainChannel.merkleRootHash, computedMerkleRootHash)) {
                const computedHash = Utils.binaryToHexa(computedMerkleRootHash);
                const onChainHash = Utils.binaryToHexa(onChainChannel.merkleRootHash);
                throw new ProofVerificationFailedError(channelId, computedHash, onChainHash);
            }
        }

        // the channels of the microblock that are absent from the proof are not disclosed
        const disclosedChannelIds = new Set(proofRecord.getChannelIds());
        const undisclosedChannelIds = [...onChainChannels.keys()]
            .filter(channelId => !disclosedChannelIds.has(channelId))
            .sort((a, b) => a - b);

        return {data: proofRecord.toJson(), undisclosedChannelIds};
    }

    /**
     * Retrieves a record by fetching the microblock intermediate representation
     * and exporting it to JSON.
     *
     * @param {Height} height - The height at which the record is to be fetched.
     * @param hostPrivateSignatureKey
     * @param {AbstractPrivateDecryptionKey} [hostPrivateDecryptionKey] - Optional private decryption key for the host.
     * @return {Promise<T>} A promise that resolves with the exported record in JSON format.
     */
    async getRecord(
        height: Height,
        hostIdentity?: IApplicationLedgerActorIdentity
    ): Promise<JsonData> {
        const merkleRecord = await this.getMicroblockMerkleRecord(height, hostIdentity);
        const proofRecord = ProofRecord.fromMerkleRecord(merkleRecord);
        return proofRecord.toJson();
    }

    async isActorInChannel(channelId: number, actorId: number) {
        // the creator of a channel derives the channel key locally: no invitation is needed
        if (this.internalState.getChannelCreatorIdFromChannelId(channelId) === actorId) return true;

        const actor = this.internalState.getActorById(actorId);
        return actor.invitations.some(invitation => invitation.channelId == channelId);
    }
}
