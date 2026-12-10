import * as val from 'valibot';

const BlockParamsSchema = val.object({
    max_bytes: val.number(),
    max_gas: val.number(),
});

const EvidenceParamsSchema = val.object({
    max_age_num_blocks: val.number(),
    max_age_duration: val.object({
        seconds: val.number(),
        nanos: val.number(),
    }),
    max_bytes: val.number(),
});

const ValidatorKeyTypes = [
    'ed25519',
    'secp256k1',
    'bls12_381',
    'ml_dsa_65',
    'secp256k1eth',
] as const;

const ValidatorParamsSchema = val.object({
    pub_key_types: val.array(val.picklist(ValidatorKeyTypes)),
});

const VersionParamsSchema = val.object({
    app: val.number(),
});

const ABCIParamsSchema = val.object({
    vote_extensions_enable_height: val.number(),
});

const AuthorityParamsSchema = val.object({
    authority: val.string(),
})

export const ProtocolConsensusParamsSchema = val.object({
    block: BlockParamsSchema,
    evidence: EvidenceParamsSchema,
    validator: ValidatorParamsSchema,
    version: VersionParamsSchema,
    abci: ABCIParamsSchema,
    authority: AuthorityParamsSchema,
});

export type ProtocolConsensusParams = val.InferOutput<typeof ProtocolConsensusParamsSchema>;
