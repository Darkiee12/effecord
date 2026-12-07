import { Schema } from "effect";
import { GatewayOpcode as Op } from "./opcode";

const Dispatch = Schema.Struct({
  op: Schema.Literal(Op.Dispatch),
  s: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  t: Schema.String.check(Schema.isMinLength(1)),
  d: Schema.Json,
});

const Hello = Schema.Struct({
  op: Schema.Literal(Op.Hello),
  d: Schema.Struct({ heartbeatInterval: Schema.Int.check(Schema.isGreaterThan(0)) }).pipe(
    Schema.encodeKeys({ heartbeatInterval: "heartbeat_interval" }),
  ),
});

const InvalidSession = Schema.Struct({ op: Schema.Literal(Op.InvalidSession), d: Schema.Boolean });

const Control = Schema.Struct({
  op: Schema.Literals([Op.Heartbeat, Op.HeartbeatAck, Op.Reconnect]),
});

export const GatewayFrame = Schema.Union([Dispatch, Hello, InvalidSession, Control]);

export type GatewayFrame = typeof GatewayFrame.Type;

export const GatewayFrameJson = Schema.fromJsonString(GatewayFrame);
