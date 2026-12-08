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

const ValidatorParamsSchema = val.object({
    pub_key_types: val.array(val.string()),
});

const VersionParamsSchema = val.object({
    app: val.number(),
});

const ABCIParamsSchema = val.object({
    vote_extensions_enable_height: val.number(),
});

export const ProtocolConsensusParamsSchema = val.object({
    block: BlockParamsSchema,
    evidence: EvidenceParamsSchema,
    validator: ValidatorParamsSchema,
    version: VersionParamsSchema,
    abci: ABCIParamsSchema,
});

export type ProtocolConsensusParams = val.InferOutput<typeof ProtocolConsensusParamsSchema>;
