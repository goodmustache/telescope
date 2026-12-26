import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";

/**
 * What in the data leads to a grant, step by step from a root (BUILD-045). Unlike a name, an owner or a placement, a
 * path never depends on what else stands. Equal paths are one object, so a long chain costs no more for each grant than
 * a short one.
 */
export class GrantPath {
  private next?: Map<Effect | string, GrantPath>;

  constructor(private readonly before?: GrantPath) {}

  /** The path on from here through `by`: a granting effect, a pick of a choice, or what else grants. */
  step(by: Effect | string): GrantPath {
    this.next ??= new Map();
    let path = this.next.get(by);
    if (path === undefined) {
      path = new GrantPath(this);
      this.next.set(by, path);
    }
    return path;
  }

  /** This path and every one that it goes on from. */
  back(): readonly GrantPath[] {
    const paths: GrantPath[] = [this];
    for (let at = this.before; at !== undefined; at = at.before) paths.push(at);
    return paths;
  }

  /** Whether `paths` has every step that was taken from here. */
  endsIn(paths: ReadonlySet<GrantPath>): boolean {
    return (
      this.next !== undefined &&
      [...this.next.values()].every((path) => paths.has(path))
    );
  }
}
