import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "epoch-converter",
  icon: "Clock",
  matrixSlug: "epoch",
  name: "Epoch Converter",
  description:
    "Convert Unix timestamps to dates and back in any time zone, with a live clock, automatic seconds to nanoseconds detection, and batch conversion of log text.",
  category: "Time",
  keywords: [
    "epoch converter",
    "unix timestamp converter",
    "timestamp to date",
    "date to unix timestamp",
    "current unix time",
    "epoch time",
    "milliseconds to date",
  ],
  searchTerms: [
    "unix time converter",
    "seconds since epoch",
    "milliseconds timestamp",
    "microseconds timestamp",
    "nanoseconds timestamp",
    "convert timestamp to human readable",
    "iso 8601 converter",
    "rfc 2822 date",
    "unix epoch calculator",
    "utc converter",
    "epoch now",
    "batch timestamp converter",
    "convert timestamps in logs",
    "day of year",
    "date picker to timestamp",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "select",
      id: "tz",
      label: "Time zone",
      default: "UTC",
      groups: [
        {
          label: "Universal and local",
          synonyms: ["utc", "gmt", "system time zone", "browser time zone", "no time zone"],
          options: [
            { value: "UTC", label: "UTC", synonyms: ["gmt", "coordinated universal time", "zulu"] },
            {
              value: "local",
              label: "Local time",
              synonyms: ["my time zone", "browser time zone", "device time zone"],
            },
          ],
        },
        {
          label: "Americas",
          synonyms: ["north america", "us time zones", "united states", "canada"],
          options: [
            {
              value: "America/New_York",
              label: "America/New_York",
              synonyms: ["eastern time", "est", "edt", "new york"],
            },
            {
              value: "America/Chicago",
              label: "America/Chicago",
              synonyms: ["central time", "cst", "cdt", "chicago"],
            },
            {
              value: "America/Denver",
              label: "America/Denver",
              synonyms: ["mountain time", "mst", "mdt", "denver"],
            },
            {
              value: "America/Los_Angeles",
              label: "America/Los_Angeles",
              synonyms: ["pacific time", "pst", "pdt", "los angeles", "california"],
            },
          ],
        },
        {
          label: "Europe",
          synonyms: ["european time zones", "uk", "united kingdom", "germany"],
          options: [
            {
              value: "Europe/London",
              label: "Europe/London",
              synonyms: ["gmt", "bst", "uk time", "london"],
            },
            {
              value: "Europe/Berlin",
              label: "Europe/Berlin",
              synonyms: ["cet", "cest", "germany", "central european time"],
            },
          ],
        },
        {
          label: "Asia and Pacific",
          synonyms: ["asia pacific", "apac"],
          options: [
            {
              value: "Asia/Tokyo",
              label: "Asia/Tokyo",
              synonyms: ["jst", "japan time", "tokyo"],
            },
            {
              value: "Australia/Sydney",
              label: "Australia/Sydney",
              synonyms: ["aest", "aedt", "australia time", "sydney"],
            },
          ],
        },
      ],
    },
  ],
  examples: [
    {
      label: "Unix timestamp",
      input: "1754521200",
    },
    {
      label: "ISO date in Chicago",
      input: "2026-12-25T09:00:00Z",
      opts: { tz: "America/Chicago" },
    },
  ],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Converts between Unix timestamps and human-readable dates in both directions. One box takes seconds, milliseconds, microseconds or nanoseconds (the unit is detected from the length and can be overridden), ISO 8601, RFC 2822, or a phrase like in 3 hours, and shows the result as Unix seconds and milliseconds, ISO 8601 in UTC and in your chosen time zone, RFC 2822, relative time, day of week, ISO week and day of year. A live clock shows the current Unix time, and batch mode pulls every timestamp out of a pasted column or a block of log lines.",
    how: "Paste a timestamp or a date into the box, or leave it empty to see the current time. Use the date and time pickers to go the other way, pick any IANA time zone from the searchable list, and nudge the result with the quick buttons for a minute, an hour, a day, or the start and end of the day. Switch to batch mode to paste many timestamps or raw log text and copy or download the converted table as CSV. Every value has its own copy button and the page address updates so you can share exactly what you see.",
    why: "The popular epoch converter sites split each direction into its own form, guess the unit without saying so, and bury the answer under ads and cookie banners. This one reads whatever you paste in a single box, tells you how it read it, converts whole log files at once, works offline after the first load, and your files and inputs never leave your device.",
    faq: [
      {
        q: "How does it tell seconds from milliseconds, microseconds and nanoseconds?",
        a: "By the number of digits. Up to 12 digits is read as seconds, 13 to 15 as milliseconds, 16 to 18 as microseconds, and 19 or more as nanoseconds, which is right for any present-day timestamp. The line under the box says which unit was used, and the Number unit switch forces a different one when a value is unusually small or large.",
      },
      {
        q: "Can I convert many timestamps at once?",
        a: "Yes. Batch mode accepts one timestamp per line or raw log text, finds every 10, 13, 16 and 19 digit Unix value and every ISO 8601 date in it, and lists each one with its line number, Unix seconds, ISO date in your chosen zone and relative time. The table can be copied or downloaded as CSV.",
      },
      {
        q: "What date formats can I paste?",
        a: "Unix timestamps in four units (with or without thousands separators or a decimal fraction), ISO 8601 with a T or a space and any UTC offset, RFC 2822 dates as found in email headers, short relative phrases such as now, tomorrow, in 3 hours and 2 days ago, and anything else your browser can parse natively. A date that names no offset is read as wall-clock time in the selected time zone, and an impossible date such as February 30 is reported instead of rolled over.",
      },
    ],
  },
};
