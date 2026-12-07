import { Option } from "effect";

import { EmbedBuilder } from "#builders";
import { type Embed, MessageBitSet, type MessageFlags } from "#model/message";

/**
 * Structural contract satisfied by `EmbedBuilder` and custom embed builder wrappers.
 */
export interface BuildableEmbed {
  readonly build: () => Embed;
}

/**
 * Embed payload or builder accepted by interaction response and followup helpers.
 */
export type EmbedInput = Embed | EmbedBuilder | BuildableEmbed;

export const resolveEmbed = (input: EmbedInput): Embed => {
  if (input instanceof EmbedBuilder) {
    return input.build();
  }

  return "build" in input ? input.build() : input;
};

export const composeFlags = (
  base: Option.Option<MessageFlags>,
  ephemeral: boolean,
  componentsV2: boolean,
): Option.Option<MessageFlags> => {
  if (Option.isNone(base) && !ephemeral && !componentsV2) {
    return Option.none();
  }

  let resolved = Option.getOrElse(base, () => new MessageBitSet({ bits: 0n }));

  if (ephemeral) {
    resolved = resolved.add("Ephemeral");
  }

  if (componentsV2) {
    resolved = resolved.add("IsComponentsV2");
  }

  return Option.some(resolved);
};

export const isTrue = (value: boolean | undefined): boolean => value === true;
