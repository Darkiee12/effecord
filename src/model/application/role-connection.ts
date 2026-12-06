import { Schema } from "effect";

const RoleConnectionLocale = Schema.Literals([
  "id",
  "da",
  "de",
  "en-GB",
  "en-US",
  "es-ES",
  "es-419",
  "fr",
  "hr",
  "it",
  "lt",
  "hu",
  "nl",
  "no",
  "pl",
  "pt-BR",
  "ro",
  "fi",
  "sv-SE",
  "vi",
  "tr",
  "cs",
  "el",
  "bg",
  "ru",
  "uk",
  "hi",
  "th",
  "zh-CN",
  "ja",
  "zh-TW",
  "ko",
]);

const RoleConnectionLocalizationMap = Schema.Record(
  RoleConnectionLocale,
  Schema.optionalKey(Schema.String),
);

/**
 * Comparison rule applied to an application role connection metadata value.
 *
 * @see https://docs.discord.com/developers/resources/application-role-connection-metadata#application-role-connection-metadata-object-application-role-connection-metadata-type
 */
export const ApplicationRoleConnectionMetadataType = Schema.Enum({
  IntegerLessThanOrEqual: 1,
  IntegerGreaterThanOrEqual: 2,
  IntegerEqual: 3,
  IntegerNotEqual: 4,
  DatetimeLessThanOrEqual: 5,
  DatetimeGreaterThanOrEqual: 6,
  BooleanEqual: 7,
  BooleanNotEqual: 8,
});

export type ApplicationRoleConnectionMetadataType =
  typeof ApplicationRoleConnectionMetadataType.Type;

/**
 * Metadata record defining a linked-role criterion for a Discord application.
 *
 * @see https://docs.discord.com/developers/resources/application-role-connection-metadata#application-role-connection-metadata-object
 */
export const ApplicationRoleConnectionMetadata = Schema.Struct({
  type: ApplicationRoleConnectionMetadataType,
  key: Schema.String.check(Schema.isBetweenLength(1, 50), Schema.isPattern(/^[a-z0-9_]+$/)),
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  nameLocalizations: Schema.optionalKey(Schema.NullOr(RoleConnectionLocalizationMap)),
  description: Schema.String.check(Schema.isBetweenLength(1, 200)),
  descriptionLocalizations: Schema.optionalKey(Schema.NullOr(RoleConnectionLocalizationMap)),
}).pipe(
  Schema.encodeKeys({
    nameLocalizations: "name_localizations",
    descriptionLocalizations: "description_localizations",
  }),
);

export type ApplicationRoleConnectionMetadata = typeof ApplicationRoleConnectionMetadata.Type;
