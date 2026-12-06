import { Schema } from "effect";

import * as Snowflake from "#model/snowflake";

export const InteractionId = Snowflake.fromString.pipe(Schema.brand("InteractionId"));

export type InteractionId = typeof InteractionId.Type;

export const CommandId = Snowflake.fromString.pipe(Schema.brand("CommandId"));

export type CommandId = typeof CommandId.Type;
