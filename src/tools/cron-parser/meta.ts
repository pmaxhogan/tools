import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "cron-parser",
  icon: "CalendarClock",
  matrixSlug: "cron",
  name: "Cron Parser",
  description:
    "Read any cron expression in plain English field by field, catch a mistake before it ships, and preview the next fire times in your scheduler's time zone.",
  category: "Time",
  keywords: [
    "cron",
    "cron expression",
    "crontab",
    "cron parser",
    "cron to english",
    "cron schedule",
    "next run times",
    "cron expression generator",
  ],
  searchTerms: [
    "crontab generator",
    "cron tester",
    "cron validator",
    "cron to human readable",
    "cron next run time",
    "quartz cron expression",
    "aws eventbridge cron",
    "cron schedule builder",
    "crontab syntax checker",
    "cron every 5 minutes",
    "systemd timer",
    "node-cron syntax",
    "spring cron expression",
    "cron job scheduler",
    "kubernetes cronjob",
    "crontab guru",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "text",
      id: "tz",
      label: "Time zone",
      default: "UTC",
      placeholder: "UTC, America/Chicago, Europe/Berlin…",
    },
    { kind: "boolean", id: "seconds", label: "Expression includes seconds", default: false },
  ],
  examples: [
    { label: "Weekday business hours", input: "*/15 9-17 * * 1-5" },
    {
      label: "With a seconds field",
      input: "0 */15 9-17 * * 1-5",
      opts: { seconds: "true" },
    },
  ],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Explains a cron expression and shows when it will actually fire. The expression is split into labeled boxes, one per field, each with its own plain-English reading and its own error message, and the whole schedule is summarized in one sentence. Below that are the next ten fire times in any IANA time zone and a two week strip showing which days the job runs. It handles standard five-field crontab, six fields with a leading seconds column, Quartz with its optional year, and AWS EventBridge, including steps, ranges, lists, names, the @daily style shortcuts, and the L, W and # forms.",
    how: "Paste an expression such as */15 9-17 * * 1-5, or build one by typing into the field boxes or picking a common schedule. Pasting an expression in another shape switches the dialect for you, and switching dialect by hand converts what you have when it can be converted. Set the time zone to the one your scheduler runs in, then read the sentence, the two week strip, and the list of upcoming runs, each with a copy button for its ISO 8601 timestamp.",
    why: "The popular cron sites wrap the answer in ad slots, treat every dialect as crontab, or silently assume UTC and let you deploy a job that fires at the wrong hour. This one says which field is wrong and why, knows that Quartz and EventBridge number weekdays from 1 and need a question mark, prints the time zone offset in every timestamp, works offline after the first load, and your files and inputs never leave your device.",
    faq: [
      {
        q: "What is the difference between standard, Quartz and AWS EventBridge cron?",
        a: "Standard crontab has five fields, counts weekdays from 0 for Sunday, and runs when either day of month or day of week matches if both are restricted. Quartz adds a leading seconds field and an optional trailing year, counts weekdays from 1 for Sunday, and requires a question mark in one of the two day fields. EventBridge uses the Quartz day rules with no seconds field and a required year. Pick the dialect at the top and the boxes, validation and preview follow it.",
      },
      {
        q: "Why do some previewed times jump by an hour?",
        a: "Because they cross a daylight-saving boundary in the zone you selected. Cron fires on local wall-clock time, so a 2 AM daily job in America/New_York moves from -05:00 to -04:00 in March. Each timestamp prints its UTC offset so the jump is visible.",
      },
      {
        q: "Is my expression sent to a server?",
        a: "No. Parsing and the run preview happen entirely in your browser; your files and inputs never leave your device.",
      },
    ],
  },
};
