import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "path-loss-link-budget",
  icon: "Waypoints",
  name: "Path Loss and Link Budget Calculator",
  description:
    "Free space path loss from frequency and distance, plus a full link budget from transmit power to received power and fade margin.",
  category: "RF",
  keywords: [
    "path loss calculator",
    "free space path loss calculator",
    "link budget calculator",
    "fspl calculator",
    "rf link budget",
    "fade margin calculator",
    "wireless link budget",
  ],
  searchTerms: [
    "fspl formula",
    "20log10 distance frequency",
    "eirp calculator",
    "receiver sensitivity margin",
    "microwave link budget",
    "wifi link budget",
    "point to point link calculator",
    "two ray ground reflection",
    "itu-r p.525",
    "received signal strength calculator",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "select",
      id: "distanceUnit",
      label: "Distance display unit",
      default: "km",
      options: [
        { value: "km", label: "Kilometers", synonyms: ["km", "kilometers", "kilometres"] },
        { value: "mi", label: "Miles", synonyms: ["mi", "miles", "statute miles"] },
        { value: "m", label: "Meters", synonyms: ["m", "meters", "metres"] },
        { value: "ft", label: "Feet", synonyms: ["ft", "feet"] },
      ],
    },
  ],
  fields: [
    {
      key: "freq",
      label: "Frequency",
      placeholder: "915MHz",
      hint: "Units: kHz, MHz, GHz.",
      options: ["433MHz", "868MHz", "915MHz", "2.4GHz", "5.8GHz"],
      aliases: ["frequency", "f"],
    },
    {
      key: "distance",
      label: "Distance",
      placeholder: "5km",
      hint: "Units: m, km, ft, mi.",
      aliases: ["dist", "d", "range"],
    },
    {
      key: "txpower",
      label: "Transmit power",
      placeholder: "20dBm",
      hint: "Optional. Starts the link budget. dBm or W.",
      aliases: ["power", "tx"],
    },
    {
      key: "txgain",
      label: "Transmit antenna gain",
      placeholder: "6",
      unit: "dBi",
      hint: "Optional. Defaults to 0.",
      aliases: ["tgain"],
    },
    {
      key: "rxgain",
      label: "Receive antenna gain",
      placeholder: "6",
      unit: "dBi",
      hint: "Optional. Defaults to 0.",
      aliases: ["rgain"],
    },
    {
      key: "cableloss",
      label: "Cable and connector loss",
      placeholder: "1",
      unit: "dB",
      hint: "Optional. Defaults to 0.",
      aliases: ["loss"],
    },
    {
      key: "sensitivity",
      label: "Receiver sensitivity",
      placeholder: "-100dBm",
      hint: "Optional. Adds fade margin and a verdict.",
      aliases: ["sens", "rxsens"],
    },
  ],
  examples: [
    { label: "FSPL only", input: "freq=915MHz distance=5km" },
    {
      label: "Full link budget",
      input:
        "freq=915MHz distance=5km txpower=20dBm txgain=6 rxgain=6 cableloss=1 sensitivity=-100dBm",
    },
  ],
  primaryOutput: ["Free space path loss", "Link"],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Calculates free space path loss (FSPL) from a frequency and distance, and, when transmit power and receiver sensitivity are given, a complete link budget: EIRP, received power, and fade margin with a pass or fail verdict. Fill in the frequency and distance for FSPL alone, and the power, gain, loss, and sensitivity boxes for the full budget.",
    how: 'Enter a frequency and a distance with their units. Add the transmit power, antenna gains, cable loss, and receiver sensitivity to get the full link budget; any omitted gain or loss counts as zero, and a missing power or sensitivity is named in the result. Pick the distance display unit from the dropdown; the FSPL figure and every other value stay accurate regardless of the display unit chosen. Choose "Type it instead" to enter the same values as text, either bare ("2.4GHz 1km") or keyed ("freq=915MHz distance=5km txpower=20dBm sensitivity=-100dBm"), which is also the form the curl API takes.',
    why: "Free online path loss calculators usually stop at a single FSPL number and make you do the link budget arithmetic by hand in a spreadsheet. This one does both in one pass, from parsed text rather than a dozen separate form fields, and shows the reference FSPL at 1 km and 10 km so you can sanity check the scaling. Your inputs never leave your device.",
    faq: [
      {
        q: "Why is my real world signal weaker than the free space path loss predicts?",
        a: "FSPL assumes a clear, unobstructed line of sight with no ground reflection, terrain, foliage, or building loss. Real links, especially near ground level over flat terrain, often lose more to the two ray ground reflection effect described in ITU-R P.525, where a reflected path partially cancels the direct path at certain distances. Treat FSPL as a best case floor, not a prediction.",
      },
      {
        q: "What counts as a healthy fade margin?",
        a: "A fade margin of 10 to 20 dB is a common rule of thumb for a reliable outdoor link, giving headroom for rain fade, multipath fading, and small antenna misalignment. A margin near zero technically passes but leaves no room for real world variation, so most link designers aim well above the bare minimum.",
      },
      {
        q: "Does this account for antenna radiation patterns or Fresnel zone clearance?",
        a: "No. This tool assumes ideal isotropic-referenced antenna gain (dBi) and a clear path; it does not model the antenna's actual radiation pattern or check that the first Fresnel zone is unobstructed. For Fresnel zone clearance over a specific path, use the Fresnel Zone tool.",
      },
    ],
  },
};
