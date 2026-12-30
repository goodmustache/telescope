/** The `MAJOR.MINOR` of a schema version; it stands for all its patches. */
export type SchemaLine = readonly [major: number, minor: number];

/**
 * The schema line released immediately before the installed one, the older of the two that this build reads.
 * When the schema pin moves to a new line, set this to the line it moves from.
 */
export const PREVIOUS_LINE: SchemaLine = [0, 12];

/** `MAJOR.MINOR.PATCH`, numbers without leading zeros except the patch. */
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.\d+$/;

/** The line of `version`, or undefined when it is not `MAJOR.MINOR.PATCH`. */
export function lineOf(version: string): SchemaLine | undefined {
  const match = VERSION.exec(version);
  return match === null ? undefined : [Number(match[1]), Number(match[2])];
}

/** The two lines that a build with the schema `installed` reads, older first. */
function supportedLines(installed: string): readonly [SchemaLine, SchemaLine] {
  const line = lineOf(installed);
  if (line === undefined)
    throw new Error(
      "@goodmustache/sf2e-schema has no MAJOR.MINOR.PATCH version",
    );
  return [PREVIOUS_LINE, line];
}

/** Whether a build with the schema `installed` reads data built with the schema `version`. */
export function isSupported(version: string, installed: string): boolean {
  const given = lineOf(version);
  return (
    given !== undefined &&
    supportedLines(installed).some(
      (line) => line[0] === given[0] && line[1] === given[1],
    )
  );
}

/** The supported lines as messages name them: `` `0.12.x` or `0.13.x` ``. */
export function linesText(installed: string): string {
  return supportedLines(installed)
    .map((line) => `\`${line.join(".")}.x\``)
    .join(" or ");
}
