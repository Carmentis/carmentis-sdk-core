import {Utils} from '../../src/utils/utils';
import {Record} from "../../src/records/Record";
import {RecordByChannels} from "../../src/records/RecordByChannels";
import {MerkleRecord} from "../../src/records/MerkleRecord";
import {ProofRecord} from "../../src/records/ProofRecord";
import {OnChainRecord} from "../../src/records/OnChainRecord";
import {AppLedgerProofVB} from "../../src/proofs/AppLedgerProofVB";
import {AppLedgerProofWrapper} from "../../src/proofs/AppLedgerProofWrapper";
import { describe, it, expect } from 'vitest'
import {InvalidProofError} from "../../src/errors/carmentis-error";

const initialJson0 = {
    "publicField": "This is public",
    "array0": [ { "thisIsARepeatedKey": 0 }, { "thisIsARepeatedKey": 1 }, { "thisIsARepeatedKey": 2 } ],
    "array1": [ "thisIsARepeatedValue", "thisIsARepeatedValue", "thisIsARepeatedValue" ],
    "firstname": "John",
    "lastname": "Doo",
    "email": "john.doe@gmail.com",
    "null": null,
    "object": {
        "foo": 123,
        "bar": [ 456, "hello" ],
        "emptyArray": [],
        "emptyObject": {},
    }
};

const finalJson0 = {
    "array0": [ {"thisIsARepeatedKey": 0 }, { "thisIsARepeatedKey": 1 }, { "thisIsARepeatedKey": 2 } ],
    "array1": [ "thisIsARepeatedValue", "thisIsARepeatedValue", "thisIsARepeatedValue" ],
    "email": "j***@g***",
    "null": null,
    "object":{
        "foo": 123,
        "bar": [ null, "CB835593E4FA3633CC971FCBD1EB080CA322258220548EB7087BEAF8EF6D7FF4" ],
        "emptyArray": [],
        "emptyObject": {},
    },
    "publicField": "This is public"
};

const initialJson1 = {
    "nonEmptyArray": [ 123 ],
    "emptyArray": [],
    "nonEmptyObject": { foo: 123 },
    "emptyObject": {},
};

describe('Record', () => {
    it('Testing low-level methods of record classes', async () => {
        // build a Record from a primitive type
        const jsonObject0 = 12345;
        const record0 = Record.fromObject(jsonObject0);

        // build a Record with a hashable field and a maskable field
        const record1 = Record.fromObject(initialJson0);
        record1.setChannel("this.*", 1);
        record1.setChannel("this.publicField", 2);
        record1.setChannelAsPublic(2);
        record1.setAsHashable("this.object.bar[1]");
        record1.setMaskByRegex("this.email", /^(.)(.*)(@.)(.*)$/, '$1***$3***');

        // build a RecordByChannels from this Record
        const recordByChannels1 = RecordByChannels.fromRecord(record1);

        // build a MerkleRecord from this RecordByChannels
        const merkleRecord = MerkleRecord.fromRecordByChannels(recordByChannels1);

        // build an OnChainRecord from this MerkleRecord
        const onChainRecord = OnChainRecord.fromMerkleRecord(merkleRecord);
        const onChainData = onChainRecord.getOnChainData(1);
        const onChainRootHashAsHex = Utils.binaryToHexa(onChainData.merkleRootHash);
        expect(onChainRootHashAsHex).not.toEqual("0".repeat(64));
        // public channels also have a Merkle tree: their root hash is not null and can be recomputed
        const onChainPublicData = onChainRecord.getOnChainData(2);
        const onChainPublicRootHashAsHex = Utils.binaryToHexa(onChainPublicData.merkleRootHash);
        expect(onChainPublicData.isPublic).toBe(true);
        expect(onChainPublicRootHashAsHex).not.toEqual("0".repeat(64));
        const rebuiltPublicOnChainRecord = new OnChainRecord;
        rebuiltPublicOnChainRecord.addOnChainData(2, true, onChainPublicData.merkleRootHash, onChainPublicData.data);
        const rebuiltPublicMerkleRecord = rebuiltPublicOnChainRecord.toMerkleRecord(true);
        expect(Utils.binaryToHexa(rebuiltPublicMerkleRecord.getChannelRootHash(2))).toEqual(onChainPublicRootHashAsHex);

        // rebuild a MerkleRecord from the on-chain data
        // and then a ProofRecord from this MerkleRecord
        const rebuiltOnChainRecord = new OnChainRecord;
        rebuiltOnChainRecord.addOnChainData(1, onChainData.isPublic, onChainData.merkleRootHash, onChainData.data);
        const rebuiltMerkleRecord = rebuiltOnChainRecord.toMerkleRecord();
        const rebuiltProofRecord = ProofRecord.fromMerkleRecord(rebuiltMerkleRecord);
        const rebuiltProofRootHashAsHex = rebuiltProofRecord.getRootHashAsHexString(1);
        expect(rebuiltProofRootHashAsHex).toEqual(onChainRootHashAsHex);

        // build a 1st proof from the Merkle record
        // remove 'firstname', set 'object.bar[1]' as hashed and 'email' as masked
        const proofRecord0 = ProofRecord.fromMerkleRecord(merkleRecord);
        proofRecord0.removeField([ "firstname" ]);
        proofRecord0.setFieldToHashed([ "object", "bar", 1 ]);
        proofRecord0.setFieldToMasked([ "email" ]);
        const proofRootHashAsHex0 = proofRecord0.getRootHashAsHexString(1);
        expect(proofRootHashAsHex0).toEqual(onChainRootHashAsHex);
        const proofChannels0 = proofRecord0.toProofChannels();

        // build an AppLedgerProofWrapper from proofChannels0 and export it to an object
        // then attempt to build a new AppLedgerProofWrapper with and without an expected error
        const appLedgerProofVB = new AppLedgerProofVB();
        appLedgerProofVB.setIdentifier(Utils.binaryToHexa(Utils.getNullHash()));
        appLedgerProofVB.addMicroblock(1, proofChannels0);
        const appLedgerProof = AppLedgerProofWrapper.createEmptyProof("cmts:devnet");
        appLedgerProof.addVirtualBlockchain(appLedgerProofVB);
        appLedgerProof.sign();
        const appLedgerProofObject = appLedgerProof.getObject();
        console.log(JSON.stringify(appLedgerProofObject, null, 2));
        expect(() => AppLedgerProofWrapper.fromObject(appLedgerProofObject)).not.toThrow();
        delete (appLedgerProofObject as any).info.author;
        expect(() => AppLedgerProofWrapper.fromObject(appLedgerProofObject)).toThrow();

        // build a 2nd proof from the 1st proof
        const proofRecord1 = ProofRecord.fromProofChannels(proofChannels0);
        const proofRootHashAsHex1 = proofRecord1.getRootHashAsHexString(1);
        expect(proofRootHashAsHex1).toEqual(onChainRootHashAsHex);

        // remove 'lastname'
        proofRecord1.removeField([ "lastname" ]);
        const proofChannels1 = proofRecord1.toProofChannels();

        // build a 3rd proof from the 2nd proof
        const proofRecord2 = ProofRecord.fromProofChannels(proofChannels1);
        const proofRootHashAsHex2 = proofRecord2.getRootHashAsHexString(1);
        expect(proofRootHashAsHex2).toEqual(onChainRootHashAsHex);

        // build a 4th proof from the 2nd proof
        // remove 'object.bar[0]'
        const proofRecord3 = ProofRecord.fromProofChannels(proofChannels1);
        proofRecord3.removeField([ "object", "bar", 0 ]);
        const proofRootHashAsHex3 = proofRecord3.getRootHashAsHexString(1);
        expect(proofRootHashAsHex3).toEqual(onChainRootHashAsHex);
        const recoveredFinalJson = proofRecord3.toJson();
        expect(JSON.stringify(recoveredFinalJson)).toEqual(JSON.stringify(finalJson0));
    });
    it('Testing empty arrays/objects', async () => {
        const record = Record.fromObject(initialJson1);
        record.setChannel("this.*", 1);
        const recordByChannels = RecordByChannels.fromRecord(record);
        const merkleRecord = MerkleRecord.fromRecordByChannels(recordByChannels);
        const onChainRecord = OnChainRecord.fromMerkleRecord(merkleRecord);
        const onChainData = onChainRecord.getOnChainData(1);
        const onChainRootHashAsHex = Utils.binaryToHexa(onChainData.merkleRootHash);
        const rebuiltOnChainRecord = new OnChainRecord;
        rebuiltOnChainRecord.addOnChainData(1, onChainData.isPublic, onChainData.merkleRootHash, onChainData.data);
        const rebuiltMerkleRecord = rebuiltOnChainRecord.toMerkleRecord();
        const rebuiltProofRecord = ProofRecord.fromMerkleRecord(rebuiltMerkleRecord);
        const rebuiltProofRootHashAsHex = rebuiltProofRecord.getRootHashAsHexString(1);
        expect(rebuiltProofRootHashAsHex).toEqual(onChainRootHashAsHex);
    });

    describe('public channels', () => {
        const publicJson = {
            "title": "Public report",
            "year": 2026,
            "approved": true,
            "tags": [ "a", "b" ],
        };

        const buildPublicRecord = () => {
            const record = Record.fromObject(publicJson);
            record.setChannel("this.*", 3);
            record.setChannelAsPublic(3);
            const merkleRecord = MerkleRecord.fromRecordByChannels(RecordByChannels.fromRecord(record));
            const onChainData = OnChainRecord.fromMerkleRecord(merkleRecord).getOnChainData(3);
            return {merkleRecord, onChainData, rootHashAsHex: Utils.binaryToHexa(onChainData.merkleRootHash)};
        };

        it('computes a deterministic root hash for a public channel', () => {
            const first = buildPublicRecord();
            const second = buildPublicRecord();
            expect(first.rootHashAsHex).not.toEqual("0".repeat(64));
            expect(second.rootHashAsHex).toEqual(first.rootHashAsHex);
        });

        it('detects an on-chain public root hash that does not match the data', () => {
            const {onChainData} = buildPublicRecord();
            const onChainRecord = new OnChainRecord;
            onChainRecord.addOnChainData(3, true, new Uint8Array(32).fill(0xAA), onChainData.data);
            expect(() => onChainRecord.toMerkleRecord(true)).toThrow(/public channel 3/);
        });

        it('keeps the root hash of a public proof with omitted fields', () => {
            const {merkleRecord, rootHashAsHex} = buildPublicRecord();
            const proofRecord = ProofRecord.fromMerkleRecord(merkleRecord);
            expect(proofRecord.getRootHashAsHexString(3)).toEqual(rootHashAsHex);
            proofRecord.removeField([ "year" ]);
            proofRecord.removeField([ "tags", 0 ]);
            const proofChannels = proofRecord.toProofChannels();
            expect(proofChannels[0].isPublic).toBe(true);
            expect(proofChannels[0].witnesses.length).toBeGreaterThan(0);

            const rebuilt = ProofRecord.fromProofChannels(proofChannels);
            expect(rebuilt.getRootHashAsHexString(3)).toEqual(rootHashAsHex);
            // a removed array element leaves a hole, serialized as null (same behaviour as private channels)
            expect(JSON.stringify(rebuilt.toJson())).toEqual(JSON.stringify({ "title": "Public report", "approved": true, "tags": [ null, "b" ] }));
        });

        it('rejects proof channels defining the same field', () => {
            const {merkleRecord} = buildPublicRecord();
            const proofChannels = ProofRecord.fromMerkleRecord(merkleRecord).toProofChannels();
            const copy = {...proofChannels[0], id: 4};
            expect(() => ProofRecord.fromProofChannels([...proofChannels, copy])).toThrow(InvalidProofError);
        });

        it('changes the root hash when a public field of a proof is modified', () => {
            const {merkleRecord, rootHashAsHex} = buildPublicRecord();
            const proofChannels = ProofRecord.fromMerkleRecord(merkleRecord).toProofChannels();
            const titleField = proofChannels[0].fields.find(field => JSON.stringify(field.path) === '["title"]') as any;
            titleField.value = "Forged report";
            expect(ProofRecord.fromProofChannels(proofChannels).getRootHashAsHexString(3)).not.toEqual(rootHashAsHex);
        });
    });
})
