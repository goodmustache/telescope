import {
  type DescField,
  type DescMessage,
  type JsonObject,
  clone,
  fromJson,
} from "@bufbuild/protobuf";
import { EffectSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { TermKindSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { SelectorTargetSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { describe, expect, it } from "vitest";
import { entityRefs, referenceFields } from "./refs.ts";
import { entity } from "./testing.ts";

/** The sorted references of an entity with the given fields. */
function refs(extra: JsonObject, id = "variant.sample"): string[] {
  return [...entityRefs(fromJson(EntitySchema, entity(id, extra)))].sort();
}

function effectRefs(effect: JsonObject): string[] {
  return refs({ effects: [{ activation: "ACTIVATION_PASSIVE", ...effect }] });
}

function predicateRefs(predicate: JsonObject): string[] {
  return effectRefs({ when: predicate });
}

/** An `Expr` that reads condition `name`. */
function reads(name: string): JsonObject {
  return {
    ref: { kind: "REF_KIND_CONDITION_VALUE", entityId: `condition.${name}` },
  };
}

/** A `Predicate` that tests for feat `name`. */
function has(name: string): JsonObject {
  return { term: { kind: "TERM_KIND_HAS_ENTITY", value: `feat.${name}` } };
}

const tb = (markdown: string): JsonObject => ({
  origin: "TEXT_ORIGIN_ORIGINAL",
  markdown,
});
const level: JsonObject = { ref: { kind: "REF_KIND_LEVEL" } };
const ac: JsonObject = { target: "SELECTOR_TARGET_AC" };

/** Every field of every message reachable from `Entity`. */
function reachableFields(): DescField[] {
  const seen = new Set<DescMessage>([EntitySchema]);
  for (const desc of seen) {
    for (const f of desc.fields) if (f.message) seen.add(f.message);
  }
  return [...seen].flatMap((d) => d.fields);
}

describe("referenceFields", () => {
  // model.md "Reference closure" names each of these by its JSON key. The one
  // closure key missing here is `targetId`, which is on Override, not Entity.
  const FIELDS: Readonly<Record<string, string>> = {
    "ActionBody.skillIds": "skillIds",
    "ArmorMatch.itemIds": "itemIds",
    "ArmorStats.groupId": "groupId",
    "BuiltIn.itemId": "itemId",
    "ChoiceFilter.prerequisiteSkillId": "prerequisiteSkillId",
    "ChoiceFilter.traditionId": "traditionId",
    "ClassAdvancement.featureIds": "featureIds",
    "ClassFeatureBody.classId": "classId",
    "ConditionBody.overrides": "overrides",
    "DamageAdjustment.damageTypeId": "damageTypeId",
    "DeityBody.divineSkillIds": "divineSkillIds",
    "EntityIdList.ids": "explicit.ids",
    "ExtraDamage.damageTypeId": "damageTypeId",
    "GrantEntity.entityId": "entityId",
    "GrantLanguage.fixed": "grantLanguage.fixed",
    "GrantPlace.itemId": "itemId",
    "GrantSense.senseId": "senseId",
    "GrantSpellcasting.spellIds": "spellIds",
    "GrantSpellcasting.traditionId": "traditionId",
    "HeritageBody.ancestryId": "ancestryId",
    "Immunity.conditionId": "conditionId",
    "Immunity.damageTypeId": "damageTypeId",
    "ItemBody.baseItemId": "baseItemId",
    "ItemMatch.hasInstalledIds": "hasInstalledIds",
    "ItemMatch.itemIds": "itemIds",
    "ModifyItem.damageTypeId": "damageTypeId",
    "ModifyItem.groupId": "groupId",
    "ModifySpellcasting.traditionId": "traditionId",
    "PresetPick.entityId": "entityId",
    "ProgressionBody.unarmedAttackIds": "unarmedAttackIds",
    "Ref.entityId": "entityId",
    "SetSpeed.movementId": "movementId",
    "SpellBody.traditions": "traditions",
    "SpellGrant.spellId": "spellId",
    "SubclassBody.classId": "classId",
    "WeaponDamage.damageTypeId": "damageTypeId",
    "WeaponMatch.damageTypeIds": "damageTypeIds",
    "WeaponMatch.groupIds": "groupIds",
    "WeaponMatch.itemIds": "itemIds",
    "WeaponMode.groupId": "groupId",
    "WeaponStats.groupId": "groupId",
  };
  const CLOSURE_KEYS = [
    "ancestryId",
    "baseItemId",
    "classId",
    "conditionId",
    "damageTypeId",
    "damageTypeIds",
    "divineSkillIds",
    "entityId",
    "explicit.ids",
    "featureIds",
    "grantLanguage.fixed",
    "groupId",
    "groupIds",
    "hasInstalledIds",
    "itemId",
    "itemIds",
    "movementId",
    "overrides",
    "prerequisiteSkillId",
    "senseId",
    "skillIds",
    "spellId",
    "spellIds",
    "traditionId",
    "traditions",
    "unarmedAttackIds",
  ];

  it("[RULESET-009] lists the fields with the entity-id pattern, without Entity.id", () => {
    expect(referenceFields()).toEqual(Object.keys(FIELDS));
  });

  it("[RULESET-009] covers the schema's closure keys", () => {
    expect([...new Set(Object.values(FIELDS))].sort()).toEqual(CLOSURE_KEYS);
  });

  it("[RULESET-009] leaves out only local slugs and source ids", () => {
    const listed = new Set(referenceFields());
    const others = reachableFields()
      .filter(
        (f) =>
          f.message === undefined &&
          /(^id|^slot|Ids?|Choice|^exclusiveGroups)$/.test(f.jsonName),
      )
      .map((f) => `${f.parent.name}.${f.jsonName}`)
      .filter((name) => !listed.has(name));
    expect(others.sort()).toEqual([
      "BuiltIn.id",
      "ChoiceFilter.matchesChoice",
      "ChoiceOption.id",
      "ChoicePreset.choiceId",
      "ChoicePreset.fromChoice",
      "ChoiceSet.id",
      "Effect.id",
      "Effect.toggleId",
      "Entity.id",
      "GrantEntity.choiceId",
      "GrantFeatPool.fromChoice",
      "GrantPlace.slot",
      "GrantProficiency.choiceId",
      "GrantSpellcasting.choiceIds",
      "GrantSpellcasting.id",
      "GrantSpellcasting.traditionChoice",
      "GrantSpells.choiceIds",
      "GrantSpells.replacesChoice",
      "ItemBody.exclusiveGroups",
      "ModifyItem.traitsChoice",
      "ModifySpellcasting.traditionChoice",
      "Provenance.sourceId",
      "Ref.choiceId",
      "Resource.id",
      "Slot.id",
      "SpellFilter.traditionChoice",
      "SpellcastingMatch.entryIds",
      "SpellcastingRef.entryId",
      "SubclassSlot.id",
      "Term.choiceId",
      "WeaponConfig.damageTypeChoice",
      "WeaponConfig.groupChoice",
      "WeaponConfig.traitsChoice",
      "WeaponMatch.fromChoice",
      "WeaponMode.id",
    ]);
  });

  it("[RULESET-009] handles every trait-name field, and leaves out only the trait body", () => {
    const traitFields = reachableFields()
      .filter((f) => /[tT]raits?$/.test(f.jsonName))
      .map((f) => `${f.parent.name}.${f.jsonName}`)
      .sort();
    // Handled in `conventionRefs` as `trait.<name>`; a field of `Trait` messages through each `Trait.name`.
    const HANDLED = [
      "AncestryBody.featTraits",
      "ArmorMatch.traits",
      "ChoiceFilter.traits",
      "ChoiceOption.trait",
      "ClassBody.classTrait",
      "Entity.traits",
      "GrantFeatPool.traits",
      "HeritageBody.featTraits",
      "Immunity.trait",
      "ItemMatch.traits",
      "ItemVariant.traits",
      "ModifyItem.addTraits",
      "ModifyItem.removeTraits",
      "ProgressionBody.lineageTrait",
      "Slot.occupantTraits",
      "SpellGrant.removeTraits",
      "SpellcastingMatch.featTraits",
      "WeaponMatch.traits",
      "WeaponMode.traits",
    ];
    // The `trait` body member holds a `TraitBody`, not a trait name.
    const EXCLUDED = ["Entity.trait"];
    expect(traitFields).toEqual([...HANDLED, ...EXCLUDED].sort());
  });

  it("[RULESET-009] has no map fields to derive from", () => {
    expect(reachableFields().filter((f) => f.fieldKind === "map")).toEqual([]);
  });
});

describe("entityRefs of a body", () => {
  const CASES: Readonly<
    Record<string, readonly [body: JsonObject, expected: string[]]>
  > = {
    ancestry: [{ hp: 8, featTraits: ["a", "b"] }, ["trait.a", "trait.b"]],
    heritage: [
      { ancestryId: "ancestry.a", featTraits: ["b"] },
      ["ancestry.a", "trait.b"],
    ],
    background: [{}, []],
    class: [
      {
        additionalSkills: reads("a"),
        advancement: [
          { level: 1, featureIds: ["class-feature.a", "class-feature.b"] },
          { level: 2, featureIds: ["class-feature.c"] },
        ],
        subclassSlots: [
          { id: "slot", label: "Slot", level: 1, subclassKind: "sample" },
        ],
        classTrait: "fighter",
      },
      [
        "class-feature.a",
        "class-feature.b",
        "class-feature.c",
        "condition.a",
        "trait.fighter",
      ],
    ],
    subclass: [{ classId: "class.a" }, ["class.a"]],
    classFeature: [{ classId: "class.a", level: 1 }, ["class.a"]],
    feat: [
      {
        prerequisites: has("a"),
        prerequisitesText: tb("feat.b"),
        trigger: tb("feat.c"),
      },
      ["feat.a"],
    ],
    skill: [{}, []],
    condition: [
      { overrides: ["condition.a", "condition.b"] },
      ["condition.a", "condition.b"],
    ],
    trait: [{}, []],
    progression: [
      {
        featSlots: [{ level: 1, category: "FEAT_CATEGORY_CLASS" }],
        lineageTrait: "a",
        unarmedAttackIds: ["item.a", "item.b"],
      },
      ["item.a", "item.b", "trait.a"],
    ],
    variant: [{}, []],
    spell: [
      { traditions: ["tradition.a", "tradition.b"] },
      ["tradition.a", "tradition.b"],
    ],
    language: [{}, []],
    sense: [{}, []],
    movement: [{}, []],
    damageType: [{}, []],
    weaponGroup: [{}, []],
    tradition: [{}, []],
    item: [
      {
        usage: "item.a",
        weapon: {
          category: "WEAPON_CATEGORY_SIMPLE",
          groupId: "weapon-group.a",
          damage: { dice: 1, die: 6, damageTypeId: "damage-type.a" },
          modes: [
            {
              id: "mode",
              label: "Mode",
              groupId: "weapon-group.b",
              damage: { dice: 1, die: 4, damageTypeId: "damage-type.b" },
              traits: [{ name: "a" }],
              when: has("a"),
            },
          ],
          launches: { items: { itemIds: ["item.a"] } },
        },
        armor: {
          category: "ARMOR_CATEGORY_LIGHT",
          allowedBeside: { itemIds: ["item.b"], traits: [{ name: "b" }] },
        },
        shield: { hardness: 3 },
        variants: [
          {
            grade: "ITEM_GRADE_TACTICAL",
            level: 2,
            traits: [{ name: "c" }],
            builtIn: [{ id: "part", itemId: "item.c" }],
          },
        ],
        slots: [
          {
            id: "slot",
            kind: "SLOT_KIND_STORAGE",
            accepts: [{ hasInstalledIds: ["item.d"] }],
            occupantTraits: [{ name: "d" }],
          },
        ],
        installHost: [{ itemIds: ["item.e"], traits: [{ name: "e" }] }],
        exclusiveGroups: ["group"],
        upgradesApplyTo: [
          {
            itemIds: ["item.f"],
            groupIds: ["weapon-group.c"],
            damageTypeIds: ["damage-type.c"],
            traits: [{ name: "f" }],
          },
        ],
        builtIn: [{ id: "part", itemId: "item.g" }],
        baseItemId: "item.h",
        strikeWhen: has("b"),
      },
      [
        "damage-type.a",
        "damage-type.b",
        "damage-type.c",
        "feat.a",
        "feat.b",
        "item.a",
        "item.b",
        "item.c",
        "item.d",
        "item.e",
        "item.f",
        "item.g",
        "item.h",
        "trait.a",
        "trait.b",
        "trait.c",
        "trait.d",
        "trait.e",
        "trait.f",
        "weapon-group.a",
        "weapon-group.b",
        "weapon-group.c",
      ],
    ],
    deity: [
      {
        divineAttributes: ["ATTRIBUTE_WISDOM", "ATTRIBUTE_CHARISMA"],
        divineSkillIds: ["skill.a", "skill.b"],
        sanctification: "SANCTIFICATION_CAN_EITHER",
        edicts: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "feat.a" }],
        anathema: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "feat.b" }],
        spells: [
          { spellId: "spell.a", rank: 1, removeTraits: ["a"] },
          { rank: 2, note: tb("spell.b") },
        ],
      },
      ["skill.a", "skill.b", "spell.a", "trait.a"],
    ],
    // Edicts and anathema are text only, so a philosophy names nothing.
    philosophy: [
      {
        edicts: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "feat.a" }],
        anathema: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "feat.b" }],
      },
      [],
    ],
    armorGroup: [{}, []],
    ritual: [
      {
        rank: 1,
        cast: { kind: "ACTION_KIND_ACTIVITY", activityText: "1 day" },
        cost: tb("item.a"),
        requirements: tb("feat.a"),
        secondaryCasters: tb("feat.b"),
        primaryCheck: tb("skill.a"),
        secondaryChecks: tb("skill.b"),
      },
      [],
    ],
    action: [
      {
        skillIds: ["skill.b", "skill.a"],
        trainedOnly: true,
        prerequisitesText: tb("feat.a"),
        trigger: tb("feat.b"),
        requirements: tb("skill.c"),
      },
      ["skill.a", "skill.b"],
    ],
    material: [{ grades: [{ grade: "MATERIAL_GRADE_LOW", level: 1 }] }, []],
  };

  it("[RULESET-009] has a case per body kind", () => {
    expect(Object.keys(CASES)).toEqual(
      EntitySchema.oneofs[0]!.fields.map((f) => f.jsonName),
    );
  });

  it.each(Object.entries(CASES))(
    "[RULESET-009] %s",
    (member, [body, expected]) => {
      expect(refs({ [member]: body }, `${member}.sample`)).toEqual(expected);
    },
  );

  it("[RULESET-009] none without a body", () => {
    expect([
      ...entityRefs(fromJson(EntitySchema, { id: "feat.sample" })),
    ]).toEqual([]);
  });
});

describe("entityRefs of an effect", () => {
  const CASES: Readonly<
    Record<string, readonly [effect: JsonObject, expected: string[]]>
  > = {
    modifier: [
      {
        selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.a" },
        bonusType: "BONUS_TYPE_STATUS",
        value: reads("a"),
        label: "feat.a",
      },
      ["condition.a", "skill.a"],
    ],
    note: [
      {
        selector: { target: "SELECTOR_TARGET_SPEED", key: "movement.a" },
        text: tb("feat.a"),
      },
      ["movement.a"],
    ],
    grantEntity: [{ entityId: "feat.a" }, ["feat.a"]],
    choiceSet: [
      {
        id: "pick",
        prompt: "feat.c",
        count: reads("a"),
        explicit: { ids: ["feat.a", "feat.b"] },
      },
      ["condition.a", "feat.a", "feat.b"],
    ],
    grantProficiency: [
      {
        selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.a" },
        rank: "PROFICIENCY_RANK_TRAINED",
      },
      ["skill.a"],
    ],
    attributeBoosts: [
      {
        fixed: ["ATTRIBUTE_STRENGTH"],
        chooseOneOf: [{ attributes: ["ATTRIBUTE_WISDOM"] }],
      },
      [],
    ],
    setSpeed: [
      { movementId: "movement.a", value: reads("a") },
      ["condition.a", "movement.a"],
    ],
    grantSense: [{ senseId: "sense.a" }, ["sense.a"]],
    grantLanguage: [
      { fixed: ["language.a", "language.b"], choiceCount: reads("a") },
      ["condition.a", "language.a", "language.b"],
    ],
    resource: [
      { id: "pool", max: reads("a"), recharge: "RECHARGE_DAILY" },
      ["condition.a"],
    ],
    resistance: [
      { damageTypeId: "damage-type.a", value: reads("a") },
      ["condition.a", "damage-type.a"],
    ],
    weakness: [
      { damageTypeId: "damage-type.a", value: reads("a") },
      ["condition.a", "damage-type.a"],
    ],
    immunity: [{ damageTypeId: "damage-type.a" }, ["damage-type.a"]],
    grantSpellcasting: [
      {
        id: "entry",
        traditionId: "tradition.a",
        kind: "SPELLCASTING_KIND_PREPARED",
        slots: [
          { rank: 1, count: reads("a") },
          { rank: 2, count: reads("b") },
        ],
        spellIds: ["spell.a", "spell.b"],
        choiceIds: ["pick"],
      },
      ["condition.a", "condition.b", "spell.a", "spell.b", "tradition.a"],
    ],
    grantFeatSlot: [{ level: 1, category: "FEAT_CATEGORY_CLASS" }, []],
    grantSanctification: [{}, ["trait.holy", "trait.unholy"]],
    grantFeatPool: [
      { traits: ["a", "b"], fromChoice: "pick" },
      ["trait.a", "trait.b"],
    ],
    grantSlot: [
      {
        slot: { id: "slot", kind: "SLOT_KIND_STORAGE" },
        items: { itemIds: ["item.a"] },
      },
      ["item.a"],
    ],
    modifyItem: [
      {
        items: { weapon: [{ itemIds: ["item.a"], fromChoice: "pick" }] },
        removeTraits: [{ name: "a" }],
        addTraits: [{ name: "b", value: "10" }],
        traitsChoice: "pick",
        damageTypeId: "damage-type.a",
        groupId: "weapon-group.a",
        extraDamage: [{ value: reads("a"), damageTypeId: "damage-type.b" }],
        strikeWhen: has("a"),
      },
      [
        "condition.a",
        "damage-type.a",
        "damage-type.b",
        "feat.a",
        "item.a",
        "trait.a",
        "trait.b",
        "weapon-group.a",
      ],
    ],
    weaponFamiliarity: [
      { weapon: [{ traits: [{ name: "a" }] }, { itemIds: ["item.a"] }] },
      ["item.a", "trait.a"],
    ],
    armorFamiliarity: [
      { armor: [{ traits: [{ name: "a" }] }, { itemIds: ["item.a"] }] },
      ["item.a", "trait.a"],
    ],
    mirrorProficiency: [
      {
        from: {
          target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
          key: "WEAPON_CATEGORY_SIMPLE",
        },
        to: {
          target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
          weapon: { itemIds: ["item.a"] },
        },
      },
      ["item.a"],
    ],
    grantHands: [{ add: 2 }, []],
    setSize: [{ size: "SIZE_SMALL" }, []],
    armorStrength: [{ penaltyAlternatives: ["ATTRIBUTE_CONSTITUTION"] }, []],
    grantSpells: [
      {
        entry: { entryId: "entry" },
        spells: [
          { spellId: "spell.a", removeTraits: ["a", "b"] },
          { spellId: "spell.b", note: tb("feat.a") },
        ],
        choiceIds: ["pick"],
        deitySpells: true,
        slots: [{ rank: 1, count: reads("a") }],
        replacesChoice: "other",
      },
      ["condition.a", "spell.a", "spell.b", "trait.a", "trait.b"],
    ],
    modifySpellcasting: [
      {
        match: {
          kind: "SPELLCASTING_KIND_PREPARED",
          featCategory: "FEAT_CATEGORY_CLASS",
          featTraits: ["a"],
        },
        traditionId: "tradition.a",
      },
      ["tradition.a", "trait.a"],
    ],
    grantAccess: [
      {
        items: [
          { itemIds: ["item.a"] },
          {
            weapon: [{ groupIds: ["weapon-group.a"], traits: [{ name: "a" }] }],
          },
        ],
      },
      ["item.a", "trait.a", "weapon-group.a"],
    ],
  };

  it("[RULESET-009] has a case per effect kind", () => {
    expect(Object.keys(CASES)).toEqual(
      EffectSchema.oneofs[0]!.fields.map((f) => f.jsonName),
    );
  });

  it.each(Object.entries(CASES))(
    "[RULESET-009] %s",
    (kind, [effect, expected]) => {
      expect(effectRefs({ [kind]: effect })).toEqual(expected);
    },
  );

  it("[RULESET-009] a choice filter names its tradition, traits and level condition", () => {
    const filter = {
      kind: "ENTITY_KIND_SPELL",
      traits: ["a", "b"],
      traitsMatch: "TRAITS_MATCH_ANY",
      maxLevel: reads("a"),
      traditionId: "tradition.a",
      matchesChoice: "other",
    };
    expect(effectRefs({ choiceSet: { id: "pick", filter } })).toEqual([
      "condition.a",
      "tradition.a",
      "trait.a",
      "trait.b",
    ]);
  });

  it("[RULESET-009] a choice filter names its item match, and an option its trait", () => {
    expect(
      effectRefs({
        choiceSet: {
          id: "pick",
          filter: {
            kind: "ENTITY_KIND_ITEM",
            item: { itemIds: ["item.a"], traits: [{ name: "a" }] },
          },
        },
      }),
    ).toEqual(["item.a", "trait.a"]);
    expect(
      effectRefs({
        choiceSet: {
          id: "pick",
          optionList: {
            options: [{ id: "one", label: "One", trait: { name: "b" } }],
          },
        },
      }),
    ).toEqual(["trait.b"]);
  });

  it("[RULESET-009] a granted item names its host, not its slot or the choices that configure it", () => {
    expect(
      effectRefs({
        grantEntity: {
          entityId: "item.a",
          place: { itemId: "item.b", slot: "slot" },
          weaponConfig: {
            damageTypeChoice: "type",
            groupChoice: "group",
            traitsChoice: "traits",
          },
        },
      }),
    ).toEqual(["item.a", "item.b"]);
  });

  it("[RULESET-009] a preset names its picked entities, not its choice ids or text picks", () => {
    const presets = [
      {
        choiceId: "pick",
        picks: {
          picks: [
            { entityId: "skill.a" },
            { lore: "feat.b" },
            { option: "feat.c" },
          ],
        },
      },
      { choiceId: "other", fromChoice: "pick" },
      { choiceId: "third", deityDivineSkill: true },
    ];
    expect(
      effectRefs({
        grantEntity: { entityId: "feat.a", presets, ignorePrerequisites: true },
      }),
    ).toEqual(["feat.a", "skill.a"]);
  });

  it("[RULESET-009] a proficiency's skill source and redundant grant", () => {
    const skill = { target: "SELECTOR_TARGET_SKILL" };
    expect(
      effectRefs({
        grantProficiency: {
          selector: skill,
          rank: "PROFICIENCY_RANK_TRAINED",
          choiceId: "pick",
          onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
          redundantGrant: { entityId: "feat.a" },
        },
      }),
    ).toEqual(["feat.a"]);
    expect(
      effectRefs({
        grantProficiency: {
          selector: skill,
          rank: "PROFICIENCY_RANK_TRAINED",
          deityDivineSkill: true,
        },
      }),
    ).toEqual([]);
  });

  it("[RULESET-009] an option list's option ids are local; its conditions are read", () => {
    const optionList = {
      options: [
        { id: "a", label: "feat.x", cost: 2, when: has("a") },
        { id: "b", label: "B" },
      ],
    };
    expect(
      effectRefs({
        choiceSet: {
          id: "pick",
          budget: reads("a"),
          optional: true,
          optionList,
        },
      }),
    ).toEqual(["condition.a", "feat.a"]);
  });

  it("[RULESET-009] an immunity names a condition or a trait", () => {
    expect(effectRefs({ immunity: { conditionId: "condition.a" } })).toEqual([
      "condition.a",
    ]);
    expect(effectRefs({ immunity: { trait: "a" } })).toEqual(["trait.a"]);
  });

  it("[RULESET-009] collects every effect, once per id", () => {
    const grant = (entityId: string): JsonObject => ({
      activation: "ACTIVATION_PASSIVE",
      grantEntity: { entityId },
    });
    expect(
      refs({ effects: [grant("feat.a"), grant("feat.b"), grant("feat.a")] }),
    ).toEqual(["feat.a", "feat.b"]);
  });

  it("[RULESET-009] local ids are not references", () => {
    expect(
      effectRefs({
        id: "local",
        activation: "ACTIVATION_TOGGLED",
        toggleId: "toggle",
        label: "feat.a",
        grantEntity: { choiceId: "pick" },
      }),
    ).toEqual([]);
  });
});

describe("entityRefs of the envelope", () => {
  it("[RULESET-009] trait names, and not the id, name, text or provenance", () => {
    expect(
      refs({
        name: "feat.a",
        text: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "feat.b" }],
        provenance: { sourceId: "feat.c", releaseDate: "2030-01-01" },
        traits: [{ name: "a", value: "feat.d" }, { name: "b" }],
      }),
    ).toEqual(["trait.a", "trait.b"]);
  });

  it("[RULESET-009] an entity may refer to itself", () => {
    expect(
      refs({ condition: { overrides: ["condition.a"] } }, "condition.a"),
    ).toEqual(["condition.a"]);
  });
});

describe("entityRefs of a selector", () => {
  const TARGETS = SelectorTargetSchema.values
    .filter((v) => v.number !== 0)
    .map((v) => v.name);
  const ENTITY_KEY = [
    "SELECTOR_TARGET_SKILL",
    "SELECTOR_TARGET_STRIKE_ATTACK",
    "SELECTOR_TARGET_STRIKE_DAMAGE",
    "SELECTOR_TARGET_SPEED",
  ];

  it.each(TARGETS)("[RULESET-009] key of %s", (target) => {
    expect(
      effectRefs({
        note: {
          selector: { target, key: "x.a" },
          text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Sample." },
        },
      }),
    ).toEqual(ENTITY_KEY.includes(target) ? ["x.a"] : []);
  });

  it.each(ENTITY_KEY)("[RULESET-009] no key of %s", (target) => {
    expect(
      effectRefs({
        note: {
          selector: { target },
          text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Sample." },
        },
      }),
    ).toEqual([]);
    expect(
      effectRefs({
        note: {
          selector: { target, key: "" },
          text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Sample." },
        },
      }),
    ).toEqual([]);
  });
});

describe("entityRefs of a selector's match", () => {
  it.each([
    ["SELECTOR_TARGET_STRIKE_ATTACK", "weapon"],
    ["SELECTOR_TARGET_ARMOR_PROFICIENCY", "armor"],
  ])("[RULESET-009] %s by %s", (target, member) => {
    expect(
      effectRefs({
        modifier: {
          selector: {
            target,
            [member]: { itemIds: ["item.a"], traits: [{ name: "a" }] },
          },
        },
      }),
    ).toEqual(["item.a", "trait.a"]);
  });
});

describe("entityRefs of a predicate", () => {
  const KINDS = TermKindSchema.values
    .filter((v) => v.number !== 0)
    .map((v) => v.name);
  const ENTITY_VALUE = [
    "TERM_KIND_SELF_CONDITION",
    "TERM_KIND_HAS_ENTITY",
    "TERM_KIND_WEAPON_GROUP",
    "TERM_KIND_CHOICE_EQUALS",
  ];
  const TRAIT_VALUE = [
    "TERM_KIND_SELF_TRAIT",
    "TERM_KIND_EFFECT_TRAIT",
    "TERM_KIND_ACTION_TRAIT",
    "TERM_KIND_ITEM_TRAIT",
    "TERM_KIND_TARGET_TRAIT",
  ];

  it.each(KINDS)("[RULESET-009] value of %s", (kind) => {
    const expected = ENTITY_VALUE.includes(kind)
      ? ["x.a"]
      : TRAIT_VALUE.includes(kind)
        ? ["trait.x.a"]
        : [];
    expect(
      predicateRefs({ term: { kind, value: "x.a", choiceId: "pick" } }),
    ).toEqual(expected);
  });

  it.each(KINDS)("[RULESET-009] no value of %s", (kind) => {
    expect(predicateRefs({ term: { kind } })).toEqual([]);
    expect(predicateRefs({ term: { kind, value: "" } })).toEqual([]);
  });

  it("[RULESET-009] choice-option and has-kind terms name nothing", () => {
    expect(
      predicateRefs({
        all: {
          items: [
            {
              term: {
                kind: "TERM_KIND_CHOICE_OPTION",
                choiceId: "pick",
                value: "feat.a",
              },
            },
            {
              term: {
                kind: "TERM_KIND_HAS_KIND",
                entityKind: "ENTITY_KIND_DEITY",
              },
            },
          ],
        },
      }),
    ).toEqual([]);
  });

  it("[RULESET-009] a gear term's item match", () => {
    expect(
      predicateRefs({
        term: {
          kind: "TERM_KIND_GEAR",
          items: { itemIds: ["item.a"], traits: [{ name: "a" }] },
        },
      }),
    ).toEqual(["item.a", "trait.a"]);
  });

  it("[RULESET-009] a proficiency term's selector", () => {
    expect(
      predicateRefs({
        term: {
          kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
          selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.a" },
          rank: "PROFICIENCY_RANK_EXPERT",
        },
      }),
    ).toEqual(["skill.a"]);
  });

  it("[RULESET-009] nested predicates and compared expressions", () => {
    const compare = { lhs: reads("a"), op: "COMPARE_OP_GE", rhs: reads("b") };
    const any = { any: { items: [has("a"), { not: { not: has("b") } }] } };
    expect(
      predicateRefs({ all: { items: [any, { compare }, has("c")] } }),
    ).toEqual(["condition.a", "condition.b", "feat.a", "feat.b", "feat.c"]);
  });
});

describe("entityRefs of an expression", () => {
  const modifier = (value: JsonObject): string[] =>
    effectRefs({
      modifier: { selector: ac, bonusType: "BONUS_TYPE_ITEM", value },
    });

  it("[RULESET-009] operators and level tables, nested", () => {
    const table = {
      levelTable: {
        entries: [
          { minLevel: 1, value: reads("a") },
          {
            minLevel: 5,
            value: {
              op: { operator: "OPERATOR_MAX", args: [level, reads("b")] },
            },
          },
        ],
      },
    };
    expect(
      modifier({ op: { operator: "OPERATOR_ADD", args: [reads("c"), table] } }),
    ).toEqual(["condition.a", "condition.b", "condition.c"]);
  });

  it("[RULESET-009] constants and other refs name nothing", () => {
    expect(modifier({ constant: 1 })).toEqual([]);
    expect(modifier(level)).toEqual([]);
    expect(
      modifier({ ref: { kind: "REF_KIND_CHOICE", choiceId: "pick" } }),
    ).toEqual([]);
  });
});

describe("entityRefs", () => {
  it("[RULESET-009] empty strings are not references", () => {
    expect(refs({ heritage: { ancestryId: "" } }, "heritage.sample")).toEqual(
      [],
    );
    expect(
      refs({ spell: { traditions: ["", "tradition.a"] } }, "spell.sample"),
    ).toEqual(["tradition.a"]);
    expect(refs({ traits: [{ name: "" }] })).toEqual([]);
    expect(effectRefs({ immunity: { trait: "" } })).toEqual([]);
    expect(refs({ ancestry: { featTraits: [""] } }, "ancestry.sample")).toEqual(
      [],
    );
    expect(
      refs({ progression: { lineageTrait: "" } }, "progression.sample"),
    ).toEqual([]);
    expect(refs({ class: { classTrait: "" } }, "class.sample")).toEqual([]);
    expect(effectRefs({ grantFeatPool: { traits: [""] } })).toEqual([]);
    expect(
      effectRefs({
        choiceSet: { filter: { kind: "ENTITY_KIND_FEAT", traits: [""] } },
      }),
    ).toEqual([]);
  });

  it("[RULESET-011] does not change the entity", () => {
    const given = fromJson(
      EntitySchema,
      entity("feat.sample", {
        feat: { prerequisites: has("a") },
        traits: [{ name: "a" }],
      }),
    );
    const before = clone(EntitySchema, given);
    entityRefs(given);
    expect(given).toEqual(before);
  });
});
