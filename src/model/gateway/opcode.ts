import { Data, HashMap, HashSet, Option } from "effect";

// https://docs.discord.com/developers/topics/opcodes-and-status-codes#gateway
export const GatewayOpcode = {
  Dispatch: 0,
  Heartbeat: 1,
  Identify: 2,
  UpdatePresence: 3,
  UpdateVoiceState: 4,
  Resume: 6,
  Reconnect: 7,
  RequestGuildMembers: 8,
  InvalidSession: 9,
  Hello: 10,
  HeartbeatAck: 11,
  RequestSoundboardSounds: 31,
  RequestChannelInfo: 43,
} as const;

export type GatewayOpcode = (typeof GatewayOpcode)[keyof typeof GatewayOpcode];

export type CloseAction = Data.TaggedEnum<{
  Resume: {};
  Reidentify: {};
  Fatal: { readonly code: number; readonly reason: string };
}>;

const CloseAction = Data.taggedEnum<CloseAction>();

const fatalCloseReasons = HashMap.fromIterable<number, string>([
  [4004, "Authentication failed"],
  [4010, "Invalid shard"],
  [4011, "Sharding required"],
  [4012, "Invalid API version"],
  [4013, "Invalid intents"],
  [4014, "Disallowed intents"],
]);

const reidentifyCloseCodes = HashSet.fromIterable([4007, 4009]);

export const classifyCloseCode = (code: number): CloseAction =>
  Option.match(HashMap.get(fatalCloseReasons, code), {
    onSome: (reason) => CloseAction.Fatal({ code, reason }),
    onNone: () =>
      HashSet.has(reidentifyCloseCodes, code) ? CloseAction.Reidentify() : CloseAction.Resume(),
  });
