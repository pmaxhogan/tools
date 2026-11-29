import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "random-picker",
  icon: "Shuffle",
  matrixSlug: "random",
  name: "Dice & Random Picker",
  description:
    "Pick winners from a list, shuffle it, split names into even teams, roll dice, flip coins, or draw numbers, with an optional repeatable seed.",
  category: "Games",
  keywords: [
    "dice roller",
    "random picker",
    "coin flip",
    "team randomizer",
    "random name picker",
    "dice notation",
    "random team generator",
    "random number generator",
    "list shuffler",
    "weighted random picker",
  ],
  searchTerms: [
    "d20 roller",
    "dnd dice roller",
    "tabletop dice",
    "heads or tails",
    "flip a coin",
    "random group generator",
    "shuffle teams",
    "raffle picker",
    "random name wheel",
    "randomizer",
    "pick a winner",
    "random draw",
    "dice notation calculator",
    "attack roll calculator",
    "random number picker",
    "list randomizer",
    "shuffle a list",
    "giveaway winner picker",
    "weighted raffle",
    "secret santa shuffle",
    "random group maker",
    "pick a number between",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "select",
      id: "mode",
      label: "Mode",
      default: "dice",
      // Full sentence labels: keep the dropdown rather than a row of buttons.
      ui: "select",
      options: [
        {
          value: "dice",
          label: "Dice: roll notation like 3d6+2",
          synonyms: ["dice roller", "roll dice", "d20", "dnd dice", "tabletop dice"],
        },
        {
          value: "coin",
          label: "Coin flip",
          synonyms: ["heads or tails", "flip a coin"],
        },
        {
          value: "pick",
          label: "Pick from list",
          synonyms: ["random name picker", "raffle", "draw a winner"],
        },
        {
          value: "teams",
          label: "Split into teams",
          synonyms: ["team randomizer", "group generator", "shuffle teams"],
        },
      ],
    },
    {
      kind: "number",
      id: "count",
      label: "Count (flips / picks / teams)",
      default: 1,
      min: 1,
      max: 100,
    },
    {
      kind: "text",
      id: "seed",
      label: "Seed (optional, for repeatable results)",
      default: "",
      placeholder: "leave empty for true randomness",
    },
  ],
  examples: [
    {
      label: "Attack roll",
      input: "1d20+5",
      opts: { mode: "dice", count: "1", seed: "" },
    },
    {
      label: "Split a standup into teams",
      input: "Ada\nGrace\nAlan\nKatherine\nLinus\nBarbara\nDennis",
      opts: { mode: "teams", count: "3", seed: "sprint-42" },
    },
  ],
  copy: {
    what: "Picks random winners from a list, shuffles a list, splits names into balanced teams, rolls dice from standard notation such as 3d6+2, flips coins, and draws whole numbers from a range. Picks can allow repeats or not, and can be weighted so some entries are more likely than others. Each draw shows how its randomness was sourced, and earlier draws from this visit stay listed below.",
    how: "Choose what to do, then paste or type the list with one item per line, or drop a text file on the box. Set how many to pick, or how many teams or people per team, and press the draw button. For a weighted pick, turn on Weighted and write each line as an item, a comma, and a number. Type a seed if you need a draw that anyone can repeat and check; leave it blank for cryptographic randomness.",
    why: "Name-picker and dice sites tend to bury one small feature under ads and a reload per roll. This one keeps every kind of draw in one place, shows its work with a repeatable seed when fairness needs proving, and runs in your browser, so your files and inputs never leave your device.",
    faq: [
      {
        q: "How does the seed work?",
        a: "Leave it empty and every draw uses the cryptographic random source built into your browser, which cannot be repeated. Type any text and the tool switches to a deterministic generator seeded from that text: the first draw uses the seed itself, the second uses the seed plus #2, and so on. Anyone with the same list, settings, and seed gets the same sequence of draws.",
      },
      {
        q: "How do weighted picks work?",
        a: "Write each line as the item, a comma, and its weight, such as Ada, 3. An item with weight 3 is three times as likely to be picked as an item with weight 1, and a line with no number counts as 1. The chance of each item for a single pick is listed under the options. When repeats are off, each winner leaves the pool and the remaining chances rise, the way they do when tickets are drawn from a hat.",
      },
      {
        q: "How are teams kept even?",
        a: "The names are shuffled and then dealt one at a time around the teams, so team sizes never differ by more than one. If you ask for a number of people per team instead, the tool works out how many teams that needs and deals the same way, so 10 names at 4 per team become teams of 4, 3, and 3.",
      },
    ],
  },
};
