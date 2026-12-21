// Test-only fixtures for the character YAML and store tests. YAML lives in string constants
// rather than tracked `.yaml` files, which REPO-004 pins and `bun fmt` would reformat.
import type { CharacterFile } from "@telescope/character";

const CORE = { sourceId: "core", releaseDate: "2025-07-30" };
const ERRATA = { sourceId: "core-errata", releaseDate: "2025-10-01" };
const AT_SIGN = { sourceId: "a@b", releaseDate: "2025-11-01" };

/** A valid file with every pick kind, `via`, single- and multi-line details, every gear key and every history record kind. */
export const FULL: CharacterFile = {
  id: "3f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6",
  name: "Kira \u00e9\u{1F680}",
  level: 3,
  details: {
    player: "Sam",
    age: "25",
    notes: "Owes a favour.\n  Indented line.\n\nPaid in full.",
  },
  ruleset: {
    request: { sources: ["core", "a@b"], asOf: "2025-12-31" },
    pins: [CORE, ERRATA, AT_SIGN],
    added: [{ pin: ERRATA, from: CORE, reason: "errata" }],
    variants: ["variant.free-archetype"],
  },
  choices: [
    {
      slot: "ancestry.android/free-boost",
      level: 1,
      picks: [{ attribute: "strength" }],
    },
    { slot: "background.x/lore", level: 1, picks: [{ lore: "yes" }] },
    { slot: "character/ancestry", level: 1, picks: ["ancestry.android"] },
    {
      slot: "class.mystic/repertoire",
      level: 1,
      picks: [
        { spell: "spell.x", rank: 1 },
        { spell: "spell.x", rank: 2 },
      ],
    },
    {
      slot: "character/skill-feat",
      level: 2,
      picks: ["feat.terrain-expertise"],
    },
    {
      slot: "feat.terrain-expertise/terrain",
      level: 2,
      via: "character/skill-feat@2",
      picks: [{ option: "underground" }],
    },
  ],
  inventory: [
    {
      id: "vest",
      item: "armor.test-vest",
      state: "worn",
      invested: true,
      grade: "tactical",
      size: "small",
      material: { id: "material.test-metal", grade: "standard" },
      shoddy: false,
      acquired: "found",
      choices: [
        {
          slot: "armor.test-vest/tuned-blade",
          level: 0,
          picks: [{ owned: "blade" }],
        },
      ],
    },
    { id: "blade", item: "weapon.test-blade", quantity: 2, in: "vest" },
    {
      id: "charm",
      custom: {
        name: "Lucky charm",
        bulk: "L",
        price: 5,
        installsInto: ["armor-upgrade"],
        note: "Found in a crate.\nStill ticking.",
      },
      in: "vest",
      slot: "armor-upgrade",
    },
  ],
  grantedGear: [
    {
      of: "granted:gear.test-lamp@character/ancestry@1",
      state: "held",
      invested: false,
      in: "body",
      slot: "hand",
      item: "gear.test-lantern",
      grade: "advanced",
      material: { id: "material.test-metal", grade: "low" },
      acquired: "bought",
      choices: [
        {
          slot: "gear.test-lantern/color",
          level: 0,
          picks: [{ option: "blue" }],
        },
      ],
    },
    { of: "vest+battery", in: "none", state: "carried" },
  ],
  credits: [
    { amount: 250, note: "Courier job" },
    { amount: -40, note: "Docking fee" },
  ],
  hands: 4,
  history: [
    {
      at: "2026-12-11T18:04:05Z",
      key: "class.mystic/repertoire@1",
      before: null,
      after: [{ spell: "spell.x", rank: 1 }],
    },
    {
      at: "2026-12-20T09:00:00Z",
      key: "character/heritage@1",
      before: ["heritage.x"],
      after: null,
    },
    { at: "2026-12-20T09:00:00Z", field: "level", before: 2, after: 3 },
    {
      at: "2026-12-20T09:00:00Z",
      field: "name",
      before: "Kir",
      after: "Kira \u00e9\u{1F680}",
    },
    {
      at: "2026-12-21T00:00:00Z",
      field: "ruleset",
      before: { request: { pins: [CORE] }, pins: [CORE], variants: [] },
      after: {
        request: { sources: ["core", "a@b"], asOf: "2025-12-31" },
        pins: [CORE, ERRATA, AT_SIGN],
        variants: ["variant.free-archetype"],
      },
    },
  ],
};

/** The keys of `FULL` that format 3 adds, as the writer writes them. */
const GEAR = `inventory:
  - id: vest
    item: armor.test-vest
    state: worn
    invested: true
    grade: tactical
    size: small
    material:
      id: material.test-metal
      grade: standard
    shoddy: false
    acquired: found
    choices:
      - slot: armor.test-vest/tuned-blade
        level: 0
        picks:
          - owned: blade
  - id: blade
    item: weapon.test-blade
    quantity: 2
    in: vest
  - id: charm
    custom:
      name: Lucky charm
      bulk: L
      price: 5
      installsInto:
        - armor-upgrade
      note: |-
        Found in a crate.
        Still ticking.
    in: vest
    slot: armor-upgrade
grantedGear:
  - of: granted:gear.test-lamp@character/ancestry@1
    state: held
    invested: false
    in: body
    slot: hand
    item: gear.test-lantern
    grade: advanced
    material:
      id: material.test-metal
      grade: low
    acquired: bought
    choices:
      - slot: gear.test-lantern/color
        level: 0
        picks:
          - option: blue
  - of: vest+battery
    state: carried
    in: none
credits:
  - amount: 250
    note: Courier job
  - amount: -40
    note: Docking fee
hands: 4
`;

/** `FULL` as the writer writes it: block style, quoted where YAML 1.1 or 1.2 would read another value. */
export const CANONICAL = `telescope: character
format: 3
id: 3f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6
name: Kira \u00e9\u{1F680}
level: 3
details:
  player: Sam
  age: "25"
  notes: |-
    Owes a favour.
      Indented line.

    Paid in full.
ruleset:
  request:
    sources:
      - core
      - a@b
    asOf: "2025-12-31"
  pins:
    - core@2025-07-30
    - core-errata@2025-10-01
    - a@b@2025-11-01
  added:
    - pin: core-errata@2025-10-01
      from: core@2025-07-30
      reason: errata
  variants:
    - variant.free-archetype
choices:
  - slot: ancestry.android/free-boost
    level: 1
    picks:
      - attribute: strength
  - slot: background.x/lore
    level: 1
    picks:
      - lore: "yes"
  - slot: character/ancestry
    level: 1
    picks:
      - ancestry.android
  - slot: class.mystic/repertoire
    level: 1
    picks:
      - spell: spell.x
        rank: 1
      - spell: spell.x
        rank: 2
  - slot: character/skill-feat
    level: 2
    picks:
      - feat.terrain-expertise
  - slot: feat.terrain-expertise/terrain
    level: 2
    via: character/skill-feat@2
    picks:
      - option: underground
${GEAR}history:
  - at: "2026-12-11T18:04:05Z"
    key: class.mystic/repertoire@1
    before: null
    after:
      - spell: spell.x
        rank: 1
  - at: "2026-12-20T09:00:00Z"
    key: character/heritage@1
    before:
      - heritage.x
    after: null
  - at: "2026-12-20T09:00:00Z"
    field: level
    before: 2
    after: 3
  - at: "2026-12-20T09:00:00Z"
    field: name
    before: Kir
    after: Kira \u00e9\u{1F680}
  - at: "2026-12-21T00:00:00Z"
    field: ruleset
    before:
      request:
        pins:
          - core@2025-07-30
      pins:
        - core@2025-07-30
      variants: []
    after:
      request:
        sources:
          - core
          - a@b
        asOf: "2025-12-31"
      pins:
        - core@2025-07-30
        - core-errata@2025-10-01
        - a@b@2025-11-01
      variants:
        - variant.free-archetype
`;

/** A minimal valid file with no details, choices, gear or history. */
export const MINIMAL: CharacterFile = {
  id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  name: "Ro",
  level: 1,
  details: {},
  ruleset: { request: { pins: [CORE] }, pins: [CORE], added: [], variants: [] },
  choices: [],
  inventory: [],
  grantedGear: [],
  credits: [],
  hands: undefined,
  history: [],
};

/** `CANONICAL` as format 2 wrote it, without gear. */
export const FORMAT_2 = CANONICAL.replace("format: 3", "format: 2").replace(
  GEAR,
  "",
);

/** `FORMAT_2` as format 1 wrote it, with the retired reasons and entity ids. */
export const FORMAT_1 = FORMAT_2.replace("format: 2", "format: 1").replace(
  `    - pin: core-errata@2025-10-01
      from: core@2025-07-30
      reason: errata
`,
  `    - pin: core@2025-07-30
      from: core-errata@2025-10-01
      reason: supersedes
    - pin: a@b@2025-11-01
      from: core-errata@2025-10-01
      reason: reference
      entityId: feat.x
      referrerId: feat.y
    - pin: core-errata@2025-10-01
      from: core@2025-07-30
      reason: earlier-release
`,
);
