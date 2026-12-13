import { describe, expect, expectTypeOf, test } from "bun:test";
import { Effect, Result, Schema } from "effect";

import { Components, ModalBuilder, ModalValidationError } from "#builders";
import { InteractionCallbackType } from "#model/interaction";
import { TextInputStyle } from "#model/message";
import {
  CreateInteractionResponseBody,
  InteractionModalCallbackData,
} from "#rest/payloads/interactions";

describe("ModalBuilder", () => {
  test("builds V2 label-wrapped inputs, modal-only components, and legacy action rows", () => {
    const modal = ModalBuilder.make({ customId: "feedback_modal", title: "Send Feedback" })
      .textDisplay("Tell us what you think below.")
      .textInput({
        customId: "summary",
        label: "Summary",
        description: "One-line headline",
        style: TextInputStyle.enums.Short,
        placeholder: "Short summary",
        minLength: 3,
        maxLength: 80,
        required: true,
        labelId: 101,
      })
      .label({
        label: "Category",
        component: Components.stringSelect({
          customId: "category",
          options: [
            Components.selectOption({ label: "Bug", value: "bug" }),
            Components.selectOption({ label: "Feature", value: "feature" }),
          ],
        }),
      })
      .label({
        label: "Severity",
        component: Components.radioGroup({
          customId: "severity",
          options: [
            Components.radioOption({ value: "low", label: "Low" }),
            Components.radioOption({ value: "high", label: "High" }),
          ],
        }),
      })
      .actionRow({
        customId: "legacy_note",
        style: TextInputStyle.enums.Paragraph,
        required: false,
      });

    const data = modal.build();
    const response = modal.toResponse();

    expectTypeOf(data).toEqualTypeOf<InteractionModalCallbackData>();
    expect(response.type).toBe(InteractionCallbackType.enums.Modal);
    expect(response.data).toEqual(data);

    const encodedData = Schema.encodeUnknownSync(InteractionModalCallbackData)(data);

    expect(encodedData).toEqual({
      custom_id: "feedback_modal",
      title: "Send Feedback",
      components: [
        { type: 10, content: "Tell us what you think below." },
        {
          type: 18,
          id: 101,
          label: "Summary",
          description: "One-line headline",
          component: {
            type: 4,
            custom_id: "summary",
            style: 1,
            placeholder: "Short summary",
            min_length: 3,
            max_length: 80,
            required: true,
          },
        },
        {
          type: 18,
          label: "Category",
          component: {
            type: 3,
            custom_id: "category",
            options: [
              { label: "Bug", value: "bug" },
              { label: "Feature", value: "feature" },
            ],
          },
        },
        {
          type: 18,
          label: "Severity",
          component: {
            type: 21,
            custom_id: "severity",
            options: [
              { value: "low", label: "Low" },
              { value: "high", label: "High" },
            ],
          },
        },
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: "legacy_note",
              style: 2,
              required: false,
            },
          ],
        },
      ],
    });

    expect(Schema.decodeSync(InteractionModalCallbackData)(encodedData)).toEqual(data);
    expect(
      Schema.decodeSync(Schema.fromJsonString(InteractionModalCallbackData))(
        JSON.stringify(encodedData),
      ),
    ).toEqual(data);

    const encodedResponse = Schema.encodeUnknownSync(CreateInteractionResponseBody)(response);

    expect(Schema.decodeSync(CreateInteractionResponseBody)(encodedResponse)).toEqual(response);
    expect(
      Schema.decodeSync(Schema.fromJsonString(CreateInteractionResponseBody))(
        JSON.stringify(encodedResponse),
      ),
    ).toEqual(response);
  });

  test("preserves immutability when branching from a shared ModalBuilder", () => {
    const base = ModalBuilder.empty()
      .customId("shared_modal")
      .title("Shared")
      .textInput({ customId: "name", label: "Name" });

    const branchA = base.textInput({ customId: "email", label: "Email" });
    const branchB = base.clearComponents().title("Replaced").textDisplay("Only text");

    expect(base.build().components).toHaveLength(1);
    expect(branchA.build().components).toHaveLength(2);

    const builtB = branchB.build();

    expect(builtB.title).toBe("Replaced");
    expect(builtB.components).toEqual([{ type: 10, content: "Only text" }]);
  });

  test("supports pipeable combinators and Result / Effect materialization", () => {
    const built = ModalBuilder.default().pipe(
      ModalBuilder.customId("pipe_modal"),
      ModalBuilder.title("Pipe Modal"),
      ModalBuilder.textDisplay("Header"),
      ModalBuilder.label({
        label: "Agree",
        component: Components.checkbox({ customId: "agree", default: true }),
      }),
      ModalBuilder.textInput({ customId: "comment", label: "Comment" }),
      ModalBuilder.build,
    );

    expect(built.customId).toBe("pipe_modal");
    expect(built.components).toHaveLength(3);

    const responseViaPipe = ModalBuilder.make({ customId: "resp", title: "Resp" }).pipe(
      ModalBuilder.addComponents(
        Components.label({
          label: "Upload",
          component: Components.fileUpload({ customId: "files" }),
        }),
      ),
      ModalBuilder.toResponse,
    );

    expect(responseViaPipe.type).toBe(9);
    expect(responseViaPipe.data.components).toHaveLength(1);

    const result = ModalBuilder.make({ customId: "r", title: "R" })
      .textInput({ customId: "x", label: "X" })
      .toResponseResult();

    expect(Result.isSuccess(result)).toBe(true);

    const effectResponse = Effect.runSync(
      ModalBuilder.make({ customId: "e", title: "E" })
        .textInput({ customId: "y", label: "Y" })
        .toResponseEffect(),
    );

    expect(effectResponse.data.customId).toBe("e");
  });

  test("rejects missing or out-of-range fields with ModalValidationError", () => {
    const missingCustomId = ModalBuilder.empty()
      .title("No ID")
      .textInput({ customId: "a", label: "A" });

    const err = Effect.runSync(Effect.flip(missingCustomId.buildEffect()));

    expect(err).toBeInstanceOf(ModalValidationError);
    expect(err.field).toBe("customId");
    expect(() => missingCustomId.build()).toThrow(ModalValidationError);

    expect(() =>
      ModalBuilder.empty()
        .customId("")
        .title("Empty ID")
        .textInput({ customId: "a", label: "A" })
        .build(),
    ).toThrow(ModalValidationError);

    expect(() =>
      ModalBuilder.empty()
        .customId("x".repeat(101))
        .title("Long ID")
        .textInput({ customId: "a", label: "A" })
        .build(),
    ).toThrow(ModalValidationError);

    expect(() =>
      ModalBuilder.empty().customId("valid_id").textInput({ customId: "a", label: "A" }).build(),
    ).toThrow(ModalValidationError);

    expect(() =>
      ModalBuilder.empty()
        .customId("valid_id")
        .title("t".repeat(46))
        .textInput({ customId: "a", label: "A" })
        .build(),
    ).toThrow(ModalValidationError);

    const emptyModal = ModalBuilder.make({ customId: "valid_id", title: "Valid Title" });

    expect(Result.isFailure(emptyModal.buildResult())).toBe(true);
    expect(() => Effect.runSync(emptyModal.buildEffect())).toThrow(ModalValidationError);
    expect(Result.isFailure(emptyModal.toResponseResult())).toBe(true);
    expect(() => Effect.runSync(emptyModal.toResponseEffect())).toThrow(ModalValidationError);

    const sixInputs = Array.from({ length: 6 }, (_, i) =>
      Components.label({
        label: `Field ${i}`,
        component: Components.shortTextInput({ customId: `f${i}` }),
      }),
    );

    expect(() =>
      ModalBuilder.make({ customId: "valid_id", title: "Valid Title" })
        .addComponents(sixInputs)
        .build(),
    ).toThrow(ModalValidationError);
  });

  test("enforces compile-time non-empty build and 5-component cap while staying callable via ModalBuilder default", () => {
    const acceptAnyNonEmptyModal = (builder: ModalBuilder): InteractionModalCallbackData =>
      builder.build();

    const modal5 = ModalBuilder.make({ customId: "m5", title: "Five Components" })
      .textDisplay("1")
      .textInput({ customId: "t2", label: "Two" })
      .label({ label: "Three", component: Components.shortTextInput({ customId: "t3" }) })
      .actionRow({ customId: "t4" })
      .textDisplay("5");

    expect(acceptAnyNonEmptyModal(modal5).components).toHaveLength(5);
    expect(modal5.clearComponents().textDisplay("Reset").build().components).toHaveLength(1);

    const item = Components.textDisplay("Extra");

    const rejectInvalidModals = () => {
      // @ts-expect-error - cannot build empty ModalBuilder.empty()
      ModalBuilder.empty().build();
      // @ts-expect-error - cannot build empty ModalBuilder.default()
      ModalBuilder.default().build();
      // @ts-expect-error - cannot build empty ModalBuilder.make(id, title)
      ModalBuilder.make({ customId: "valid_id", title: "Valid Title" }).build();
      // @ts-expect-error - cannot toResponse empty ModalBuilder
      ModalBuilder.empty().toResponse();
      // @ts-expect-error - cannot build after clearComponents()
      modal5.clearComponents().build();
      // @ts-expect-error - cannot pass empty ModalBuilder into ModalBuilder.build
      ModalBuilder.build(ModalBuilder.empty());
      // @ts-expect-error - cannot pass empty ModalBuilder into ModalBuilder.toResponse
      ModalBuilder.toResponse(ModalBuilder.empty());

      // @ts-expect-error - 6th component via .textInput rejected
      modal5.textInput({ customId: "t6", label: "Six" });
      // @ts-expect-error - 6th component via .label rejected
      modal5.label({ label: "Six", component: Components.shortTextInput({ customId: "t6" }) });
      // @ts-expect-error - 6th component via .textDisplay rejected
      modal5.textDisplay("6");
      // @ts-expect-error - 6th component via .actionRow rejected
      modal5.actionRow({ customId: "t6" });
      // @ts-expect-error - 6th component via .addComponents rejected
      modal5.addComponents(item);
      // @ts-expect-error - 6 components in ModalBuilder.make rejected
      ModalBuilder.make({
        customId: "m6",
        title: "Six",
        components: [item, item, item, item, item, item],
      });

      modal5.pipe(
        // @ts-expect-error - 6th component via pipeable ModalBuilder.textDisplay rejected
        ModalBuilder.textDisplay("6"),
      );
    };

    void rejectInvalidModals;
  });
});
