import { Array as Arr, HashMap, Match, Option } from "effect";

import type { ChannelId } from "#model/channel";
import type {
  ModalSubmitComponent,
  ModalSubmitInteraction,
  ModalSubmitInteractionData,
  ModalSubmitLabelChildComponent,
} from "#model/interaction";
import { type AttachmentId, ComponentType } from "#model/message";
import type { RoleId } from "#model/role";
import type * as Snowflake from "#model/snowflake";
import type { UserId } from "#model/user";

/**
 * Accepted input sources for constructing a `ModalFields` lookup helper.
 */
export type ModalFieldsSource =
  | ModalSubmitInteraction
  | ModalSubmitInteractionData
  | ReadonlyArray<ModalSubmitComponent>;

/**
 * Typed field lookup helper flattening Discord modal submit components (V2 `Label` and legacy V1 `ActionRow`) by `customId`.
 */
export interface ModalFields {
  readonly raw: ReadonlyArray<ModalSubmitComponent>;
  readonly get: (customId: string) => Option.Option<ModalSubmitLabelChildComponent>;
  readonly getText: (customId: string) => Option.Option<string>;
  readonly getStringSelect: (customId: string) => Option.Option<ReadonlyArray<string>>;
  readonly getUsers: (customId: string) => Option.Option<ReadonlyArray<UserId>>;
  readonly getRoles: (customId: string) => Option.Option<ReadonlyArray<RoleId>>;
  readonly getMentionables: (
    customId: string,
  ) => Option.Option<ReadonlyArray<typeof Snowflake.Snowflake.Type>>;
  readonly getChannels: (customId: string) => Option.Option<ReadonlyArray<ChannelId>>;
  readonly getFiles: (customId: string) => Option.Option<ReadonlyArray<AttachmentId>>;
  readonly getRadio: (customId: string) => Option.Option<string>;
  readonly getCheckboxGroup: (customId: string) => Option.Option<ReadonlyArray<string>>;
  readonly getCheckbox: (customId: string) => Option.Option<boolean>;
}

const isComponentList = (
  source: ModalFieldsSource,
): source is ReadonlyArray<ModalSubmitComponent> => Array.isArray(source);

const extractRaw = (source: ModalFieldsSource): ReadonlyArray<ModalSubmitComponent> =>
  isComponentList(source) ? source : "data" in source ? source.data.components : source.components;

const flattenModalComponent = (
  component: ModalSubmitComponent,
): ReadonlyArray<ModalSubmitLabelChildComponent> =>
  Match.value(component).pipe(
    Match.when({ type: ComponentType.enums.Label }, (label) => [label.component]),
    Match.when({ type: ComponentType.enums.ActionRow }, (row) => row.components),
    Match.when({ type: ComponentType.enums.TextDisplay }, () => []),
    Match.exhaustive,
  );

const indexByCustomId = (
  raw: ReadonlyArray<ModalSubmitComponent>,
): HashMap.HashMap<string, ModalSubmitLabelChildComponent> =>
  HashMap.fromIterable(
    Arr.map(
      Arr.flatMap(raw, flattenModalComponent),
      (child): readonly [string, ModalSubmitLabelChildComponent] => [child.customId, child],
    ),
  );

const matchText = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.TextInput }, (c) => Option.some(c.value)),
  Match.orElse(() => Option.none()),
);

const matchStringSelect = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.StringSelect }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchUsers = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.UserSelect }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchRoles = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.RoleSelect }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchMentionables = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.MentionableSelect }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchChannels = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.ChannelSelect }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchFiles = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.FileUpload }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchRadio = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.RadioGroup }, (c) => Option.fromNullOr(c.value)),
  Match.orElse(() => Option.none()),
);

const matchCheckboxGroup = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.CheckboxGroup }, (c) => Option.some(c.values)),
  Match.orElse(() => Option.none()),
);

const matchCheckbox = Match.type<ModalSubmitLabelChildComponent>().pipe(
  Match.when({ type: ComponentType.enums.Checkbox }, (c) => Option.some(c.value)),
  Match.orElse(() => Option.none()),
);

const makeExtractor =
  <A>(
    byId: HashMap.HashMap<string, ModalSubmitLabelChildComponent>,
    matcher: (component: ModalSubmitLabelChildComponent) => Option.Option<A>,
  ) =>
  (customId: string): Option.Option<A> =>
    Option.flatMap(HashMap.get(byId, customId), matcher);

const from = (source: ModalFieldsSource): ModalFields => {
  const raw = extractRaw(source);
  const byId = indexByCustomId(raw);

  return {
    raw,
    get: (customId) => HashMap.get(byId, customId),
    getText: makeExtractor(byId, matchText),
    getStringSelect: makeExtractor(byId, matchStringSelect),
    getUsers: makeExtractor(byId, matchUsers),
    getRoles: makeExtractor(byId, matchRoles),
    getMentionables: makeExtractor(byId, matchMentionables),
    getChannels: makeExtractor(byId, matchChannels),
    getFiles: makeExtractor(byId, matchFiles),
    getRadio: makeExtractor(byId, matchRadio),
    getCheckboxGroup: makeExtractor(byId, matchCheckboxGroup),
    getCheckbox: makeExtractor(byId, matchCheckbox),
  };
};

/**
 * Constructors for `ModalFields`.
 */
export const ModalFields = {
  from,
} as const;
