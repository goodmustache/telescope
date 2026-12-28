// `bun run probe <file|->` (BUILD-051): runs a snippet from stdin in this package, so that `#probe` and relative
// imports resolve here and no file is added.
const [file] = Bun.argv.slice(2);
if (file === undefined) {
  console.error("usage: bun run probe <file|->");
  process.exit(2);
}
let source = "";
try {
  source = file === "-" ? await Bun.stdin.text() : await Bun.file(file).text();
} catch (error) {
  console.error(String(error));
  process.exit(2);
}
const child = Bun.spawn([process.execPath, "run", "-"], {
  cwd: `${import.meta.dir}/..`,
  // Built by name, so that nothing else of this process's environment reaches the snippet (RELEASE-017).
  env: {
    PATH: Bun.env["PATH"],
    HOME: Bun.env["HOME"],
    BUN_INSTALL: Bun.env["BUN_INSTALL"],
    DO_NOT_TRACK: Bun.env["DO_NOT_TRACK"],
  },
  stdin: new TextEncoder().encode(source),
  stdout: "inherit",
  stderr: "inherit",
});
// 128 + the signal's number when one ended the child, whose `exitCode` is then null.
const status = await child.exited;
if (child.signalCode !== null)
  console.error(`the snippet was ended by ${child.signalCode}`);
process.exit(status);
