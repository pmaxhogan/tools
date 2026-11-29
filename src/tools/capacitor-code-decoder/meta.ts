import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "capacitor-code-decoder",
  icon: "FileDigit",
  name: "Capacitor Code Decoder",
  description:
    "Decode 3-digit and letter capacitor codes into capacitance, tolerance, voltage rating, and reactance, or generate a code from a target value.",
  category: "Electronics",
  keywords: [
    "capacitor code decoder",
    "104 capacitor value",
    "smd capacitor code",
    "ceramic capacitor code chart",
    "capacitor tolerance letter",
    "capacitor voltage code",
    "capacitor code calculator",
  ],
  searchTerms: [
    "eia-198",
    "eia 198 capacitor code",
    "x7r meaning",
    "np0 vs c0g",
    "y5v capacitor",
    "capacitor marking chart",
    "smd cap code chart",
    "104 code capacitor",
    "capacitor reactance calculator",
    "4r7 capacitor",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "select",
      id: "mode",
      label: "Mode",
      default: "decode",
      hint: "Only matters for typed input with no unit. The boxes decide on their own.",
      options: [
        {
          value: "decode",
          label: "Decode code to value",
          synonyms: [
            "read capacitor",
            "code to value",
            "decode marking",
            "what value is this capacitor",
          ],
        },
        {
          value: "encode",
          label: "Encode value to code",
          synonyms: ["value to code", "encode marking", "find code", "generate capacitor code"],
        },
      ],
    },
    {
      kind: "select",
      id: "tolerance",
      label: "Tolerance letter",
      hint: "Appended when encoding a value. Ignored when decoding.",
      default: "K",
      options: [
        { value: "B", label: "B (+/-0.1 pF)", synonyms: ["b tolerance", "point one pF"] },
        { value: "C", label: "C (+/-0.25 pF)", synonyms: ["c tolerance", "point two five pF"] },
        { value: "D", label: "D (+/-0.5 pF)", synonyms: ["d tolerance", "point five pF"] },
        { value: "F", label: "F (+/-1%)", synonyms: ["f tolerance", "one percent"] },
        { value: "G", label: "G (+/-2%)", synonyms: ["g tolerance", "two percent"] },
        { value: "J", label: "J (+/-5%)", synonyms: ["j tolerance", "five percent"] },
        {
          value: "K",
          label: "K (+/-10%)",
          synonyms: ["k tolerance", "ten percent", "standard tolerance"],
        },
        { value: "M", label: "M (+/-20%)", synonyms: ["m tolerance", "twenty percent"] },
        { value: "P", label: "P (+100%/-0%)", synonyms: ["p tolerance", "plus only"] },
        { value: "Z", label: "Z (+80%/-20%)", synonyms: ["z tolerance", "loose tolerance"] },
      ],
    },
  ],
  fields: [
    {
      key: "code",
      label: "Marking on the part",
      placeholder: "104J",
      hint: "Fill this to decode. Digits plus an optional tolerance letter.",
      options: ["104", "104K", "103J", "222", "470", "4R7", "229"],
      aliases: ["marking"],
    },
    {
      key: "voltage",
      label: "Voltage marking",
      placeholder: "50V",
      hint: "Optional, with a code. A rating like 50V or a code like 1H.",
      aliases: ["v"],
    },
    {
      key: "value",
      label: "Capacitance to encode",
      placeholder: "4.7uF",
      hint: "Fill this instead to get the code. Units: pF, nF, uF.",
      options: ["10pF", "100pF", "1nF", "10nF", "100nF", "1uF", "4.7uF"],
      aliases: ["cap", "capacitance"],
    },
  ],
  examples: [
    { label: "104J: 100 nF, 5%", input: "code=104J", opts: { mode: "decode" } },
    { label: "104K 50V ceramic", input: "code=104K voltage=50V", opts: { mode: "decode" } },
    { label: "229: the x0.1 exception, 2.2 pF", input: "code=229", opts: { mode: "decode" } },
    { label: "Encode 4.7 uF", input: "value=4.7uF", opts: { mode: "encode", tolerance: "K" } },
  ],
  primaryOutput: ["Value in pF", "Nearest EIA-198 code"],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Reads the 3-digit and letter codes printed on ceramic and film capacitors into capacitance, tolerance, voltage rating, and temperature coefficient, or goes the other way and turns a target capacitance into the nearest EIA-198 code. It also computes capacitive reactance at 50 Hz, 60 Hz, 1 kHz, and 1 MHz so you can see how the part behaves at real signal frequencies.",
    how: 'To decode, type the marking as printed into the first box, like 104J, plus the voltage marking if there is one. To encode, fill the capacitance box instead with a value and unit, like 100nF, 0.1uF, or 220pF, and pick a tolerance letter to append. When a value cannot be represented exactly with a 3-digit code, the result reports the achieved value and the percent error. Choose "Type it instead" to enter a bare marking such as "104J50V" or a bare value such as "4.7uF", which is also the form the curl API takes.',
    why: "Most capacitor code lookups are static reference charts with no calculator behind them, and none compute reactance at the same time. This one decodes and encodes in one place, explains the digit-9 exception that trips up most manual lookups, and your inputs never leave your device.",
    faq: [
      {
        q: "What does the third digit mean when it is a 9, like in 229?",
        a: "Digits 0 through 7 as the third digit mean multiply the first two significant digits by 10 raised to that digit, in picofarads. Digits 8 and 9 are the two documented exceptions in EIA-198: 9 means multiply by 0.1 and 8 means multiply by 0.01, so 229 decodes as 22 x 0.1 pF, or 2.2 pF, and 108 decodes as 10 x 0.01 pF, or 0.1 pF, not billions of picofarads.",
      },
      {
        q: "What is the difference between NP0, C0G, and X7R?",
        a: "NP0 and C0G are the same temperature coefficient class under two different naming standards; both describe an ultra-stable ceramic dielectric with almost no capacitance drift over temperature, ideal for RF and timing circuits. X7R is a different, higher-capacitance-density dielectric that trades that stability for size, drifting up to 15 percent over its rated temperature range.",
      },
      {
        q: "Can I trust the voltage rating code table exactly?",
        a: "Treat it as a common convention rather than a locked standard. The two-character voltage codes (like 1E for 25 V) are widely used but manufacturers are not perfectly consistent about them, so always check the datasheet or the case markings directly when a design depends on the exact voltage rating.",
      },
    ],
  },
};
