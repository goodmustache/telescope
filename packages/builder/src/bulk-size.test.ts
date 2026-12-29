import { create, type JsonObject } from "@bufbuild/protobuf";
import {
  type Bulk,
  BulkKind,
  BulkSchema,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { describe, expect, it } from "vitest";
import { itemBody } from "../test/fixtures/match.ts";
import {
  type BulkClass,
  bulkMadeFor,
  countedBy,
  limitFactor,
  partOfBody,
  printedBulk,
  stowedBulk,
  tenthsOf,
} from "./bulk-size.ts";
import type { OwnedItem } from "./owned.ts";

const SIZES = [
  Size.TINY,
  Size.SMALL,
  Size.MEDIUM,
  Size.LARGE,
  Size.HUGE,
  Size.GARGANTUAN,
] as const;

const value = (n: number): BulkClass => ({ kind: "value", tenths: n * 10 });
const L: BulkClass = { kind: "light" };
const N: BulkClass = { kind: "negligible" };
const of = (n: number): Bulk =>
  create(BulkSchema, { kind: BulkKind.VALUE, value: n });
const light = create(BulkSchema, { kind: BulkKind.LIGHT });
const negligible = create(BulkSchema, { kind: BulkKind.NEGLIGIBLE });

const owned = (body: JsonObject, over: Partial<OwnedItem> = {}): OwnedItem => ({
  address: "a",
  origin: "inventory",
  body: itemBody(body),
  effects: [],
  traits: [],
  viaGraph: false,
  invested: false,
  needsInvesting: false,
  quantity: 1,
  shoddy: false,
  size: Size.MEDIUM,
  notComputed: false,
  charge: 0,
  implantExempt: false,
  acquired: "bought",
  presets: [],
  choices: [],
  ...over,
});

describe("Bulk and size", () => {
  it.each([
    ["1 Bulk", of(1), [L, value(1), value(1), value(2), value(4), value(8)]],
    [
      "2 Bulk",
      of(2),
      [value(1), value(2), value(2), value(4), value(8), value(16)],
    ],
    [
      "3 Bulk",
      of(3),
      [value(1), value(3), value(3), value(6), value(12), value(24)],
    ],
    ["light", light, [N, L, L, value(1), value(2), value(4)]],
    ["negligible", negligible, [N, N, N, L, value(1), value(2)]],
    ["unset", undefined, [N, N, N, L, value(1), value(2)]],
  ])(
    "[BUILD-032] resizes %s for the creature it is made for",
    (_name, bulk, cells) => {
      expect(SIZES.map((size) => bulkMadeFor(bulk, size))).toEqual(cells);
    },
  );

  it.each([
    ["negligible", N, [L, N, N, N, N, N]],
    ["light", L, [{ kind: "value", tenths: 5 }, L, L, N, N, N]],
    ["1 Bulk", value(1), [value(1), value(1), value(1), L, N, N]],
    ["2 Bulk", value(2), [value(2), value(2), value(2), value(2), L, N]],
    ["3 Bulk", value(3), [value(3), value(3), value(3), value(3), value(3), L]],
    ["4 Bulk", value(4), [value(4), value(4), value(4), value(4), value(4), L]],
    [
      "5 Bulk",
      value(5),
      [value(5), value(5), value(5), value(5), value(5), value(5)],
    ],
  ] as [string, BulkClass, BulkClass[]][])(
    "[BUILD-032] counts %s as each size of creature does",
    (_name, bulk, cells) => {
      expect(SIZES.map((size) => countedBy(bulk, size))).toEqual(cells);
    },
  );

  it("[BUILD-032] treats an unset size as Medium", () => {
    expect(bulkMadeFor(of(3), Size.UNSPECIFIED)).toEqual(value(3));
    expect(countedBy(L, Size.UNSPECIFIED)).toEqual(L);
    expect(limitFactor(Size.UNSPECIFIED)).toBe(1);
  });

  it("[BUILD-032] multiplies limits by size", () => {
    expect(SIZES.map(limitFactor)).toEqual([0.5, 1, 1, 2, 4, 8]);
  });

  it("[BUILD-034] adds ten light items to 1 Bulk", () => {
    expect([value(2), L, N].map(tenthsOf)).toEqual([20, 1, 0]);
  });

  it.each([
    [{ weapon: { category: "WEAPON_CATEGORY_UNARMED" } }, {}, true],
    [{ weapon: { category: "WEAPON_CATEGORY_SIMPLE" } }, {}, false],
    [{ augmentation: true }, { state: "implanted" }, true],
    [{ augmentation: true }, { in: "body" }, true],
    [{ augmentation: true }, { state: "carried" }, false],
    [{ augmentation: true }, { in: "body", effectiveState: "carried" }, false],
    [
      { armor: { category: "ARMOR_CATEGORY_LIGHT", exclusive: true } },
      {},
      true,
    ],
    [{ armor: { category: "ARMOR_CATEGORY_LIGHT" } }, {}, false],
    [
      {
        armor: { category: "ARMOR_CATEGORY_LIGHT", exclusive: true },
        bulk: { kind: "BULK_KIND_LIGHT" },
      },
      {},
      false,
    ],
  ] as [JsonObject, Partial<OwnedItem>, boolean][])(
    "[BUILD-032] tells a part of the body from gear: %j %j",
    (body, over, part) => {
      expect(partOfBody(owned(body, over))).toBe(part);
    },
  );

  it("[BUILD-034] counts armor that isn't worn as 1 Bulk more, before its size", () => {
    const armor = (bulk: JsonObject, size = Size.MEDIUM) =>
      stowedBulk(
        owned({ armor: { category: "ARMOR_CATEGORY_LIGHT" }, bulk }, { size }),
      );
    expect(armor({ kind: "BULK_KIND_VALUE", value: 2 })).toEqual(value(3));
    expect(armor({ kind: "BULK_KIND_VALUE", value: 2 }, Size.LARGE)).toEqual(
      value(6),
    );
    expect(armor({ kind: "BULK_KIND_LIGHT" })).toEqual(value(1));
    expect(
      stowedBulk(owned({ armor: { category: "ARMOR_CATEGORY_LIGHT" } })),
    ).toEqual(N);
  });

  it("[BUILD-034] counts a worn container as light once it isn't worn", () => {
    expect(stowedBulk(owned({ lightWhenNotWorn: true }))).toEqual(L);
    expect(
      stowedBulk(owned({ lightWhenNotWorn: true }, { size: Size.LARGE })),
    ).toEqual(value(1));
  });

  it("[BUILD-034] reads the Bulk of a custom item", () => {
    const base = owned({});
    delete (base as { body?: unknown }).body;
    const custom = (bulk?: number | "L") =>
      tenthsOf(
        bulkMadeFor(
          printedBulk({
            ...base,
            custom: { name: "Gizmo", ...(bulk === undefined ? {} : { bulk }) },
          }),
          Size.MEDIUM,
        ),
      );
    expect([custom(3), custom("L"), custom(0), custom()]).toEqual([
      30, 1, 0, 0,
    ]);
    expect(partOfBody({ ...base, custom: { name: "Gizmo" } })).toBe(false);
  });

  it("[BUILD-034] a printed Bulk of 0 is negligible", () => {
    const none = create(BulkSchema, { kind: BulkKind.VALUE, value: 0 });
    expect(bulkMadeFor(none, Size.MEDIUM)).toEqual(N);
    expect(bulkMadeFor(none, Size.LARGE)).toEqual(L);
  });
});
