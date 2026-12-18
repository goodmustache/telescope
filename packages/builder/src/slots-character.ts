// The `character/*` slots the engine opens with the grant graph (BUILD-004 to BUILD-015). Phase A's three slots are
// `settleAttributes`' (attributes.ts).
import {
  EntityKind,
  FeatCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareStrings } from "./keys.ts";
import {
  CHARACTER,
  categoryName,
  dataProblem,
  entitiesOfKind,
  evalCount,
  featSlotDef,
  kindOf,
  progressionOf,
  rootPick,
  type SlotDef,
  show,
  untrainedSkillDef,
} from "./slots.ts";
import type { State } from "./state.ts";
import type { BuildProblem, Pick } from "./types.ts";
import { deityReads, worship } from "./worship.ts";

/** A root slot taking one entity of `kind` (BUILD-004). */
function rootDef(
  state: State,
  name: string,
  kind: EntityKind,
  accept: (e: Entity) => string | undefined,
): SlotDef {
  const judge = (pick: Pick): string | undefined => {
    if (typeof pick !== "string") return "the slot takes an entity";
    const e = state.entities.get(pick);
    if (e === undefined || kindOf(e) !== kind)
      return "it is not of the slot's kind";
    return accept(e);
  };
  return {
    key: `${CHARACTER}/${name}@1`,
    slot: `${CHARACTER}/${name}`,
    grantor: CHARACTER,
    kind: "entity",
    count: 1,
    optional: false,
    freeLore: false,
    loreTopics: [],
    distinctAcrossInstances: false,
    cost: () => 1,
    accept: judge,
    options: () =>
      entitiesOfKind(state, kind)
        .filter((e) => judge(e.id) === undefined)
        .map((e) => e.id),
  };
}

function characterBase(name: string): {
  key: string;
  slot: string;
  grantor: string;
} {
  return {
    key: `${CHARACTER}/${name}@1`,
    slot: `${CHARACTER}/${name}`,
    grantor: CHARACTER,
  };
}

function characterDefs(state: State, problems: BuildProblem[]): SlotDef[] {
  const defs: SlotDef[] = [];
  const none = (): undefined => undefined;

  // Rules: Starfinder Player Core › Introduction › Character Creation › Step 3: Select an Ancestry
  defs.push(rootDef(state, "ancestry", EntityKind.ANCESTRY, none));
  // Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Heritages
  // Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage
  // Modelling choice: an unset `ancestryId` is a versatile heritage, open to every ancestry (RULING-020).
  const ancestry = rootPick(state, "ancestry");
  defs.push(
    rootDef(state, "heritage", EntityKind.HERITAGE, (e) =>
      e.body.case === "heritage" &&
      e.body.value.ancestryId !== "" &&
      e.body.value.ancestryId !== ancestry?.id
        ? "it belongs to another ancestry"
        : undefined,
    ),
  );
  // Rules: Starfinder Player Core › Introduction › Character Creation › Step 4: Pick a Background
  defs.push(rootDef(state, "background", EntityKind.BACKGROUND, none));
  // Rules: Starfinder Player Core › Introduction › Character Creation › Step 5: Choose a Class
  defs.push(rootDef(state, "class", EntityKind.CLASS, none));

  const reads = deityReads(state);
  const { entities: worshipped, patron } = worship(state);
  const deities = worshipped.filter((e) => e.body.case === "deity");
  // Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Deity
  // Modelling choice: worship takes several deities and philosophies, and is required only when a granted effect
  // reads the deity, which a philosophy never satisfies (RULING-011, RULING-024).
  defs.push({
    ...characterBase("deity"),
    kind: "entity",
    optional: !reads.deity,
    freeLore: false,
    loreTopics: [],
    distinctAcrossInstances: false,
    cost: () => 1,
    options: () =>
      [
        ...entitiesOfKind(state, EntityKind.DEITY),
        ...entitiesOfKind(state, EntityKind.PHILOSOPHY),
      ]
        .map((e) => e.id)
        .toSorted(compareStrings),
    accept: (pick) => {
      const e = typeof pick === "string" ? state.entities.get(pick) : undefined;
      return e?.body.case === "deity" || e?.body.case === "philosophy"
        ? undefined
        : "it is not a deity or philosophy";
    },
    complete: (picks) =>
      !reads.deity ||
      picks.some(
        (p) =>
          typeof p === "string" && state.entities.get(p)?.body.case === "deity",
      ),
  });
  // Modelling choice: with several worshipped deities, the character names the patron every deity read uses
  // (RULING-024).
  if (deities.length >= 2) {
    const ids = deities.map((d) => d.id).toSorted(compareStrings);
    defs.push({
      ...characterBase("patron-deity"),
      kind: "entity",
      count: 1,
      optional: !reads.deity,
      freeLore: false,
      loreTopics: [],
      distinctAcrossInstances: false,
      cost: () => 1,
      options: () => ids,
      accept: (pick) =>
        typeof pick === "string" && ids.includes(pick)
          ? undefined
          : "it is not a worshipped deity",
    });
  }
  // Modelling choice: a deity that lists two divine skills leaves the pick to the character (RULING-023).
  if (
    reads.divineSkill &&
    patron?.body.case === "deity" &&
    patron.body.value.divineSkillIds.length > 1
  ) {
    const ids = patron.body.value.divineSkillIds;
    defs.push({
      ...characterBase("divine-skill"),
      kind: "skill",
      count: 1,
      optional: false,
      freeLore: false,
      loreTopics: [],
      distinctAcrossInstances: false,
      cost: () => 1,
      options: () => [...ids],
      accept: (pick) =>
        typeof pick === "string" && ids.includes(pick)
          ? undefined
          : "it is not a divine skill of the patron deity",
    });
  }

  const progression = progressionOf(state);
  const prog =
    progression?.body.case === "progression"
      ? progression.body.value
      : undefined;

  // Rules: Starfinder Player Core › Classes › Reading Class Entries › Initial Proficiencies
  // Modelling choice: the additional skills are any untrained skills or Lore topics (RULING-006).
  const cls = rootPick(state, "class");
  if (cls?.body.case === "class") {
    const n = evalCount(
      cls.body.value.additionalSkills,
      state,
      { entityId: cls.id },
      0,
    );
    if ("problem" in n) {
      problems.push(
        dataProblem(
          cls.id,
          `The additional skills of ${show(cls.id)} ${n.problem}.`,
          `${CHARACTER}/additional-skills@1`,
        ),
      );
    } else {
      const count = Math.max(0, n.value + state.attributes.intelligence);
      defs.push(
        untrainedSkillDef(
          state,
          { ...characterBase("additional-skills"), count },
          { skills: true, lore: true },
        ),
      );
    }
  }

  // Rules: Starfinder Player Core › Introduction › Leveling Up
  if (prog !== undefined) {
    const seen = new Map<FeatCategory, number>();
    for (const fs of prog.featSlots) {
      const n = (seen.get(fs.category) ?? 0) + 1;
      seen.set(fs.category, n);
      if (fs.level > state.level) continue;
      const name = `${categoryName(fs.category)}-feat-${n}`;
      defs.push(featSlotDef(state, characterBase(name), fs.category));
    }
  }
  return defs;
}

/** Every `character/*` slot on `state`, and the data problems found on the way. */
export function characterSlots(state: State): {
  defs: SlotDef[];
  problems: BuildProblem[];
} {
  const problems: BuildProblem[] = [];
  return { defs: characterDefs(state, problems), problems };
}
