import { describe, expect, it } from "vitest";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { ent, makeState } from "./pipeline.testing.ts";
import { type State, supporting } from "./state.ts";
import { TemporaryLimit } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";

const { PERMANENT_OPTIONS, ANY_OPTION } = TemporaryLimit;

describe("supporting [BUILD-058]", () => {
  it("[BUILD-058] a feat held both ways supports a permanent gain from its permanent copy on", () => {
    const entityId = "feat.both";
    const entity = ent(entityId);
    const base = makeState({ entities: [entity] });
    const state: State = {
      ...base,
      granted: new Map([[entityId, { entity, order: 2, grantor: "class.a" }]]),
      instances: new Map([
        ["lent", { owner: { entityId }, order: 2, temporary: ANY_OPTION }],
        ["kept", { owner: { entityId, via: "later@1" }, order: 7 }],
      ]),
    };
    const held = (s: State) => {
      const { order, via, grantor } = s.granted.get(entityId) ?? {};
      return { order, via, grantor };
    };
    expect(held(supporting(state, undefined))).toEqual({
      order: 7,
      via: "later@1",
      grantor: "class.a",
    });
    expect(held(supporting(state, PERMANENT_OPTIONS))).toEqual({
      order: 7,
      via: "later@1",
      grantor: "class.a",
    });
  });

  it("[BUILD-058] an entity supports a gain from its first copy that can, whatever copies follow", () => {
    const entityId = "feat.both";
    const entity = ent(entityId);
    const heldAt = (
      limits: readonly (TemporaryLimit | undefined)[],
      limit: TemporaryLimit | undefined,
      onlyTemporary?: TemporaryLimit,
    ) =>
      supporting(
        {
          ...makeState({ entities: [entity] }),
          granted: new Map([[entityId, { entity, order: 0 }]]),
          instances: new Map(
            limits.map((temporary, order) => [
              String(order),
              {
                owner: { entityId },
                order,
                ...(temporary === undefined ? {} : { temporary }),
              },
            ]),
          ),
          onlyTemporary: new Map(
            onlyTemporary === undefined ? [] : [[entityId, onlyTemporary]],
          ),
        },
        limit,
      ).granted.get(entityId)?.order;
    const copies = [ANY_OPTION, PERMANENT_OPTIONS, undefined, ANY_OPTION];
    expect(heldAt(copies, PERMANENT_OPTIONS)).toBe(1);
    expect(heldAt(copies, undefined)).toBe(2);
    // A grant that merged into the only copy can loosen its limit.
    expect(heldAt([ANY_OPTION], PERMANENT_OPTIONS, PERMANENT_OPTIONS)).toBe(0);
    expect(heldAt([ANY_OPTION], undefined, PERMANENT_OPTIONS)).toBeUndefined();
  });

  it("[BUILD-058] what each limit supports of the trainings and familiarities of gear", () => {
    const held = [undefined, PERMANENT_OPTIONS, ANY_OPTION].map(
      (temporary) => ({ temporary }),
    );
    const lists = {
      gearTrainings: held,
      weaponFamiliarity: held,
      armorFamiliarity: held,
      mirrors: held,
    };
    const state = { ...makeState({}), ...lists } as unknown as State;
    const kept = (limit?: TemporaryLimit) => {
      const s = supporting(state, limit);
      return [
        s.gearTrainings,
        s.weaponFamiliarity,
        s.armorFamiliarity,
        s.mirrors,
      ].map((list) => list?.length);
    };
    expect(kept()).toEqual([1, 1, 1, 1]);
    expect(kept(PERMANENT_OPTIONS)).toEqual([2, 2, 2, 2]);
  });

  it("[BUILD-058] what each limit supports of the ancestry feat pool", () => {
    const state = {
      ...makeState({}),
      featPoolTraits: new Set(["own", "chosen", "lent"]),
      featPoolLimits: new Map([
        ["chosen", PERMANENT_OPTIONS],
        ["lent", ANY_OPTION],
      ]),
    };
    const pool = (limit?: TemporaryLimit) => [
      ...supporting(state, limit).featPoolTraits,
    ];
    expect(pool()).toEqual(["own"]);
    expect(pool(PERMANENT_OPTIONS)).toEqual(["own", "chosen"]);
    expect(pool(ANY_OPTION)).toEqual(["own", "chosen"]);
  });

  it("[BUILD-058] follows a state that still gains, for each limit on its own", () => {
    const trained = (selector: string, temporary?: TemporaryLimit) => ({
      selector,
      rank: 1,
      source: "feat.a",
      order: 0,
      ...(temporary === undefined ? {} : { temporary }),
    });
    const trainings = [trained("skill.one")];
    const entities = ["feat.a", "feat.b", "feat.c", "feat.d"].map((id) =>
      ent(id),
    );
    const granted = new Map<string, { entity: Entity; order: number }>();
    const instances = new Map<
      string,
      {
        owner: { entityId: string };
        order: number;
        temporary?: TemporaryLimit;
      }
    >();
    const onlyTemporary = new Map<string, TemporaryLimit>();
    const grantedIds = new Map([["sense.far", 0]]);
    const state: State = {
      ...makeState({ entities }),
      trainings,
      granted,
      instances,
      onlyTemporary,
      grantedIds,
    };
    const give = (order: number, temporary?: TemporaryLimit) => {
      const entity = entities[order] ?? ent("feat.none");
      const owner = { entityId: entity.id };
      if (temporary !== undefined) onlyTemporary.set(entity.id, temporary);
      granted.set(entity.id, { entity, order });
      instances.set(entity.id, {
        owner,
        order,
        ...(temporary === undefined ? {} : { temporary }),
      });
    };
    const held = (limit?: TemporaryLimit) => {
      const s = supporting(state, limit);
      const all: [string, number][] = [];
      s.granted.forEach(({ order }, id, map) => {
        expect(map.has(id)).toBe(true);
        all.push([id, order]);
      });
      expect([...s.granted.keys()]).toEqual(all.map(([id]) => id));
      expect([...s.granted.values()].map(({ order }) => order)).toEqual(
        all.map(([, order]) => order),
      );
      expect([...s.granted].map(([id]) => id)).toEqual(all.map(([id]) => id));
      expect(s.granted.size).toBe(all.length);
      return {
        granted: all.map(([id]) => id.slice(-1)).join(""),
        trainings: s.trainings.map((t) => t.selector.slice(6)).join(" "),
        senses: [...s.grantedIds.keys()].join(" "),
      };
    };
    const everything = { granted: "", trainings: "one", senses: "sense.far" };
    expect(held()).toEqual(everything);
    expect(held(PERMANENT_OPTIONS)).toEqual(everything);
    expect(supporting(state, undefined).trainings).toBe(trainings);

    give(0);
    give(1, ANY_OPTION);
    trainings.push(trained("skill.two", PERMANENT_OPTIONS));
    onlyTemporary.set("sense.near", PERMANENT_OPTIONS);
    grantedIds.set("sense.near", 1);
    expect(held()).toEqual({ ...everything, granted: "a" });
    expect(held(PERMANENT_OPTIONS)).toEqual({
      granted: "a",
      trainings: "one two",
      senses: "sense.far sense.near",
    });

    give(2, PERMANENT_OPTIONS);
    give(3);
    trainings.push(trained("skill.three", ANY_OPTION), trained("skill.four"));
    expect(held()).toEqual({
      granted: "ad",
      trainings: "one four",
      senses: "sense.far",
    });
    expect(held(PERMANENT_OPTIONS)).toEqual({
      granted: "acd",
      trainings: "one two four",
      senses: "sense.far sense.near",
    });
    expect(supporting(state, undefined).granted.has("feat.b")).toBe(false);
  });
});
