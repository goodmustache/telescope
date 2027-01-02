/** AC, and what the armor's and shields' own statistics do to the other stats (BUILD-038, BUILD-041, BUILD-061). */
import { create, isFieldSet } from "@bufbuild/protobuf";
import {
  ArmorCategory,
  BonusType,
  type Trait,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  EffectSchema,
  ModifierSchema,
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

import {
  type ArmorSheet,
  computeStat,
  GREATER_COVER_STATISTIC,
  type ModifierSource,
  type OwnLine,
} from "./pipeline.ts";

import { isSkillEntity, show } from "./slots.ts";
import { attributePart, rankPart, reachesAc, TEN } from "./stats.ts";
import { armorRank } from "./training.ts";
import type { Attribute, BuildProblem, Part, Stat } from "./types.ts";

/** Armor that the character wears. */
interface Suit {
  readonly item: EffectiveItem;
  /** The item is unverified, and so is every line of what it gives. */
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

/** Whether all that the item gives is unverified, and not only what a change touches. */
const isDoubted = (gear: Gear, item: EffectiveItem): boolean =>
  gear.unverifiedItems.has(item.placed.address);

/** The armor that counts and what is worn beside it. */
function outfitOf(gear: Gear): Outfit {
  const { armor, beside } = gear.loadout;
  return {
    suits: (armor === undefined ? [] : [armor, ...beside])
      .flatMap((i) => gear.items.get(i.address) ?? [])
      .map((item) => ({ item, doubted: isDoubted(gear, item) })),
    meets: threshold(gear),
  };
}

/**
 * Whether the character meets armor's threshold, with every always-on effect.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Strength
 * Rules: Starfinder Player Core › Classes › Soldier › Class Features › Walking Armory
 * Modelling choice: a bonus counts as Strength for the penalties, and the other attribute only for them (RULING-038).
 */
function threshold({ state, sources }: Gear): Meets {
  let strength = state.attributes.strength;
  let best = Number.NEGATIVE_INFINITY;
  for (const { effect, truth } of sources) {
    if (effect.kind.case !== "armorStrength") continue;
    if (truth !== true || effect.activation === Activation.TOGGLED) continue;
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
const checkPenalty = ({ item }: Suit): number =>
  (item.body.armor?.checkPenalty ?? 0) + (item.placed.shoddy ? 2 : 0);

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
  const met = meets(requirementOf(suit.item.body));
  const penalty = checkPenalty(suit);
  const flexible = has(suit.item.traits, "flexible");
  const noisy = has(suit.item.traits, "noisy");
  const penalized = skills.filter(({ id }) =>
    met
      ? noisy && id === "skill.stealth"
      : !(flexible && (id === "skill.acrobatics" || id === "skill.athletics")),
  );
  const speed = suit.item.body.armor?.speedPenalty ?? 0;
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

/** A penalty as a line. */
const penaltyLine = (
  item: EffectiveItem,
  statistic: string,
  target: SelectorTarget,
  key: string,
  value: number,
  doubted: boolean,
): ModifierSource[] =>
  value === 0
    ? []
    : [
        sourceOf(
          item,
          statistic,
          modifierOf(target, key, BonusType.UNTYPED, -value),
          doubted,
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
): ModifierSource[] {
  const skills = skillsOf(gear);
  const penalties = penaltiesOf(outfit, skills);
  const onSkills = skills.flatMap(({ id }) => {
    const value = penalties.skills.get(id) ?? 0;
    const line = penaltyLine(
      item,
      "check-penalty",
      SelectorTarget.SKILL,
      id,
      value,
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
      penalties.speed,
      doubted,
    ),
  ];
}

/** The worst ponderous armor and the best bulwark of everything worn, each with its value. */
function traitValues({ suits, meets }: Outfit) {
  const ponderous = suits
    .filter((suit) => has(suit.item.traits, "ponderous"))
    .map((suit) => {
      const requirement = requirementOf(suit.item.body);
      const unmet = requirement !== undefined && !meets(requirement);
      return { suit, value: Math.max(1, unmet ? checkPenalty(suit) : 1) };
    });
  const bulwark = suits.flatMap((suit) =>
    suit.item.traits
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
function armorTraits(gear: Gear, outfit: Outfit): ModifierSource[] {
  const { worst, best } = traitValues(outfit);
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
              0 - worst.value,
            ),
            worst.suit.doubted,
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
            best.suit.doubted,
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
const wielded = ({ placed }: EffectiveItem): boolean =>
  placed.effectiveState === "wielded";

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
 * Rules: Starfinder 2nd Edition Player Core FAQ › What Can Ancestries With Multiple Limbs Do With Inactivate Hands?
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
  if (wielded(item) || state === "implanted") return true;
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
  // Modelling choice: the compact trait's light object may be any one the hand doesn't wield (RULING-062).
  if (
    item.placed.host === undefined &&
    wielded(item) &&
    (has(item.traits, "compact") || has(item.traits, "retractable"))
  )
    notes.push(
      `Raising ${name} needs its hand to be free, or to hold only a light object that isn't wielded.`,
    );
  return notes;
}

/**
 * The circumstance bonus of greater cover.
 *
 * Rules: Starfinder Player Core › Playing the Game › Movement › Cover
 */
const GREATER_COVER = 4;

/**
 * Whether taking cover behind the raised shield gives greater cover, since it gives standard cover of its own.
 *
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield › Shield Traits
 */
const givesCover = (item: EffectiveItem) => has(item.traits, "hefty");

/**
 * The greater cover that taking cover behind a raised hefty shield gives, beside AC, with a note on what it applies to
 * (BUILD-061).
 *
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield › Shield Traits
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Basic Actions › Take Cover
 * Rules: Starfinder Player Core › Playing the Game › Movement › Cover
 * Rules: Starfinder Player Core › Skills › Skills › Stealth (Dex) › Sneak
 * Modelling choice: a shield that gives no cover of its own raises AC only (RULING-090).
 */
function greaterCover(item: EffectiveItem, doubted: boolean): ModifierSource[] {
  if (!givesCover(item)) return [];
  const on = (target: SelectorTarget, key: string, checks: string) => [
    sourceOf(
      item,
      GREATER_COVER_STATISTIC,
      modifierOf(target, key, BonusType.CIRCUMSTANCE, GREATER_COVER),
      doubted,
      "situational",
    ),
    sourceOf(
      item,
      GREATER_COVER_STATISTIC,
      noteOf(
        target,
        key,
        `Taking Cover behind ${show(item.placed.address)} helps only ${checks}.`,
      ),
      doubted,
    ),
  ];
  return [
    ...on(SelectorTarget.SAVE, "reflex", "Reflex saves against area effects"),
    ...on(
      SelectorTarget.SKILL,
      "skill.stealth",
      "Stealth checks to Hide or otherwise avoid detection, but not to Sneak, which gets the +2 of standard cover",
    ),
  ];
}

/** A shield's lines on AC, which only raising it or taking cover gives, its other lines and its notes on AC. */
function shieldParts(
  gear: Gear,
  item: EffectiveItem,
  suits: readonly Suit[],
): { lines: OwnLine[]; sources: ModifierSource[]; notes: ModifierSource[] } {
  const { shield } = item.body;
  if (shield === undefined || !item.placed.placed)
    return { lines: [], sources: [], notes: [] };
  const doubted = isDoubted(gear, item);
  // Rules: Starfinder Player Core › Equipment › Shields › Shield Statistics
  const sources =
    inHand(item) && hostOf(gear, item)?.body.armor === undefined
      ? penaltyLine(
          item,
          "speed-penalty",
          SelectorTarget.SPEED,
          "",
          shield.speedPenalty,
          doubted,
        )
      : [];
  if (!canRaise(gear, item, suits)) return { lines: [], sources, notes: [] };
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
    unverified: doubted,
  });
  // A shield's own bonus for taking cover wins over that of greater cover (BUILD-061).
  const cover = isFieldSet(shield, ShieldStatsSchema.field.coverAcBonus)
    ? shield.coverAcBonus
    : givesCover(item)
      ? GREATER_COVER
      : undefined;
  const bonuses = [
    // Rules: Starfinder Player Core › Equipment › Shields › Shield Statistics › AC Bonus
    ...(shield.acBonus === 0 ? [] : [line("ac-bonus", shield.acBonus)]),
    ...(cover === undefined ? [] : [line("cover-ac-bonus", cover)]),
  ];
  return {
    // Rules: Starfinder Player Core › Equipment › Shoddy Items
    // Modelling choice: AC is a DC that a raised shield applies to, with or without cover (RULING-061).
    lines:
      item.placed.shoddy && bonuses.length > 0
        ? [...bonuses, line("shoddy", -2, "item")]
        : bonuses,
    sources: [...sources, ...greaterCover(item, doubted)],
    notes: shieldNotes(gear, item).map((text) =>
      sourceOf(item, "shield", noteOf(SelectorTarget.AC, "", text), doubted),
    ),
  };
}

/** The Dexterity modifier, at most the armor's cap, which then is the source. */
const cappedDexterity = (dexterity: Part, { item, doubted }: Suit): Part => {
  const stats = item.body.armor;
  return stats !== undefined &&
    isFieldSet(stats, ArmorStatsSchema.field.dexCap) &&
    stats.dexCap < dexterity.value
    ? {
        ...dexterity,
        value: stats.dexCap,
        source: sourceId(item),
        ...(doubted ? { unverified: true } : {}),
      }
    : dexterity;
};

const armorLines = ({ item, doubted }: Suit): OwnLine[] => {
  const line = (statistic: string, value: number): OwnLine => ({
    value,
    bonusType: "item",
    source: sourceId(item),
    effectId: `item:${statistic}`,
    status: "applied",
    unverified: doubted,
  });
  const bonus = item.body.armor?.acBonus ?? 0;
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
  { state, ranks }: Gear,
  suit: Suit | undefined,
  sources: readonly ModifierSource[],
  shields: readonly OwnLine[],
): Stat {
  const dexterity = attributePart(state, "dexterity");
  const capped =
    suit === undefined ? dexterity : cappedDexterity(dexterity, suit);
  const rank = rankPart(ranks, armorRank(ranks, suit?.item.view));
  const category = suit?.item.body.armor?.category;
  const unarmored =
    category === undefined || category === ArmorCategory.UNARMORED;
  const reaches = (selector: Selector): boolean =>
    reachesAc(selector) &&
    (unarmored || selector.target !== SelectorTarget.UNARMORED);
  return computeStat("ac", [TEN, capped, rank], sources, state, reaches, [
    ...(suit === undefined ? [] : armorLines(suit)),
    ...shields,
  ]);
}

/** AC with the armor that counts and the shields that can be raised, and the penalties of both (BUILD-025, BUILD-041). */
export function armorClass(gear: Gear): {
  value: ArmorSheet;
  problems: readonly BuildProblem[];
} {
  const outfit = outfitOf(gear);
  const [armor] = outfit.suits;
  const shields = [...gear.items.values()].map((item) =>
    shieldParts(gear, item, outfit.suits),
  );
  const notes = shields.flatMap((s) => s.notes);
  const value = armorClassIn(
    gear,
    armor,
    [...gear.sources, ...notes],
    shields.flatMap((s) => s.lines),
  );
  return {
    value: {
      value,
      sources: [
        ...(armor === undefined
          ? []
          : [
              ...armorPenalties(gear, armor, outfit),
              ...armorTraits(gear, outfit),
            ]),
        ...shields.flatMap((s) => s.sources),
        ...notes,
      ],
    },
    problems: [],
  };
}
