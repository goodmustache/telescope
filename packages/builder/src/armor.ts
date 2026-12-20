/** AC, and what the armor's and shields' own statistics do to the other stats (BUILD-038, BUILD-041). */
import { clearField, clone, create, isFieldSet } from "@bufbuild/protobuf";
import { reflect } from "@bufbuild/protobuf/reflect";
import {
  ArmorCategory,
  BonusType,
  ItemGrade,
  type Trait,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  ArmorChangeSchema,
  EffectSchema,
  ModifierSchema,
  type ModifyItem,
  NoteSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { ExprSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import {
  ArmorStatsSchema,
  type ItemBody,
  ItemBodySchema,
  ShieldStatsSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  ItemKind,
  type ItemMatch,
  ItemMatchSchema,
  SlotKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import {
  type Selector,
  SelectorSchema,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import {
  TextBlockSchema,
  TextOrigin,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/text_pb.js";
import type { EffectiveItem } from "./effective.ts";
import { attributeName } from "./expr.ts";
import type { Gear } from "./gear.ts";
import { itemMatches } from "./match.ts";
import {
  type ArmorSheet,
  computeStat,
  type ModifierSource,
  type OwnLine,
} from "./pipeline.ts";
import { type PlacedItem, wornArmor } from "./place.ts";
import { picksAt, readsLoadout } from "./predicate.ts";
import { isSkillEntity, show } from "./slots.ts";
import { attributePart, rankPart, reachesAc, TEN } from "./stats.ts";
import { armorRank } from "./training.ts";
import type { Attribute, BuildProblem, Part, Stat } from "./types.ts";

/** Armor as it is, or as it would be without what is unverified. */
interface Suit {
  readonly item: EffectiveItem;
  readonly body: ItemBody;
  readonly traits: readonly Trait[];
  /** Everything it gives is unverified: the item or its grade is, or what verified effects alone make of it isn't known. */
  readonly doubted: boolean;
}

/** The armor that gives the sheet something, the one that counts first, and the threshold the character meets. */
interface Outfit {
  readonly suits: readonly Suit[];
  readonly meets: Meets;
}

/** What armor takes away, as numbers from 0 up: 0 is no penalty. */
interface Penalties {
  readonly skills: ReadonlyMap<string, number>;
  readonly speed: number;
}

interface PenalizedSkill {
  readonly id: string;
  readonly attribute: Attribute;
}

/** Whether a score meets armor's threshold; undefined is armor that prints none. */
type Meets = (requirement: number | undefined) => boolean;

const has = (traits: readonly Trait[], name: string): boolean =>
  traits.some((t) => t.name === name);

/** The whole number a trait prints, if it prints one. */
const numberOf = ({ value }: Trait): number | undefined =>
  /^\d+$/.test(value) ? Number(value) : undefined;

/** The statistics and traits a change of an item touches, by their names in `ArmorStats` and as `trait:<name>`. */
const touchedBy = (change: ModifyItem, item: EffectiveItem): string[] => {
  const { armor } = change;
  // Which traits the choice gave isn't known here; each is one the item has.
  const chosen = change.traitsChoice === "" ? [] : item.traits;
  return [
    ...(armor === undefined
      ? []
      : ArmorChangeSchema.fields
          .filter((f) => isFieldSet(armor, f))
          .map(({ localName }) =>
            localName === "acBonusIncrease" ? "acBonus" : localName,
          )),
    ...[...change.addTraits, ...change.removeTraits, ...chosen].map(traitKey),
  ];
};

const traitKey = ({ name }: Trait): string => `trait:${name}`;

/** What the changes of one kind of source touch of the item, verified or not. */
const touched = (
  { sources }: Gear,
  item: EffectiveItem,
  unverified: boolean,
): ReadonlySet<string> =>
  new Set(
    sources.flatMap((s) =>
      s.effect.kind.case === "modifyItem" &&
      s.unverified === unverified &&
      s.truth === true &&
      s.effect.activation !== Activation.TOGGLED
        ? touchedBy(s.effect.kind.value, item)
        : [],
    ),
  );

/**
 * The armor as it is and as verified effects alone would leave it: what only unverified ones touch is as printed. When
 * both kinds touch the same thing, what verified ones would leave isn't known, so the suit is doubted as a whole.
 */
function suitOf(gear: Gear, item: EffectiveItem): { now: Suit; before: Suit } {
  const { body, traits, placed } = item;
  const now = { item, body, traits, doubted: isDoubted(gear, item) };
  if (!item.unverified || now.doubted) return { now, before: now };
  const unverified = touched(gear, item, true);
  const verified = touched(gear, item, false);
  if ([...unverified].some((name) => verified.has(name))) {
    const doubted = { ...now, doubted: true };
    return { now: doubted, before: doubted };
  }
  return {
    now,
    before: {
      ...now,
      body: withPrinted(body, placed.body, unverified),
      traits: [
        ...traits.filter((t) => !unverified.has(traitKey(t))),
        ...placed.traits.filter((t) => unverified.has(traitKey(t))),
      ],
    },
  };
}

/** The body with the armor statistics in `names` as the item's data prints them. */
function withPrinted(
  body: ItemBody,
  printed: ItemBody | undefined,
  names: ReadonlySet<string>,
): ItemBody {
  if (body.armor === undefined || printed?.armor === undefined) return body;
  const result = clone(ItemBodySchema, body);
  const to = reflect(ArmorStatsSchema, result.armor);
  const from = reflect(ArmorStatsSchema, printed.armor);
  for (const field of ArmorStatsSchema.fields) {
    if (!names.has(field.localName)) continue;
    if (from.isSet(field)) to.set(field, from.get(field));
    else to.clear(field);
  }
  return result;
}

/** Whether all that the item gives is unverified, and not only what a change touches: the item is, or its grade. */
const isDoubted = (gear: Gear, item: EffectiveItem): boolean =>
  gear.unverifiedItems.has(item.placed.address) || isRegraded(gear, item);

/**
 * Whether an unverified change took part in giving the item its grade, whose statistics its data has already.
 *
 * Modelling choice: the grade it had before isn't known here, so a match counts whatever it says of the grade, level,
 * Bulk and price, and a change to the grade the item is listed with counts too.
 */
function isRegraded(
  { file, sources, state }: Gear,
  { placed, view }: EffectiveItem,
): boolean {
  const { address, body, traits } = placed;
  // The grade that the file gives a granted item stands whatever changes it.
  if (
    body === undefined ||
    file.grantedGear.some((g) => g.of === address && g.grade !== undefined)
  )
    return false;
  const printed = { ...view, address, body, traits };
  const changes = sources.flatMap(
    ({ effect, source, via, truth, unverified }) => {
      if (
        effect.kind.case !== "modifyItem" ||
        effect.activation !== Activation.PASSIVE ||
        truth !== true ||
        readsLoadout(effect.when)
      )
        return [];
      const { grade, items } = effect.kind.value;
      if (grade === ItemGrade.UNSPECIFIED || items === undefined) return [];
      const owner = { entityId: source, ...(via === undefined ? {} : { via }) };
      const applies = itemMatches(ofAnyGrade(items), printed, {
        characterLevel: state.level,
        picks: (id) => picksAt(state, owner, id),
      });
      return applies ? [{ grade, unverified }] : [];
    },
  );
  // A change that applied last gave the item the grade it has; without one, none applied.
  return (
    changes.some((c) => c.unverified) &&
    changes.some((c) => c.grade === placed.grade)
  );
}

/** The match without what a change of grade can change. */
function ofAnyGrade(items: ItemMatch): ItemMatch {
  const result = clone(ItemMatchSchema, items);
  const { field } = ItemMatchSchema;
  for (const limit of [
    field.grades,
    field.maxLevel,
    field.minBulk,
    field.maxBulk,
    field.maxPrice,
    field.levelAtMostCharacter,
  ])
    clearField(result, limit);
  return result;
}

/**
 * The armor that counts and what is worn beside it, as it is, and as it would be without unverified items and effects:
 * then other armor can count.
 */
function outfits(gear: Gear): { now: Outfit; before: Outfit } {
  const suitsOf = (worn: readonly PlacedItem[]) => {
    const { armor, beside } = wornArmor(worn);
    return (armor === undefined ? [] : [armor, ...beside])
      .flatMap((i) => gear.items.get(i.address) ?? [])
      .map((item) => suitOf(gear, item));
  };
  const { items } = gear.loadout;
  return {
    now: {
      suits: suitsOf(items).map((s) => s.now),
      meets: threshold(gear, false),
    },
    before: {
      suits: suitsOf(
        items.filter((i) => !gear.unverifiedItems.has(i.address)),
      ).map((s) => s.before),
      meets: threshold(gear, true),
    },
  };
}

/**
 * Whether the character meets armor's threshold, with every always-on effect, or with the verified ones only.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Strength
 * Rules: Starfinder Player Core › Classes › Soldier › Class Features › Walking Armory
 * Modelling choice: a bonus counts as Strength for the penalties, and the other attribute only for them (RULING-038).
 */
function threshold({ state, sources }: Gear, verifiedOnly: boolean): Meets {
  let strength = state.attributes.strength;
  let best = Number.NEGATIVE_INFINITY;
  for (const { effect, truth, unverified } of sources) {
    if (effect.kind.case !== "armorStrength") continue;
    if (truth !== true || effect.activation === Activation.TOGGLED) continue;
    if (unverified && verifiedOnly) continue;
    strength += effect.kind.value.bonus;
    for (const a of effect.kind.value.penaltyAlternatives) {
      const name = attributeName(a);
      if (name !== undefined) best = Math.max(best, state.attributes[name]);
    }
  }
  const score = Math.max(strength, best);
  // Modelling choice: no score meets a threshold that isn't printed.
  return (requirement) => requirement !== undefined && score >= requirement;
}

const requirementOf = ({ armor }: ItemBody): number | undefined =>
  armor !== undefined &&
  isFieldSet(armor, ArmorStatsSchema.field.strengthRequirement)
    ? armor.strengthRequirement
    : undefined;

/** Rules: Starfinder Player Core › Equipment › Shoddy Items */
const checkPenalty = ({ body, item }: Suit): number =>
  (body.armor?.checkPenalty ?? 0) + (item.placed.shoddy ? 2 : 0);

/**
 * What the armor that counts takes from the skills and the Speeds.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Check Penalty
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Speed Penalty
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Strength
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Traits
 */
function penaltiesOf(
  { suits: [suit], meets }: Outfit,
  skills: readonly PenalizedSkill[],
): Penalties {
  if (suit === undefined) return { skills: new Map(), speed: 0 };
  const met = meets(requirementOf(suit.body));
  const penalty = checkPenalty(suit);
  const flexible = has(suit.traits, "flexible");
  const noisy = has(suit.traits, "noisy");
  const penalized = skills.filter(({ id }) =>
    met
      ? noisy && id === "skill.stealth"
      : !(flexible && (id === "skill.acrobatics" || id === "skill.athletics")),
  );
  const speed = suit.body.armor?.speedPenalty ?? 0;
  return {
    skills: new Map(penalized.map(({ id }) => [id, penalty])),
    speed: Math.max(0, met ? speed - 5 : speed),
  };
}

/** The skills a check penalty can reach. */
const skillsOf = ({ state }: Gear): PenalizedSkill[] =>
  [...state.entities.values()].filter(isSkillEntity).flatMap(({ id, body }) => {
    const attribute =
      body.case === "skill" ? attributeName(body.value.attribute) : undefined;
    return attribute === "strength" || attribute === "dexterity"
      ? [{ id, attribute }]
      : [];
  });

/** An effect of an item's own statistic. */
const sourceOf = (
  item: EffectiveItem,
  statistic: string,
  kind: ModifierSource["effect"]["kind"],
  unverified: boolean,
  truth: ModifierSource["truth"] = true,
): ModifierSource => ({
  effect: create(EffectSchema, {
    id: `item:${statistic}`,
    activation: Activation.PASSIVE,
    kind,
  }),
  source: sourceId(item),
  truth,
  unverified,
  order: 0,
});

const sourceId = ({ placed }: EffectiveItem): string =>
  placed.entity?.id ?? placed.address;

const modifierOf = (
  target: SelectorTarget,
  key: string,
  bonusType: BonusType,
  value: number,
): ModifierSource["effect"]["kind"] => ({
  case: "modifier",
  value: create(ModifierSchema, {
    selector: create(SelectorSchema, { target, key }),
    bonusType,
    value: create(ExprSchema, { value: { case: "constant", value } }),
  }),
});

const noteOf = (
  target: SelectorTarget,
  key: string,
  markdown: string,
): ModifierSource["effect"]["kind"] => ({
  case: "note",
  value: create(NoteSchema, {
    selector: create(SelectorSchema, { target, key }),
    text: create(TextBlockSchema, { markdown, origin: TextOrigin.ORIGINAL }),
  }),
});

/** A penalty as a line; one that only something unverified takes away is an unverified line of 0 (BUILD-041). */
const penaltyLine = (
  item: EffectiveItem,
  statistic: string,
  target: SelectorTarget,
  key: string,
  now: number,
  before: number,
  doubted: boolean,
): ModifierSource[] =>
  now === 0 && before === 0
    ? []
    : [
        sourceOf(
          item,
          statistic,
          modifierOf(target, key, BonusType.UNTYPED, -now),
          doubted || now !== before,
        ),
      ];

/**
 * The check penalty on each skill of Strength and Dexterity, and the Speed penalty.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Check Penalty
 * Modelling choice: the check penalty is untyped (RULING-037).
 */
function armorPenalties(
  gear: Gear,
  { item, doubted }: Suit,
  outfit: Outfit,
  before: Outfit,
): ModifierSource[] {
  const skills = skillsOf(gear);
  const now = penaltiesOf(outfit, skills);
  // Nothing says that a penalty is gone when what verified effects would leave isn't known.
  const verified =
    before.suits[0]?.doubted === true ? now : penaltiesOf(before, skills);
  const onSkills = skills.flatMap(({ id }) => {
    const value = now.skills.get(id) ?? 0;
    const line = penaltyLine(
      item,
      "check-penalty",
      SelectorTarget.SKILL,
      id,
      value,
      verified.skills.get(id) ?? 0,
      doubted,
    );
    if (value === 0) return line;
    const text = `The check penalty of ${show(item.placed.address)} doesn't apply to checks of ${show(id)} that have the attack trait.`;
    return [
      ...line,
      sourceOf(
        item,
        "check-penalty",
        noteOf(SelectorTarget.SKILL, id, text),
        doubted,
      ),
    ];
  });
  return [
    ...onSkills,
    ...penaltyLine(
      item,
      "speed-penalty",
      SelectorTarget.SPEED,
      "",
      now.speed,
      verified.speed,
      doubted,
    ),
  ];
}

/** The worst ponderous armor and the best bulwark of everything worn, each with its value. */
function traitValues({ suits, meets }: Outfit) {
  const ponderous = suits
    .filter((suit) => has(suit.traits, "ponderous"))
    .map((suit) => {
      const requirement = requirementOf(suit.body);
      const unmet = requirement !== undefined && !meets(requirement);
      return { suit, value: Math.max(1, unmet ? checkPenalty(suit) : 1) };
    });
  const bulwark = suits.flatMap((suit) =>
    suit.traits
      .filter((t) => t.name === "bulwark")
      .map((t) => ({ suit, value: numberOf(t) ?? 3 })),
  );
  return { worst: highest(ponderous), best: highest(bulwark) };
}

/**
 * The initiative penalty of the worse ponderous armor, and the Reflex line of the best bulwark, of everything worn.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Traits
 * Modelling choice: initiative is a Perception or skill check, so its penalty is a note there (RULING-017).
 */
function armorTraits(
  gear: Gear,
  now: Outfit,
  before: Outfit,
): ModifierSource[] {
  const { worst, best } = traitValues(now);
  const verified = traitValues(before);
  return [
    ...(worst === undefined
      ? []
      : [
          sourceOf(
            worst.suit.item,
            "ponderous",
            modifierOf(
              SelectorTarget.INITIATIVE,
              "",
              BonusType.ITEM,
              -worst.value,
            ),
            worst.suit.doubted || worst.value !== verified.worst?.value,
          ),
        ]),
    ...(best === undefined
      ? []
      : [
          sourceOf(
            best.suit.item,
            "bulwark",
            modifierOf(
              SelectorTarget.SAVE,
              "reflex",
              BonusType.UNTYPED,
              best.value - gear.state.attributes.dexterity,
            ),
            best.suit.doubted || best.value !== verified.best?.value,
            "situational",
          ),
        ]),
  ];
}

const highest = <T extends { readonly value: number }>(
  all: readonly T[],
): T | undefined =>
  all.reduce<T | undefined>(
    (best, x) => (best === undefined || x.value > best.value ? x : best),
    undefined,
  );

const inHand = ({ placed }: EffectiveItem): boolean =>
  placed.effectiveState === "held" || placed.effectiveState === "wielded";

/** What the item is installed in, if that is an item with statistics. */
const hostOf = (
  { items }: Gear,
  { placed }: EffectiveItem,
): EffectiveItem | undefined =>
  placed.host === undefined ? undefined : items.get(placed.host);

/**
 * Whether the character can raise the shield where it is; `suits` is the armor that gives the sheet something.
 *
 * Rules: Starfinder Player Core › Equipment › Shields
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield › Shield Traits
 * Modelling choice: a worn shield is ready only where armor would have it, or when a grant gives it and it takes no
 * hands; a worn retractable one is retracted.
 */
function canRaise(
  gear: Gear,
  item: EffectiveItem,
  suits: readonly Suit[],
): boolean {
  const { placed, body, traits } = item;
  const { effectiveState: state, hostSlot } = placed;
  // Nothing on a companion has a place either, though it keeps its own state.
  if (!placed.placed) return false;
  const host = hostOf(gear, item);
  if (host?.body.armor !== undefined)
    return suits.some((suit) => suit.item === host);
  if (inHand(item) || state === "implanted") return true;
  if (state !== "worn") return false;
  if (placed.host !== undefined) return hostSlot?.standsFor === ItemKind.ARMOR;
  return (
    placed.origin !== "inventory" &&
    isFieldSet(body, ItemBodySchema.field.hands) &&
    body.hands === 0 &&
    !has(traits, "retractable")
  );
}

/**
 * What the player has to know to raise the shield.
 *
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield › Shield Traits
 * Rules: Starfinder Tech Core › Tech Gear › Armor › Armor Traits
 */
function shieldNotes(gear: Gear, item: EffectiveItem): string[] {
  const name = show(item.placed.address);
  const host = hostOf(gear, item);
  const notes: string[] = [];
  if (host?.body.weapon !== undefined) {
    const weapon = show(host.placed.address);
    notes.push(
      `${name} is installed in ${weapon}: only the parry action of ${weapon} raises it.`,
    );
  }
  const hefty = item.traits.find((t) => t.name === "hefty");
  if (hefty !== undefined) {
    notes.push(`While ${name} is raised, its wielder has standard cover.`);
    const needed = numberOf(hefty) ?? Number.POSITIVE_INFINITY;
    if (gear.state.attributes.strength < needed)
      notes.push(`Raising ${name} takes 2 actions at this Strength modifier.`);
  }
  if (item.placed.hostSlot?.kind === SlotKind.SHIELD_MOUNT)
    notes.push(
      `Raising ${name} needs the hand of the arm it is mounted on to be free, or to hold only a light object, which may be a wielded weapon.`,
    );
  if (
    item.placed.host === undefined &&
    inHand(item) &&
    (has(item.traits, "compact") || has(item.traits, "retractable"))
  )
    notes.push(
      `Raising ${name} needs its hand to be free, or to hold only a light object that isn't wielded.`,
    );
  return notes;
}

/** A shield's lines on AC, which only raising it or taking cover gives, its Speed penalty and its notes. */
function shieldParts(
  gear: Gear,
  item: EffectiveItem,
  suits: readonly Suit[],
): { lines: OwnLine[]; sources: ModifierSource[]; notes: ModifierSource[] } {
  const { shield } = item.body;
  if (shield === undefined || !canRaise(gear, item, suits))
    return { lines: [], sources: [], notes: [] };
  const doubted = isDoubted(gear, item);
  const line = (
    statistic: string,
    value: number,
    bonusType: OwnLine["bonusType"] = "circumstance",
  ): OwnLine => ({
    value,
    bonusType,
    source: sourceId(item),
    effectId: `item:${statistic}`,
    status: "situational",
    unverified: item.unverified || doubted,
  });
  const bonuses = [
    // Rules: Starfinder Player Core › Equipment › Shields › Shield Statistics › AC Bonus
    ...(shield.acBonus === 0 ? [] : [line("ac-bonus", shield.acBonus)]),
    ...(isFieldSet(shield, ShieldStatsSchema.field.coverAcBonus)
      ? [line("cover-ac-bonus", shield.coverAcBonus)]
      : []),
  ];
  return {
    // Rules: Starfinder Player Core › Equipment › Shoddy Items
    // Modelling choice: AC is a DC that a raised shield applies to, with or without cover (RULING-061).
    lines:
      item.placed.shoddy && bonuses.length > 0
        ? [...bonuses, line("shoddy", -2, "item")]
        : bonuses,
    // Rules: Starfinder Player Core › Equipment › Shields › Shield Statistics
    sources: inHand(item)
      ? penaltyLine(
          item,
          "speed-penalty",
          SelectorTarget.SPEED,
          "",
          shield.speedPenalty,
          shield.speedPenalty,
          doubted,
        )
      : [],
    notes: shieldNotes(gear, item).map((text) =>
      sourceOf(item, "shield", noteOf(SelectorTarget.AC, "", text), doubted),
    ),
  };
}

/** The Dexterity modifier, at most the armor's cap, which then is the source. */
const cappedDexterity = (dexterity: Part, { body, item }: Suit): Part => {
  const stats = body.armor;
  return stats !== undefined &&
    isFieldSet(stats, ArmorStatsSchema.field.dexCap) &&
    stats.dexCap < dexterity.value
    ? { ...dexterity, value: stats.dexCap, source: sourceId(item) }
    : dexterity;
};

const armorLines = ({ body, item, doubted }: Suit): OwnLine[] => {
  const line = (statistic: string, value: number): OwnLine => ({
    value,
    bonusType: "item",
    source: sourceId(item),
    effectId: `item:${statistic}`,
    status: "applied",
    unverified: doubted,
  });
  const bonus = body.armor?.acBonus ?? 0;
  return [
    ...(bonus === 0 ? [] : [line("ac-bonus", bonus)]),
    // Rules: Starfinder Player Core › Equipment › Shoddy Items
    ...(item.placed.shoddy ? [line("shoddy", -2)] : []),
  ];
};

/**
 * AC in the armor, with the modifiers in `sources` and the lines of the shields.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › AC Bonus
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Dexterity Modifier Cap (Dex Cap)
 * Rules: Starfinder Player Core › Playing the Game › Checks › Defenses › Armor Class
 * Modelling choice: a character in armor of the unarmored category is unarmored (RULING-042).
 */
function armorClassIn(
  { state, ranks, unverified }: Gear,
  suit: Suit | undefined,
  sources: readonly ModifierSource[],
  shields: readonly OwnLine[],
): Stat {
  const dexterity = attributePart(state, "dexterity");
  const capped =
    suit === undefined ? dexterity : cappedDexterity(dexterity, suit);
  const view = suit && {
    ...suit.item.view,
    body: suit.body,
    traits: suit.traits,
  };
  const rank = rankPart(ranks, armorRank(ranks, view));
  const category = suit?.body.armor?.category;
  const unarmored =
    category === undefined || category === ArmorCategory.UNARMORED;
  const reaches = (selector: Selector): boolean =>
    reachesAc(selector) &&
    (unarmored || selector.target !== SelectorTarget.UNARMORED);
  // The cap's source is left out of what `computeStat` doubts: an entity can be unverified through another item of it.
  const stat = computeStat(
    "ac",
    [TEN, { label: capped.label, value: capped.value }, rank],
    sources,
    state,
    reaches,
    [...(suit === undefined ? [] : armorLines(suit)), ...shields],
    unverified,
  );
  return { ...stat, base: [TEN, capped, rank] };
}

/** AC with the armor that counts and the shields that can be raised, and the penalties of both (BUILD-025, BUILD-041). */
export function armorClass(gear: Gear): {
  value: ArmorSheet;
  problems: readonly BuildProblem[];
} {
  const { now, before } = outfits(gear);
  const [armor] = now.suits;
  const shields = [...gear.items.values()].map((item) =>
    shieldParts(gear, item, now.suits),
  );
  const notes = shields.flatMap((s) => s.notes);
  const acIn = (suit: Suit | undefined): Stat =>
    armorClassIn(
      gear,
      suit,
      [...gear.sources, ...notes],
      shields.flatMap((s) => s.lines),
    );
  const value = acIn(armor);
  // A suit that isn't doubted itself counts without what is unverified too, so it is the first there as well.
  const unverified =
    value.unverified ||
    (armor !== undefined &&
      (armor.doubted || acIn(before.suits[0]).total !== value.total));
  return {
    value: {
      value: { ...value, unverified },
      sources: [
        ...(armor === undefined
          ? []
          : [
              ...armorPenalties(gear, armor, now, before),
              ...armorTraits(gear, now, before),
            ]),
        ...shields.flatMap((s) => s.sources),
        ...notes,
      ],
    },
    problems: [],
  };
}
