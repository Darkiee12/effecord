import { Redacted, Schema, SchemaGetter } from "effect";

/**
 * Decodes a validated wire value into a labeled `Redacted` wrapper while accepting
 * both labeled and unlabeled `Redacted` instances on encode.
 */
export const redactedFromValue = <S extends Schema.Top>(schema: S, label: string) =>
  schema.pipe(
    Schema.decodeTo(Schema.Redacted(Schema.toType(schema)), {
      decode: SchemaGetter.transform((value) => Redacted.make(value, { label })),
      encode: SchemaGetter.transform(Redacted.value),
    }),
  );
