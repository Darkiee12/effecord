import { describe, expect, test } from "bun:test";
import { Option, Schema } from "effect";

import { Components, EmbedBuilder, MessageBuilder, isMessageBuilder } from "#builders";
import { InteractionResponse, isMultipartInteractionResponse } from "#interactions";
import { ComponentType, MessageId } from "#model/message";

const decodeMessageId = Schema.decodeUnknownSync(MessageId);

describe("MessageBuilder", () => {
  test("chains content, embeds, auto-packed buttons, select menus, flags, and files immutably", () => {
    const base = MessageBuilder.content("Hello!");

    const built = base
      .embed(EmbedBuilder.empty().title("Status").color("#5865F2"))
      .button(Components.primaryButton({ customId: "b1", label: "One" }))
      .button(Components.secondaryButton({ customId: "b2", label: "Two" }))
      .button(Components.successButton({ customId: "b3", label: "Three" }))
      .button(Components.dangerButton({ customId: "b4", label: "Four" }))
      .button(Components.primaryButton({ customId: "b5", label: "Five" }))
      .button(Components.primaryButton({ customId: "b6", label: "Six" }))
      .selectMenu(
        Components.stringSelect({
          customId: "pick",
          options: [{ label: "A", value: "a" }],
        }),
      )
      .file({ filename: "note.txt", data: "hi", contentType: "text/plain" })
      .ephemeral()
      .replyTo(decodeMessageId("123456789012345678"))
      .build();

    expect(isMessageBuilder(base)).toBe(true);
    expect(base.build().embeds).toBeUndefined();
    expect(base.build().files).toHaveLength(0);

    expect(built.content).toBe("Hello!");
    expect(built.embeds).toHaveLength(1);
    expect(built.embeds?.[0]?.title).toBe("Status");
    expect(built.components).toHaveLength(3);

    const row1 = built.components?.[0];
    const row2 = built.components?.[1];
    const row3 = built.components?.[2];

    expect(row1?.type).toBe(ComponentType.enums.ActionRow);
    expect(row2?.type).toBe(ComponentType.enums.ActionRow);
    expect(row3?.type).toBe(ComponentType.enums.ActionRow);

    if (row1?.type === ComponentType.enums.ActionRow) {
      expect(row1.components).toHaveLength(5);
    }

    if (row2?.type === ComponentType.enums.ActionRow) {
      expect(row2.components).toHaveLength(1);
    }

    if (row3?.type === ComponentType.enums.ActionRow) {
      expect(row3.components).toHaveLength(1);
    }

    expect(built.files).toHaveLength(1);
    expect(built.files[0]?.filename).toBe("note.txt");
    expect(Option.fromUndefinedOr(built.flags).pipe(Option.map((f) => f.has("Ephemeral")))).toEqual(
      Option.some(true),
    );
    expect(built.messageReference?.messageId).toBe(decodeMessageId("123456789012345678"));
  });

  test("integrates with InteractionResponse.reply, ephemeral, and update with automatic multipart", () => {
    const plain = MessageBuilder.content("Plain reply").button(
      Components.primaryButton({ customId: "ok", label: "OK" }),
    );

    const plainResp = InteractionResponse.replyMessage(plain);
    expect(isMultipartInteractionResponse(plainResp)).toBe(false);

    if (!isMultipartInteractionResponse(plainResp)) {
      expect(plainResp.type).toBe(4);
      expect(plainResp.data.content).toBe("Plain reply");
      expect(plainResp.data.components).toHaveLength(1);
    }

    const withAttachment = plain.file({ filename: "report.json", data: '{"ok":true}' });
    const multipartResp = InteractionResponse.ephemeralMessage(withAttachment);
    expect(isMultipartInteractionResponse(multipartResp)).toBe(true);

    if (isMultipartInteractionResponse(multipartResp)) {
      expect(multipartResp.files).toHaveLength(1);
      expect(multipartResp.files[0]?.filename).toBe("report.json");
      expect(multipartResp.body.type).toBe(4);

      if (multipartResp.body.type === 4) {
        expect(multipartResp.body.data.flags?.has("Ephemeral")).toBe(true);
      }
    }

    const updateResp = InteractionResponse.updateMessage(withAttachment);
    expect(isMultipartInteractionResponse(updateResp)).toBe(true);

    if (isMultipartInteractionResponse(updateResp)) {
      expect(updateResp.body.type).toBe(7);
      expect(updateResp.files).toHaveLength(1);
    }
  });

  test("preserves outbound poll payloads in toCreateMessageBody, toInteractionData, and InteractionResponse.reply", () => {
    const poll = {
      question: { text: "Ship it?" },
      answers: [{ pollMedia: { text: "Yes" } }, { pollMedia: { text: "Now" } }],
      duration: 24,
      allowMultiselect: false,
    };

    const builder = MessageBuilder.empty().poll(poll);

    expect(builder.build().poll).toEqual(poll);
    expect(builder.toCreateMessageBody()).toEqual({ poll });
    expect(builder.toInteractionData()).toEqual({ poll });

    const reply = InteractionResponse.replyMessage(builder);
    expect(isMultipartInteractionResponse(reply)).toBe(false);

    if (!isMultipartInteractionResponse(reply)) {
      expect(reply.type).toBe(4);
      expect(reply.data.poll).toEqual(poll);
    }

    const updated = InteractionResponse.updateMessage(builder.content("Updated text"));
    expect(isMultipartInteractionResponse(updated)).toBe(false);

    if (!isMultipartInteractionResponse(updated)) {
      expect(updated.type).toBe(7);
      expect(updated.data).toEqual({ content: "Updated text" });
    }
  });
});
