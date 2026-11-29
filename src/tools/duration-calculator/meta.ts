import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "duration-calculator",
  icon: "Hourglass",
  matrixSlug: "duration",
  name: "Duration Calculator",
  description:
    "Find the time between two dates, add or subtract a duration from a date, or sum clock times and shorthand like 90m and 1.5h.",
  category: "Time",
  keywords: [
    "days between dates",
    "date calculator",
    "business days calculator",
    "duration calculator",
    "add time",
    "time calculator",
    "time duration calculator",
    "add subtract time",
    "elapsed time calculator",
    "hours minutes calculator",
    "clock time math",
  ],
  searchTerms: [
    "how many days until",
    "date difference calculator",
    "add days to date",
    "working days between dates",
    "iso 8601 duration",
    "date plus 90 days",
    "weeks between dates",
    "time addition calculator",
    "time subtraction calculator",
    "sum durations",
    "hh:mm:ss calculator",
    "elapsed time sum",
    "work hours calculator",
    "timesheet calculator",
    "billable hours calculator",
  ],
  input: "text/plain",
  output: "application/json",
  examples: [
    {
      label: "Mixed expression",
      input: "1:30:00 + 45min - 20s",
    },
    {
      label: "Sum a time list",
      input: `1h
30m
15s`,
    },
  ],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Three duration calculators in one panel. Between two dates gives the span as years, months, and days plus totals in weeks, days, hours, minutes, and seconds, a business day count that skips weekends and any holidays you list, and the ISO 8601 duration. Add or subtract shifts a date by years, months, weeks, days, hours, minutes, and seconds, typed into fields or as text like 1h 30m or P1DT2H. Sum durations adds and subtracts clock times and shorthand in one expression, such as 1:30:00 + 45min - 20s, or totals a list with one duration per line.",
    how: "Choose a mode at the top. For Between two dates, set the start and end with the pickers (each has its own time zone and a Now button) and optionally list holidays as dates like 2026-12-25. For Add or subtract, pick the starting date, choose Add or Subtract, and fill in the parts or type a duration. For Sum durations, type an expression or paste a list. Every result row has a copy button, and the whole setup is kept in the link so it can be shared.",
    why: "Most date calculators split these jobs across separate ad heavy pages, ignore time zones, and quietly get month ends and daylight saving wrong. This one moves dates the way a calendar does (January 31 plus a month is the last day of February, and a day added across a clock change keeps the same local time), lets the start and end sit in different zones, and runs entirely in your browser, so your files and inputs never leave your device.",
    faq: [
      {
        q: "How are business days counted?",
        a: "Every Monday to Friday from the start date up to, but not including, the end date is counted, using the calendar of the start time zone. Dates you list as holidays are subtracted when they fall on a weekday inside the range. Counting this way means Monday to the following Monday is five business days.",
      },
      {
        q: "What happens across a daylight saving change?",
        a: "Calendar units keep the local clock: 9:00 plus one day is 9:00 the next day even when that day is 23 or 25 hours long, and the span from 9:00 to 9:00 reads as one day. Hours, minutes, and seconds are exact elapsed time, so adding 24 hours across the same change lands an hour off on the clock. The totals in hours and seconds are always exact elapsed time.",
      },
      {
        q: "What duration formats can I type?",
        a: "In Add or subtract: unit shorthand such as 1h 30m, 2 weeks 3 days, or 1y 6mo, a clock such as 1:30 or 0:05:09, or an ISO 8601 duration such as P1DT2H or P2W. In Sum durations: clock forms like 1:30:00, shorthand like 90m, 1.5h, 2h 30m, 1d, 30s, and 500ms, and bare numbers, which are read as minutes, joined with + and - or listed one per line.",
      },
    ],
  },
};
