import { BODY_FIELDS, bodyMemberOf } from "./catalog.ts";
import { fieldsOf, pathsOverlap } from "./patch.ts";
import type { Contribution, ResolvedEntity } from "./types.ts";

/**
 * The newest contribution that set the value at `path`, a lowerCamelCase
 * `Entity` path.
 *
 * @throws {RangeError} for a path that does not exist on `Entity`, names
 * another kind of entity's body, or continues below a list.
 */
export function valueOrigin(entry: ResolvedEntity, path: string): Contribution {
  const { entity, history } = entry;
  const [head] = fieldsOf(path, "jsonName");
  // The id names the body member even when a patch has cleared the body.
  if (head && BODY_FIELDS.includes(head) && head !== bodyMemberOf(entity.id)) {
    throw new RangeError(
      `path \`${path}\` is not in the body of \`${entity.id}\``,
    );
  }
  const origin = history.findLast(
    ({ op, paths = [] }) =>
      op === "define" ||
      op === "replace" ||
      paths.some((p) => pathsOverlap(p, path)),
  );
  if (origin === undefined)
    throw new Error(`\`${entity.id}\` has no define or replace`);
  return origin;
}
