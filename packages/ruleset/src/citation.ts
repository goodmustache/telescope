import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Source } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";

/**
 * The book and page that an entity is printed on. `source` is the one that owns
 * the entity, whose release is the newest `define` in its history, not the one
 * that its provenance names: an errata that replaces the entity doesn't repeat
 * the owner's reprints. `undefined` when the source doesn't reprint the book
 * that the provenance names.
 *
 * Modelling choice: a reprinted book is cited by its own title (RULING-072).
 */
export function citationOf(
  { provenance }: Entity,
  source: Source,
): { title: string; page?: number } | undefined {
  const { page = 0, printedIn = "" } = provenance ?? {};
  const book =
    printedIn === ""
      ? source
      : source.reprints.find(({ id }) => id === printedIn);
  return book && { title: book.title, ...(page === 0 ? {} : { page }) };
}
