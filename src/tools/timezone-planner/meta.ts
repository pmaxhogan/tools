import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "timezone-planner",
  matrixSlug: "timezones",
  icon: "Clock3",
  name: "Timezone Planner",
  description:
    "Plan a meeting across time zones on a shared hour strip, with working hours, best overlap suggestions, and a copyable summary.",
  category: "Time",
  keywords: [
    "meeting planner",
    "time zone meeting planner",
    "timezone planner",
    "meeting time across time zones",
    "working hours overlap",
    "time zone converter for teams",
    "world clock planner",
    "best time to meet",
    "time zone overlap calculator",
  ],
  searchTerms: [
    "meeting scheduler time zones",
    "time zone slider",
    "when to meet",
    "copy meeting time for each city",
    "timezone overlap",
    "what time is it in",
    "schedule a call across time zones",
    "distributed team meeting time",
    "time zone difference between cities",
    "utc offset for a date",
    "daylight saving meeting planner",
    "world clock for meetings",
    "remote team meeting time",
    "find a meeting time across timezones",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "number",
      id: "dayStart",
      label: "Working day starts (local hour)",
      default: 9,
      min: 0,
      max: 23,
      step: 1,
    },
    {
      kind: "number",
      id: "dayEnd",
      label: "Working day ends (local hour)",
      default: 17,
      min: 1,
      max: 24,
      step: 1,
    },
  ],
  examples: [
    {
      label: "Transatlantic standup time",
      input: "Europe/Berlin, New York",
      opts: { dayStart: "9", dayEnd: "17" },
    },
  ],
  copy: {
    what: "A meeting planner for people in different time zones. Each place is a row over one shared strip of hours, so a column is the same instant everywhere, tinted by whether that hour falls in working hours, early or late, or night. Slide the marker to pick a time and the panel writes it out in every place's own clock, with the date, the UTC offset, an ISO 8601 string per place, and a one line summary ready to paste into an invite. It ranks the best overlapping slots for you and warns when a daylight saving change near the date will move the meeting.",
    how: "Search for a city or time zone to add a row; your own zone is there to start with. Pick the date, set the working day (9 to 17 by default) and the meeting length, then click or drag on the strip, or focus the marker and use the arrow keys (Shift moves a full hour). The Best overlap buttons jump straight to the slots where the most places are inside working hours. Reorder rows with the arrows (the first row owns the date), remove one with the x, and copy the summary or any single ISO time. The whole plan lives in the link, so sharing the URL shares the plan.",
    why: "The usual meeting planner sites wrap a small grid in ads, cookie walls, and a signup nudge, and a planner that applies today's daylight saving offset to a date months away will quietly be an hour off. This one computes every offset for the exact date you are planning, understands half hour zones like India, flags clock changes within a week of the meeting, works from the keyboard, and runs entirely in your browser, so your files and inputs never leave your device.",
    faq: [
      {
        q: "Does it handle daylight saving time on the date I pick?",
        a: "Yes. Every offset is computed for the instant being planned, not for today, so a meeting set for July gets July's offsets and one set for January gets January's. When any place changes its clocks within a week of the chosen time, a warning says which day and in which direction, because that is when a recurring meeting silently shifts for part of the group.",
      },
      {
        q: "How are the best overlap suggestions ranked?",
        a: "Every half hour on the strip is scored by how many places are inside working hours for the whole meeting, then by how many are at least within two hours of the working day, then by which comes first. The top few are offered, spaced at least two hours apart so they are real alternatives. If nobody overlaps, you still get the least bad options, with the count shown honestly.",
      },
      {
        q: "Can I share a plan or open an old link?",
        a: "Yes. The places, date, time, meeting length, working hours, and clock style are all stored in the part of the URL after the # sign, which browsers never send to a server. Links made with the older text box version of this tool (a typed list of places, optionally led by a line like on 2026-08-18) still open as the same places and date.",
      },
    ],
  },
};
