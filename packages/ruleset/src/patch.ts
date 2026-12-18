import { clone, type DescField, type DescMessage } from "@bufbuild/protobuf";
import { reflect, type ReflectMessage } from "@bufbuild/protobuf/reflect";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";

/** The `Entity` fields along a path whose segments are `key` names, outermost first. */
export function fieldsOf(path: string, key: "name" | "jsonName"): DescField[] {
  const fields: DescField[] = [];
  for (const segment of path.split(".")) {
    const parent = fields.at(-1);
    const desc =
      parent === undefined
        ? EntitySchema
        : parent.fieldKind === "message"
          ? parent.message
          : undefined;
    const field = desc?.fields.find((f) => f[key] === segment);
    if (field === undefined)
      throw new RangeError(`path \`${path}\` does not exist on Entity`);
    fields.push(field);
  }
  return fields;
}

/**
 * The message holding the last of `fields`, or undefined when a message on the
 * way is unset. With `create`, sets each missing message.
 */
function holder(
  root: ReflectMessage,
  fields: readonly DescField[],
  create: boolean,
): ReflectMessage | undefined {
  let message = root;
  for (const field of fields.slice(0, -1)) {
    if (field.fieldKind !== "message")
      throw new RangeError(`${field.toString()} is not a message`);
    const isSet = message.isSet(field);
    if (!isSet && !create) return undefined;
    // Detached from its parent when unset, so it must be written back.
    const child = message.get(field);
    if (!isSet) message.set(field, child);
    message = child;
  }
  return message;
}

/**
 * A copy of `target` with each path's value from `partial`. `paths` are
 * snake_case, as in a parsed `FieldMask`, and apply in order. A path that
 * `partial` does not set is cleared.
 */
export function applyPatch(
  target: Entity,
  partial: Entity,
  paths: readonly string[],
): Entity {
  const result = clone(EntitySchema, target);
  const to = reflect(EntitySchema, result);
  // Setting a list or message shares it. Overlapping paths write the same
  // values to shared messages, so one copy of the partial is enough.
  const from = reflect(EntitySchema, clone(EntitySchema, partial));
  for (const path of paths) {
    const fields = fieldsOf(path, "name");
    const last = fields.at(-1)!;
    const source = holder(from, fields, false);
    if (source?.isSet(last)) {
      holder(to, fields, true)!.set(last, source.get(last));
    } else {
      holder(to, fields, false)?.clear(last);
    }
  }
  return result;
}

/** The lowerCamelCase form of a snake_case `Entity` path. */
export function toJsonPath(path: string): string {
  return fieldsOf(path, "name")
    .map((f) => f.jsonName)
    .join(".");
}

/**
 * Whether setting one lowerCamelCase `Entity` path can change the value at the
 * other: they are equal, one contains the other, or they diverge at different
 * members of one oneof.
 */
export function pathsOverlap(a: string, b: string): boolean {
  const as = a.split(".");
  const bs = b.split(".");
  let desc: DescMessage | undefined = EntitySchema;
  for (let i = 0; i < as.length && i < bs.length; i++) {
    const x: DescField | undefined = desc?.fields.find(
      (f) => f.jsonName === as[i],
    );
    if (as[i] !== bs[i]) {
      const y = desc?.fields.find((f) => f.jsonName === bs[i]);
      return x?.oneof !== undefined && x.oneof === y?.oneof;
    }
    desc = x?.fieldKind === "message" ? x.message : undefined;
  }
  return true;
}
