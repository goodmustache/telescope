// SPDX-License-Identifier: Apache-2.0

/**
 * Calls `run` with `--config=<file>`, where `<file>` is an empty `bunfig.toml` in a new directory under the system's
 * temporary directory, and removes that directory when `run` returns or throws.
 */
export function withEmptyBunConfig<T>(run: (configFlag: string) => T): T;
