import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "gam-command-builder",
  icon: "Terminal",
  matrixSlug: "gam",
  name: "GAM Command Builder",
  description:
    "Build correct GAM commands for Google Workspace admin tasks from plain English intent.",
  category: "Homelab",
  keywords: [
    "gam command builder",
    "gam suspend user command",
    "gam google workspace examples",
    "gamadv-xtd3 syntax",
    "gam bulk users",
    "gam transfer drive ownership",
    "gam offboard user checklist",
  ],
  searchTerms: [
    "google workspace admin cli",
    "gam7 syntax",
    "gam cheat sheet",
    "gam suspend user",
    "gam create user",
    "gam offboarding",
    "workspace bulk user management",
    "admin console cli alternative",
    "gam command generator",
    "google admin sdk cli",
    "gam bulk operations",
    "workspace admin scripting",
    "gam wiki alternative",
    "gam delete user command",
    "it admin automation",
    "google directory api cli",
  ],
  input: "text/plain",
  output: "application/json",
  primaryOutput: ["Command"],
  inputPlaceholder: "suspend a user",
  options: [
    {
      kind: "select",
      id: "category",
      label: "Category",
      default: "all",
      options: [
        {
          value: "all",
          label: "All categories",
          synonyms: ["everything", "whole catalog", "no filter"],
        },
        {
          value: "reports",
          label: "Reports, devices and diagnostics",
          synonyms: ["diagnostics", "audit", "device management", "logs", "mobile devices"],
        },
      ],
      groups: [
        {
          label: "Identity and access",
          synonyms: ["accounts", "user management", "permissions", "iam", "org structure"],
          options: [
            { value: "users", label: "Users", synonyms: ["accounts", "user accounts", "staff"] },
            {
              value: "groups",
              label: "Groups",
              synonyms: ["mailing lists", "distribution lists", "group membership"],
            },
            {
              value: "org-units",
              label: "Org units",
              synonyms: ["organizational units", "ous", "org structure"],
            },
            {
              value: "licenses",
              label: "Licenses",
              synonyms: ["license assignment", "skus", "seat management"],
            },
          ],
        },
        {
          label: "Content and communication",
          synonyms: ["google apps", "collaboration", "messaging", "productivity apps"],
          options: [
            {
              value: "drive",
              label: "Drive and shared drives",
              synonyms: ["google drive", "team drives", "file ownership", "shared drive"],
            },
            {
              value: "gmail",
              label: "Gmail",
              synonyms: ["email", "mail filters", "mailbox", "message deletion"],
            },
            {
              value: "calendar",
              label: "Calendar",
              synonyms: ["google calendar", "scheduling", "events"],
            },
          ],
        },
      ],
    },
    {
      kind: "boolean",
      id: "gamadv",
      label: "I still run GAMADV-XTD3",
      default: false,
    },
  ],
  examples: [
    { label: "Suspend a user", input: "suspend a user", opts: { category: "all" } },
    { label: "Offboard a leaver", input: "offboard a leaver", opts: { category: "all" } },
  ],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Describe a Google Workspace admin task in plain English and this returns the GAM command that does it, with every angle bracket placeholder explained and a filled in example you can adapt. The catalog is hand written against the GAM7 wiki and the BNF grammar GAM ships beside its binary, and it covers users, groups, org units, licenses, Drive and shared drives, Gmail, Calendar, reports and device management. Each recipe carries the gotchas that bite in practice, such as Git Bash rewriting a leading slash org unit path into a Windows directory, print filelist quietly adding an owner clause to your query so it returns nothing and exits happy, max_to_trash defaulting to one rather than unlimited, and Gmail deletions staying a dry run until you append doit. Commands that change or remove data are flagged, and the handful of recipes that only one fork accepts say so.",
    how: 'Type what you want to do, like "suspend a user", "transfer drive ownership" or "wipe a mobile device". One clear winner expands into the full breakdown: the command template, each parameter with a description and an example, the notes, and an assembled example command you can copy. A broader search lists the matching recipes with their commands so you can pick one, and searching a recipe id such as user-suspend or user-offboard jumps straight to it. Set the category to narrow the catalog, and turn on the GAMADV-XTD3 switch if you are still on that fork so its spellings rank first and the GAM7 only ones get marked.',
    why: "GAM's power is real, but its documentation is a wiki maze, the forks blur together in every search result, and one wrong flag lands on your whole domain rather than the one account you meant. Worse, several of GAM's sharpest traps fail silently: a query that returns zero rows and exit code zero, or a domain wide cleanup that quietly skips every mailbox with more than one match. This gives you the command, its placeholders and the gotcha in one screen, with destructive operations called out and a dry run suggested before you commit. It never touches your Workspace, holds no credentials and asks for no admin consent, because it only writes text: your files and inputs never leave your device.",
    faq: [
      {
        q: "Does this run the commands against my Workspace?",
        a: "No. It only builds the text of a command for you to read, adapt and paste into your own terminal, where your own GAM install and your own admin credentials decide what actually happens. There is no Google sign in here, no OAuth consent, and no connection to your domain at all. Nothing is executed until you run it yourself.",
      },
      {
        q: "GAM7 or GAMADV-XTD3, which syntax do I get?",
        a: "GAM7, and for almost every command that is the same answer either way. GAMADV-XTD3 was not a rival fork that drifted apart, it is the lineage GAM7 continues: its own README says it has been replaced by GAM7, and its last release was 7.05.08 in March 2025. So GAM7 is mostly a superset, and only a handful of recipes here are genuinely fork specific, each labeled and explained. The real syntax mismatch people hit is legacy GAM 4, 5 and 6, the older gam.py lineage, which is a different thing again. Run gam version before you trust any example you found online.",
      },
      {
        q: "Is what I type here uploaded anywhere?",
        a: "No. The catalog ships with the page and the search runs in your browser, so your files and inputs never leave your device. That matters here, because the words you search are a fair description of what you are about to do to your organization, and the example values you adapt tend to contain real user addresses and real file ids.",
      },
    ],
  },
};
