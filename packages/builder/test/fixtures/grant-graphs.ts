// Generated grant graphs for the tests of the second walk (BUILD-045).
import type { JsonObject } from "@bufbuild/protobuf";
import { item } from "../../src/owned.testing.ts";
import { character } from "./activate.ts";
import { choose, feat, grantFixed, grantPicks, trainSkill } from "./build.ts";
import { skill } from "./index.ts";
import { random, shuffled } from "./speed.ts";

export const TEXT_ONLY = {
  prerequisitesText: {
    origin: "TEXT_ORIGIN_ORIGINAL",
    markdown: "A made-up deed.",
  },
};
export const FAILS = {
  prerequisites: {
    term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
  },
};
/** A term that depends on the moment of play. */
export const UNSETTLED = {
  term: { kind: "TERM_KIND_SELF_CONDITION", value: "condition.fixture" },
};
export const LINEAGE = { traits: [{ name: "fixture-lineage" }] };

export const isTrained = (name: string): JsonObject => ({
  term: {
    kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
    selector: { target: "SELECTOR_TARGET_SKILL", key: `skill.${name}` },
    rank: "PROFICIENCY_RANK_TRAINED",
  },
});
export const without = (id: string): JsonObject => ({
  not: { term: { kind: "TERM_KIND_HAS_ENTITY", value: id } },
});

/** What a prerequisite of a generated feat asks of the final state. */
interface FinalState {
  has(id: string): boolean;
  trained(name: string): boolean;
}

/** A prerequisite of a generated feat, and how it stands on the final state: met, unmet, or not to be settled. */
interface Need {
  readonly body: JsonObject;
  readonly meets: (final: FinalState) => boolean;
}

/** A fixed grant of a generated character: of `to`, or of the feat whose choice `preset` fills. */
export interface Gift {
  readonly id: string;
  readonly to: string;
  readonly free: boolean;
  readonly when?: string;
  readonly preset?: readonly string[];
}

const never = (): boolean => false;
const always = (): boolean => true;

/**
 * A character whose background and feats grant each other at random: cycles, lineage feats, conditions, prerequisites
 * of every sort, presets and separate copies. In some, new grants with presets and picks contest the same few feats.
 * `order` shuffles the grants of the background and of each feat, the picks and the entities.
 */
export function graphOf(seed: number, order?: number) {
  const next = random(seed);
  const chance = (p: number): boolean => next() < p;
  const oneOf = <T>(values: readonly [T, ...T[]]): T =>
    values[Math.floor(next() * values.length)] ?? values[0];
  const feats = ["a", "b", "c", "d", "e", "f", "g"].map((n) => `feat.${n}`);
  const anyFeat = (): string => oneOf(feats as [string, ...string[]]);
  const anySkill = (): string => oneOf(["alpha", "beta", "gamma"]);
  const contested = chance(0.4);
  const [lineages, conditions, presets] = [
    contested || chance(0.3),
    contested || chance(0.3),
    contested || chance(0.4),
  ];
  // What only a feat without a settled prerequisite holds back stands in the second walk alone.
  const held = (): string => (contested && chance(0.8) ? "feat.a" : anyFeat());
  const wanted = (): string =>
    contested && chance(0.8)
      ? oneOf(["feat.b", "feat.c", "feat.d"])
      : anyFeat();
  const rival = (): string => (contested && chance(0.6) ? "feat.e" : anyFeat());
  const need = (): Need => {
    const [name, id] = [anySkill(), anyFeat()];
    const known = { term: { kind: "TERM_KIND_HAS_ENTITY", value: id } };
    return oneOf<Need>([
      { body: {}, meets: always },
      { body: {}, meets: always },
      { body: {}, meets: always },
      { body: TEXT_ONLY, meets: never },
      { body: TEXT_ONLY, meets: never },
      { body: FAILS, meets: never },
      { body: { prerequisites: UNSETTLED }, meets: never },
      { body: { prerequisites: { not: UNSETTLED } }, meets: never },
      { body: { prerequisites: { not: isTrained(name) } }, meets: always },
      { body: { prerequisites: { not: known } }, meets: always },
      {
        body: { prerequisites: isTrained(name) },
        meets: (r) => r.trained(name),
      },
      { body: { prerequisites: known }, meets: (r) => r.has(id) },
    ]);
  };
  // One pick that others contest, or one that nothing else grants often.
  const filling = (): string[] =>
    contested
      ? chance(0.4)
        ? [oneOf(["feat.f", "feat.g"])]
        : Array.from({ length: oneOf([1, 1, 1, 2, 3]) }, wanted)
      : Array.from({ length: oneOf([1, 1, 2, 3]) }, wanted);
  const gifts = (count: number, filled = 0.5): Gift[] =>
    Array.from({ length: count }, (_, i): Gift => {
      const id = `g${i}`;
      if (presets && chance(contested ? filled : 0.25))
        return {
          id,
          to: chance(0.5) ? "feat.gift" : "feat.once",
          free: false,
          preset: filling(),
          ...(conditions && chance(0.7) ? { when: held() } : {}),
        };
      return {
        id,
        to: chance(0.2) ? "item.orb" : rival(),
        free: chance(0.12),
        ...(conditions && chance(contested ? 0.7 : 0.4)
          ? { when: held() }
          : {}),
      };
    });
  const effectOf = (g: Gift): JsonObject => ({
    ...grantFixed(g.id, g.to, {
      ...(g.free ? { ignorePrerequisites: true } : {}),
      ...(g.to === "item.orb" && g.id === "g1" ? { separate: true } : {}),
      ...(g.preset === undefined
        ? {}
        : {
            presets: [
              {
                choiceId: "pick",
                picks: { picks: g.preset.map((entityId) => ({ entityId })) },
              },
            ],
          }),
    }),
    ...(g.when === undefined ? {} : { when: without(g.when) }),
  });
  const some = (id: string, count: number): JsonObject => {
    const set = choose(id, "FEAT");
    return {
      ...set,
      choiceSet: {
        ...(set["choiceSet"] as JsonObject),
        count: { constant: count },
      },
    };
  };
  const doubted = { body: TEXT_ONLY, meets: never };
  const made = feats.map((id, i) => ({
    id,
    need:
      contested && i === 0
        ? doubted
        : contested && chance(0.6)
          ? { body: {}, meets: always }
          : need(),
    repeatable: chance(contested ? 0.15 : 0.25),
    // A lineage feat that is granted and one that is picked contest one place.
    lineage:
      lineages &&
      chance(!contested ? 0.4 : ["feat.b", "feat.e"].includes(id) ? 0.8 : 0.15),
    gifts:
      contested && id === "feat.e"
        ? gifts(oneOf([1, 2]), 0.9)
        : gifts(oneOf([0, 1, 1, 2, 2])),
    trains: chance(0.6) ? anySkill() : undefined,
  }));
  const roots = [
    ...(contested ? [{ id: "g9", to: "feat.a", free: false }] : []),
    ...gifts(contested ? 4 : oneOf([2, 3, 4])),
  ];
  const picks = [...new Set([contested ? "feat.b" : wanted(), wanted()])];
  const mixed = <T>(list: readonly T[]): readonly T[] =>
    order === undefined ? list : shuffled(list, order);
  // The feat that others wait for comes first, or what waits for it stands in the first walk too.
  const rootsFirst = (list: readonly JsonObject[]): readonly JsonObject[] =>
    contested ? [...list.slice(0, 1), ...mixed(list.slice(1))] : mixed(list);
  const { file, ruleset } = character(
    mixed([
      ...["alpha", "beta", "gamma"].map((n) => skill(n, "ATTRIBUTE_WISDOM")),
      item("orb"),
      ...["feat.gift", "feat.once"].map((id) =>
        feat(id, "GENERAL", { repeatable: id === "feat.gift" }, [
          some("pick", 3),
          grantPicks("give", "pick"),
        ]),
      ),
      ...made.map((f) =>
        feat(
          f.id,
          "GENERAL",
          { ...f.need.body, ...(f.repeatable ? { repeatable: true } : {}) },
          [
            ...mixed(f.gifts.map(effectOf)),
            ...(f.trains === undefined
              ? []
              : [trainSkill("t", `skill.${f.trains}`)]),
          ],
          f.lineage ? LINEAGE : {},
        ),
      ),
    ]),
    {
      background: [
        ...rootsFirst(roots.map(effectOf)),
        some("two", 2),
        grantPicks("give", "two"),
      ],
      choices: [
        { slot: "background.fixture/two", level: 1, picks: mixed(picks) },
      ],
    },
  );
  return { file, ruleset, made, roots, plain: !lineages && !conditions };
}
