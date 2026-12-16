# Faster save trim (#233)

Requirement touched: STORE-004 (unchanged text and behaviour).

## Intent

`save` trims a too-large character by dropping whole saves, the oldest first, until the text fits 896 KiB. Today's `fitToBudget` finds the count by doubling and halving, and every probe is a full `stringifyCharacterYaml` of a file near the budget. A large history costs about twenty such stringifies per save, which is slow enough to dominate the STORE-004 trim test and to stall a save in the browser. The result must not change: the same text, and the same number of dropped records.

## Approaches

- **A: raise the timeout.** Hides the cost of the test and leaves the stall in the app. Rejected.
- **B: estimate, then confirm.** Chosen. Measure each history record's size once, pick the fewest saves whose estimate fits, and confirm the pick with two full stringifies.

## Design

- `historyRecordBytes(text, records)` in `character-yaml.ts` reads the whole text that `fitToBudget` already built: it takes what follows the last `history:` line and splits it at the record starts. It gives the UTF-8 bytes of each record, or `undefined` when the text does not split into one block per record. It makes no stringify of its own.
- `fitToBudget` stringifies the whole file. If it fits, it is done. Otherwise it groups the records into saves (a save is a run of records sharing a time; times never decrease, CHAR-007, so each `trimHistory` step drops a prefix) and takes prefix sums of the record sizes. The text after dropping a prefix is the whole text minus that prefix's bytes, and minus the `history:` line when nothing is left. The pick is the fewest saves whose estimate fits, or all saves when none does.
- Confirmation: one full stringify of the file after the pick must fit, and (when the pick is more than one save) one full stringify with one save fewer must not. When even the all-saves pick does not fit, the character is refused, as before. Three full stringifies at most on this path.
- On any mismatch, or when no estimate is available, the doubling and halving search runs from the pick instead of from one save. Its answer is the same, so the output does not depend on the estimate.
- `fitToBudget` is exported, with an optional second argument that replaces the estimate (`recordBytes`) and the budget (`budget`), so a test can force the fallback and use small histories. Nothing in the app passes it.

## Tests (`character-store.test.ts`, citing STORE-004)

- A copy of the doubling and halving search is the reference. Over varied histories (one save, many saves, saves of several records, multi-byte text, a file that never fits), with a small budget so each test is fast, `fitToBudget` gives the same text and the same cut.
- A wrong estimate (too small, too large, absent, short) on histories of several saves gives the same text and cut, through the fallback.
- A spy on `stringifyCharacterYaml` counts at most three calls on the common path, and more than three when the estimate is wrong, so the fallback is known to have run.
- The existing trim test keeps its assertions and runs faster.

The spec text needs no change.
