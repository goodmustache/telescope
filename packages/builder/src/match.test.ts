import {
  ItemGrade,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { ItemKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  armorMatch,
  armorView,
  attackView,
  CONTEXT,
  itemBody,
  itemMatch,
  itemView,
  traits,
  weaponMatch,
  ungradedView,
} from "../test/fixtures/match.ts";
import {
  armorMatches,
  type AttackView,
  itemKinds,
  itemMatches,
  type ItemView,
  type MatchContext,
  strikeViews,
  weaponMatches,
  isPicked,
} from "./match.ts";

const weapon = (
  json: JsonObject,
  attack: Partial<AttackView> = {},
  ctx: Partial<MatchContext> = {},
) =>
  weaponMatches(weaponMatch(json), attackView(attack), { ...CONTEXT, ...ctx });
const armor = (json: JsonObject, view: ItemView) =>
  armorMatches(armorMatch(json), view);
const item = (
  json: JsonObject,
  view: ItemView,
  ctx: Partial<MatchContext> = {},
) => itemMatches(itemMatch(json), view, { ...CONTEXT, ...ctx });

const UNARMED = { category: WeaponCategory.UNARMED } as const;

describe("WeaponMatch [BUILD-031]", () => {
  it("[BUILD-031] no category means every weapon and no unarmed attack, unless it is included", () => {
    expect(weapon({})).toBe(true);
    expect(weapon({}, { category: WeaponCategory.ADVANCED })).toBe(true);
    expect(weapon({}, UNARMED)).toBe(false);
    expect(
      weapon(
        { traits: [{ name: "agile" }] },
        {
          ...UNARMED,
          traits: traits("agile"),
        },
      ),
    ).toBe(false);
    expect(weapon({ includeUnarmed: true }, UNARMED)).toBe(true);
    expect(weapon({ includeUnarmed: true })).toBe(true);
  });

  it("[BUILD-031] categories are any-of, and the unarmed category names unarmed attacks", () => {
    const either = {
      categories: ["WEAPON_CATEGORY_SIMPLE", "WEAPON_CATEGORY_MARTIAL"],
    };
    expect(weapon(either)).toBe(true);
    expect(weapon(either, { category: WeaponCategory.ADVANCED })).toBe(false);
    expect(weapon(either, UNARMED)).toBe(false);
    const unarmed = { categories: ["WEAPON_CATEGORY_UNARMED"] };
    expect(weapon(unarmed, UNARMED)).toBe(true);
    expect(weapon(unarmed)).toBe(false);
  });

  it("[BUILD-031] traits match by name, any of them unless all are asked for, and by value when the match has one", () => {
    const both = { traits: [{ name: "analog" }, { name: "agile" }] };
    const all = { ...both, traitsMatch: "TRAIT_MODE_ALL" };
    const any = { ...both, traitsMatch: "TRAIT_MODE_ANY" };
    const one = { traits: traits("analog") };
    const two = { traits: traits("analog", "agile", "thrown:10") };
    expect([weapon(both), weapon(both, one), weapon(both, two)]).toEqual([
      false,
      true,
      true,
    ]);
    expect([weapon(any), weapon(any, one)]).toEqual([false, true]);
    expect([weapon(all, one), weapon(all, two)]).toEqual([false, true]);
    expect(weapon({ traitsMatch: "TRAIT_MODE_ALL" })).toBe(true);
    expect(weapon({ traits: [{ name: "thrown" }] }, two)).toBe(true);
    expect(weapon({ traits: [{ name: "thrown", value: "10" }] }, two)).toBe(
      true,
    );
    expect(weapon({ traits: [{ name: "thrown", value: "20" }] }, two)).toBe(
      false,
    );
  });

  it("[BUILD-031] range is the Strike's own, so a thrown Strike of a melee weapon is ranged", () => {
    const ranged = { range: "WEAPON_RANGE_RANGED" };
    const melee = { range: "WEAPON_RANGE_MELEE" };
    const blade = itemView({ weapon: { category: "WEAPON_CATEGORY_SIMPLE" } });
    expect(weapon(ranged, { item: blade, range: "ranged" })).toBe(true);
    expect(weapon(ranged, { item: blade, range: "melee" })).toBe(false);
    expect(weapon(melee, { range: "melee" })).toBe(true);
    expect(weapon(melee, { range: "ranged" })).toBe(false);
  });

  it("[BUILD-031] hands, groups and damage types narrow a match", () => {
    expect([weapon({ hands: 1 }), weapon({ hands: 2 })]).toEqual([true, false]);
    expect(
      weapon({ groupIds: ["weapon-group.laser", "weapon-group.sniper"] }),
    ).toBe(true);
    expect(weapon({ groupIds: ["weapon-group.laser"] })).toBe(false);
    expect(
      weapon({ damageTypeIds: ["damage-type.cold", "damage-type.fire"] }),
    ).toBe(true);
    expect(weapon({ damageTypeIds: ["damage-type.cold"] })).toBe(false);
  });

  it("[BUILD-031] item ids match the item and every item based on it", () => {
    const listed = { itemIds: ["item.other", "item.base"] };
    const of = (itemId: string, baseItemId?: string) => ({
      item: itemView(
        {},
        { itemId, ...(baseItemId === undefined ? {} : { baseItemId }) },
      ),
    });
    expect(weapon(listed, of("item.base"))).toBe(true);
    expect(weapon(listed, of("item.special", "item.base"))).toBe(true);
    expect(weapon(listed, of("item.special"))).toBe(false);
  });

  it("[BUILD-031] a choice matches what was picked, and nothing while nothing is", () => {
    const chosen = { fromChoice: "favorite" };
    const picks = (id: string) =>
      id === "favorite" ? ["item.other", "item.sample"] : [];
    expect(weapon(chosen, {}, { picks })).toBe(true);
    expect(weapon({ fromChoice: "another" }, {}, { picks })).toBe(false);
    expect(weapon(chosen)).toBe(false);
    const special = itemView(
      {},
      { itemId: "item.special", baseItemId: "item.sample" },
    );
    expect(weapon(chosen, { item: special }, { picks })).toBe(true);
  });

  it("[BUILD-035] an item pick is every copy of the item, an owned pick the one at its address", () => {
    const copy = itemView({}, { address: "sample-1" });
    expect(isPicked(["item.sample"], copy)).toBe(true);
    expect(isPicked([{ owned: "sample-1" }], copy)).toBe(true);
    expect(isPicked([{ owned: "sample-2" }], copy)).toBe(false);
    expect(isPicked([{ owned: "sample-1" }], itemView())).toBe(false);
    expect(isPicked([], copy)).toBe(false);
  });

  it("[BUILD-031] host matches only the item that holds the effect's own item", () => {
    expect(weapon({ host: true }, {}, { self: true })).toBe(true);
    expect(weapon({ host: true })).toBe(false);
    expect(weapon({ host: true }, {}, { host: attackView().item })).toBe(false);
    expect(weapon({}, {}, { self: true })).toBe(true);
  });

  it("[BUILD-031] the fields of one match combine as and", () => {
    const gun = {
      categories: ["WEAPON_CATEGORY_MARTIAL"],
      range: "WEAPON_RANGE_RANGED",
      traits: [{ name: "analog" }],
    };
    const analog = { traits: traits("analog") };
    expect(weapon(gun, analog)).toBe(true);
    expect(weapon(gun, { ...analog, range: "melee" })).toBe(false);
    expect(weapon(gun, { traits: traits("tech") })).toBe(false);
    expect(weapon(gun, { ...analog, category: WeaponCategory.SIMPLE })).toBe(
      false,
    );
  });
});

describe("ArmorMatch [BUILD-031]", () => {
  it("[BUILD-031] no category means every armor, a flight suit too, and only armor", () => {
    expect(armor({}, armorView("HEAVY"))).toBe(true);
    expect(armor({}, armorView("UNARMORED"))).toBe(true);
    expect(
      armor({}, itemView({ weapon: { category: "WEAPON_CATEGORY_SIMPLE" } })),
    ).toBe(false);
  });

  it("[BUILD-031] categories, traits and item ids narrow an armor match, as for weapons", () => {
    const worn = {
      categories: ["ARMOR_CATEGORY_LIGHT", "ARMOR_CATEGORY_MEDIUM"],
    };
    expect(armor(worn, armorView("MEDIUM"))).toBe(true);
    expect(armor(worn, armorView("UNARMORED"))).toBe(false);
    const listed = { itemIds: ["item.base"] };
    expect(armor(listed, armorView("LIGHT"))).toBe(false);
    expect(armor(listed, armorView("LIGHT", { baseItemId: "item.base" }))).toBe(
      true,
    );
    const both = {
      traits: [{ name: "tech" }, { name: "bulwark" }],
      traitsMatch: "TRAIT_MODE_ALL",
    };
    expect(armor(both, armorView("HEAVY", { traits: traits("tech") }))).toBe(
      false,
    );
    const full = armorView("HEAVY", { traits: traits("tech", "bulwark") });
    expect(armor(both, full)).toBe(true);
    expect(armor({ ...both, ...worn }, full)).toBe(false);
  });

  it("[BUILD-031] removable leaves out armor that is part of the body", () => {
    const scales = itemView({
      armor: { category: "ARMOR_CATEGORY_MEDIUM", exclusive: true },
    });
    expect(armor({ removable: true }, scales)).toBe(false);
    expect(armor({}, scales)).toBe(true);
    expect(armor({ removable: true }, armorView("UNARMORED"))).toBe(true);
  });
});

describe("item kinds [BUILD-031]", () => {
  it.each<[string, JsonObject, ItemKind[]]>([
    [
      "weapon statistics",
      { weapon: { category: "WEAPON_CATEGORY_SIMPLE" } },
      [ItemKind.WEAPON],
    ],
    [
      "armor statistics",
      { armor: { category: "ARMOR_CATEGORY_LIGHT" } },
      [ItemKind.ARMOR],
    ],
    ["shield statistics", { shield: {} }, [ItemKind.SHIELD]],
    ["the augmentation flag", { augmentation: true }, [ItemKind.AUGMENTATION]],
    [
      "an upgrade slot",
      { installsInto: ["SLOT_KIND_UPGRADE"] },
      [ItemKind.UPGRADE],
    ],
    ["a charm slot", { installsInto: ["SLOT_KIND_CHARM"] }, [ItemKind.UPGRADE]],
    [
      "storage and the mounts",
      {
        installsInto: [
          "SLOT_KIND_STORAGE",
          "SLOT_KIND_WEAPON_MOUNT",
          "SLOT_KIND_SHIELD_MOUNT",
        ],
      },
      [ItemKind.OTHER],
    ],
    [
      "its own storage",
      { slots: [{ id: "main", kind: "SLOT_KIND_STORAGE" }] },
      [ItemKind.CONTAINER],
    ],
    [
      "its own upgrade slot",
      { slots: [{ id: "main", kind: "SLOT_KIND_UPGRADE" }] },
      [ItemKind.OTHER],
    ],
    ["nothing", {}, [ItemKind.OTHER]],
    [
      "several",
      {
        weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
        shield: {},
        installsInto: ["SLOT_KIND_UPGRADE"],
      },
      [ItemKind.WEAPON, ItemKind.SHIELD, ItemKind.UPGRADE],
    ],
  ])("[BUILD-031] an item with %s", (_, body, kinds) => {
    expect([...itemKinds(itemBody(body))]).toEqual(kinds);
  });
});

describe("strikeViews [BUILD-031]", () => {
  it("[BUILD-031] a mode has the type of its own range, 0 being melee, or the weapon's when it sets none", () => {
    const ranges = (range: number) =>
      strikeViews(
        itemView({
          weapon: {
            category: "WEAPON_CATEGORY_SIMPLE",
            range,
            modes: [
              { id: "same", label: "Same" },
              { id: "near", label: "Near", range: 0 },
              { id: "far", label: "Far", range: 40 },
            ],
          },
        }),
      ).map((a) => a.range);
    expect(ranges(0)).toEqual(["melee", "melee", "melee", "ranged"]);
    expect(ranges(30)).toEqual(["ranged", "ranged", "melee", "ranged"]);
    expect(strikeViews(itemView())).toEqual([]);
  });
});

describe("ItemMatch [BUILD-031]", () => {
  const blade = itemView({
    hands: 1,
    weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
  });

  it("[BUILD-031] an empty match takes every item", () => {
    expect(item({}, itemView())).toBe(true);
    expect(item({}, armorView("HEAVY"))).toBe(true);
  });

  it("[BUILD-031] kinds are any-of", () => {
    const gear = { kinds: ["ITEM_KIND_ARMOR", "ITEM_KIND_WEAPON"] };
    expect(item(gear, blade)).toBe(true);
    expect(item(gear, itemView())).toBe(false);
  });

  it("[BUILD-031] installsOn tells an armor upgrade from a weapon upgrade by its printed hosts", () => {
    const upgrade = (kind: string) =>
      itemView({
        installsInto: ["SLOT_KIND_UPGRADE"],
        installHost: [{ kinds: [kind] }],
      });
    const onArmor = { installsOn: ["ITEM_KIND_ARMOR"] };
    expect(item(onArmor, upgrade("ITEM_KIND_ARMOR"))).toBe(true);
    expect(item(onArmor, upgrade("ITEM_KIND_WEAPON"))).toBe(false);
    expect(item(onArmor, itemView())).toBe(false);
    const byStats = (host: JsonObject) =>
      itemView({ installsInto: ["SLOT_KIND_UPGRADE"], installHost: [host] });
    expect(item(onArmor, byStats({ armor: [{}] }))).toBe(true);
    expect(item(onArmor, byStats({ weapon: [{}] }))).toBe(false);
  });

  it("[BUILD-031] installsOn takes an upgrade whose installHost limits neither the kind nor the statistics of its host", () => {
    const onArmor = { installsOn: ["ITEM_KIND_ARMOR"] };
    const upgrade = (installHost: JsonObject[]) =>
      itemView({ installsInto: ["SLOT_KIND_UPGRADE"], installHost });
    const onWeapon = { kinds: ["ITEM_KIND_WEAPON"] };
    expect(item(onArmor, upgrade([]))).toBe(true);
    expect(item(onArmor, upgrade([{ maxLevel: 3 }]))).toBe(true);
    expect(item(onArmor, upgrade([onWeapon, { maxLevel: 3 }]))).toBe(true);
    expect(item(onArmor, upgrade([onWeapon]))).toBe(false);
    expect(item(onArmor, itemView({ installHost: [] }))).toBe(false);
  });

  it.each([
    "STONE",
    "CHARM",
    "STORAGE",
    "WEAPON_MOUNT",
    "SHIELD_MOUNT",
    "POTENCY_CRYSTAL",
    "STRIKING_CRYSTAL",
    "ORBITAL_CRYSTAL",
  ])(
    "[BUILD-031] installsOn takes nothing that goes only into a slot of kind %s, whatever host it asks for",
    (kind) => {
      const onArmor = { installsOn: ["ITEM_KIND_ARMOR"] };
      const into = (installsInto: string[], installHost: JsonObject[]) =>
        itemView({ installsInto, installHost });
      const other = `SLOT_KIND_${kind}`;
      expect(item(onArmor, into([other], []))).toBe(false);
      expect(
        item(onArmor, into([other], [{ kinds: ["ITEM_KIND_ARMOR"] }])),
      ).toBe(false);
      expect(item(onArmor, into([other, "SLOT_KIND_UPGRADE"], []))).toBe(true);
    },
  );

  it("[BUILD-031] any of the weapon matches is enough, on weapons only", () => {
    const either = { weapon: [{ hands: 2 }, { hands: 1 }] };
    expect(item(either, blade)).toBe(true);
    expect(item({ weapon: [{ hands: 2 }] }, blade)).toBe(false);
    expect(item({ weapon: [{}] }, armorView("LIGHT"))).toBe(false);
  });

  it("[BUILD-031] any of the armor matches is enough, on armor only", () => {
    const either = {
      armor: [
        { categories: ["ARMOR_CATEGORY_HEAVY"] },
        { categories: ["ARMOR_CATEGORY_LIGHT"] },
      ],
    };
    expect(item(either, armorView("LIGHT"))).toBe(true);
    expect(item(either, armorView("MEDIUM"))).toBe(false);
    expect(item({ armor: [{}] }, blade)).toBe(false);
  });

  it("[BUILD-031] an item's range is its printed type, whatever its traits and modes", () => {
    const ranged = { weapon: [{ range: "WEAPON_RANGE_RANGED" }] };
    const melee = { weapon: [{ range: "WEAPON_RANGE_MELEE" }] };
    const thrown = itemView(
      {
        weapon: {
          category: "WEAPON_CATEGORY_SIMPLE",
          modes: [{ id: "shot", label: "Shot", range: 20 }],
        },
      },
      { traits: traits("thrown:10") },
    );
    expect([item(ranged, thrown), item(melee, thrown)]).toEqual([false, true]);
    expect(
      item(
        ranged,
        itemView({ weapon: { category: "WEAPON_CATEGORY_SIMPLE", range: 30 } }),
      ),
    ).toBe(true);
    const cone = itemView({
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        area: { shape: "AREA_SHAPE_CONE", size: 15 },
      },
    });
    expect([item(ranged, cone), item(melee, cone)]).toEqual([true, false]);
  });

  it("[BUILD-031] damage types, groups and traits match the base statistics or one mode", () => {
    const dual = itemView(
      {
        weapon: {
          category: "WEAPON_CATEGORY_SIMPLE",
          groupId: "weapon-group.sniper",
          damage: { dice: 1, die: 8, damageTypeId: "damage-type.piercing" },
          modes: [
            {
              id: "beam",
              label: "Beam",
              groupId: "weapon-group.laser",
              damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
              traits: [{ name: "agile" }],
            },
            { id: "plain", label: "Plain" },
          ],
        },
      },
      { traits: traits("analog") },
    );
    const of = (m: JsonObject) => item({ weapon: [m] }, dual);
    expect(of({ groupIds: ["weapon-group.sniper"] })).toBe(true);
    expect(of({ groupIds: ["weapon-group.laser"] })).toBe(true);
    expect(of({ groupIds: ["weapon-group.plasma"] })).toBe(false);
    expect(of({ damageTypeIds: ["damage-type.piercing"] })).toBe(true);
    expect(of({ damageTypeIds: ["damage-type.fire"] })).toBe(true);
    expect(of({ traits: [{ name: "agile" }] })).toBe(true);
    expect(of({ traits: [{ name: "analog" }] })).toBe(true);
    // One mode has the whole configuration, so a laser that deals piercing damage isn't there.
    expect(
      of({
        groupIds: ["weapon-group.laser"],
        damageTypeIds: ["damage-type.piercing"],
      }),
    ).toBe(false);
  });

  it("[BUILD-031] traits and item ids narrow an item match, as for weapons", () => {
    const view = itemView(
      {},
      { traits: traits("tech"), baseItemId: "item.base" },
    );
    const both = { traits: [{ name: "tech" }, { name: "light" }] };
    expect(item(both, view)).toBe(true);
    expect(item({ ...both, traitsMatch: "TRAIT_MODE_ALL" }, view)).toBe(false);
    expect(item({ itemIds: ["item.base"] }, view)).toBe(true);
    expect(item({ itemIds: ["item.else"] }, view)).toBe(false);
  });

  it("[BUILD-031] grades are any-of, and an item without a grade has none of them", () => {
    const fine = { grades: ["ITEM_GRADE_TACTICAL", "ITEM_GRADE_ADVANCED"] };
    expect(item(fine, itemView({}, { grade: ItemGrade.TACTICAL }))).toBe(true);
    expect(item(fine, itemView({}, { grade: ItemGrade.COMMERCIAL }))).toBe(
      false,
    );
    expect(item(fine, ungradedView())).toBe(false);
    expect(item({}, ungradedView())).toBe(true);
  });

  it("[BUILD-031] maxLevel and levelAtMostCharacter bound the view's level", () => {
    const at = (level: number) => itemView({}, { level });
    expect([
      item({ maxLevel: 2 }, at(2)),
      item({ maxLevel: 2 }, at(3)),
    ]).toEqual([true, false]);
    const own = { levelAtMostCharacter: true };
    expect(item(own, at(3), { characterLevel: 3 })).toBe(true);
    expect(item(own, at(4), { characterLevel: 3 })).toBe(false);
  });

  it("[BUILD-031] Bulk bounds compare the printed Bulk, light between negligible and 1", () => {
    const of = (bulk: JsonObject) => itemView({ bulk });
    const light = of({ kind: "BULK_KIND_LIGHT" });
    const none = of({ kind: "BULK_KIND_NEGLIGIBLE" });
    const one = of({ kind: "BULK_KIND_VALUE", value: 1 });
    const two = of({ kind: "BULK_KIND_VALUE", value: 2 });
    const max = { maxBulk: { kind: "BULK_KIND_LIGHT" } };
    const min = { minBulk: { kind: "BULK_KIND_VALUE", value: 1 } };
    const views = [none, light, one, two, itemView()];
    expect(views.map((v) => item(max, v))).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
    expect(views.map((v) => item(min, v))).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
    expect(item({ ...min, maxBulk: min.minBulk }, one)).toBe(true);
    expect(item({ ...min, maxBulk: min.minBulk }, two)).toBe(false);
    const suit = itemView({
      armor: { category: "ARMOR_CATEGORY_LIGHT" },
      bulk: { kind: "BULK_KIND_VALUE", value: 1 },
    });
    expect(item({ maxBulk: min.minBulk }, suit)).toBe(true);
  });

  it("[BUILD-031] a set maxLevel or maxPrice of 0 is a limit of 0", () => {
    const at = (level: number) => itemView({}, { level });
    expect(item({ maxLevel: 0 }, at(0))).toBe(true);
    expect(item({ maxLevel: 0 }, at(1))).toBe(false);
    const costing = (credits: number) => itemView({ price: { credits } });
    expect(item({ maxPrice: 0 }, costing(0))).toBe(true);
    expect(item({ maxPrice: 0 }, costing(500))).toBe(false);
  });

  it("[BUILD-031] maxPrice takes items with a price in credits of at most that much", () => {
    const of = (price: JsonObject) => itemView({ price });
    const cheap = { maxPrice: 50 };
    expect(item(cheap, of({ credits: 50 }))).toBe(true);
    expect(item(cheap, of({ credits: 51 }))).toBe(false);
    expect(item(cheap, of({ credits: 0 }))).toBe(true);
    expect(item(cheap, of({ notForSale: true }))).toBe(false);
    expect(item(cheap, of({ upb: 10 }))).toBe(false);
    expect(item(cheap, itemView())).toBe(false);
  });

  it("[BUILD-031] levelAtMostHost and gradeAtMostHost compare with the host, and need one", () => {
    const host = itemView({}, { level: 3, grade: ItemGrade.TACTICAL });
    const level = { levelAtMostHost: true };
    expect(item(level, itemView({}, { level: 3 }), { host })).toBe(true);
    expect(item(level, itemView({}, { level: 4 }), { host })).toBe(false);
    expect(item(level, itemView())).toBe(false);
    const grade = { gradeAtMostHost: true };
    const of = (g: ItemGrade) => itemView({}, { grade: g });
    expect(item(grade, of(ItemGrade.TACTICAL), { host })).toBe(true);
    expect(item(grade, of(ItemGrade.ADVANCED), { host })).toBe(false);
    expect(
      item(grade, of(ItemGrade.COMMERCIAL), { host: ungradedView() }),
    ).toBe(false);
    expect(item(grade, ungradedView(), { host })).toBe(false);
    expect(item(grade, of(ItemGrade.COMMERCIAL))).toBe(false);
  });

  it("[BUILD-031] hasInstalledIds needs one of the listed items installed", () => {
    const listed = { hasInstalledIds: ["item.sight", "item.grip"] };
    expect(item(listed, itemView({}, { installedIds: ["item.grip"] }))).toBe(
      true,
    );
    expect(item(listed, itemView({}, { installedIds: ["item.strap"] }))).toBe(
      false,
    );
    expect(item(listed, itemView())).toBe(false);
  });

  it("[BUILD-031] host matches only the item that holds the effect's own item", () => {
    expect(item({ host: true }, blade, { self: true })).toBe(true);
    expect(item({ host: true }, blade, { host: blade })).toBe(false);
  });

  it("[BUILD-031] the fields of one match combine as and", () => {
    const m = { kinds: ["ITEM_KIND_WEAPON"], maxLevel: 1 };
    expect(item(m, blade)).toBe(true);
    expect(item(m, { ...blade, level: 2 })).toBe(false);
    expect(item(m, itemView())).toBe(false);
  });
});
