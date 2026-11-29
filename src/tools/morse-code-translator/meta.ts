import type { ToolMeta } from "../types";

export const meta: ToolMeta = {
  slug: "morse-code-translator",
  icon: "Radio",
  name: "Morse Code Translator",
  description:
    "Translate text to and from Morse code live, play it as audio at any speed with Farnsworth spacing, download a WAV, and key it by hand.",
  category: "Text",
  keywords: [
    "morse code translator",
    "text to morse code",
    "morse code to text",
    "morse code converter",
    "morse code alphabet",
    "sos morse code",
    "morse code decoder",
    "morse code generator",
    "morse code audio",
    "morse code player",
  ],
  searchTerms: [
    "dots and dashes translator",
    "telegraph code",
    "international morse code",
    "morse code timing",
    "words per minute morse",
    "morse code prosigns",
    "amateur radio morse code",
    "ham radio code",
    "cw code translator",
    "morse code sound",
    "farnsworth spacing",
    "morse code wav download",
    "morse code practice",
    "straight key practice",
    "morse code chart",
    "dit dah",
  ],
  input: "text/plain",
  output: "application/json",
  options: [
    {
      kind: "select",
      id: "separator",
      label: "Word separator",
      default: "space",
      ui: "segmented",
      options: [
        { value: "space", label: "Extra spaces", synonyms: ["gap", "triple space"] },
        { value: "slash-words", label: "Slash ( / )", synonyms: ["forward slash", "pipe"] },
      ],
    },
    {
      kind: "select",
      id: "dotChar",
      label: "Symbol style",
      default: "dot-dash",
      ui: "segmented",
      options: [
        { value: "dot-dash", label: "Dot / dash ( . - )", synonyms: ["symbols", "dots dashes"] },
        {
          value: "dit-dah-letters",
          label: "Dit / dah words",
          synonyms: ["spoken", "phonetic morse"],
        },
      ],
    },
    {
      kind: "number",
      id: "wpm",
      label: "Speed (words per minute)",
      default: 20,
      min: 5,
      max: 60,
      step: 1,
    },
  ],
  examples: [
    { label: "Encode SOS", input: "SOS" },
    { label: "Decode a message", input: "... --- ...", opts: { separator: "space" } },
  ],
  http: { method: "GET", contentType: "application/json" },
  copy: {
    what: "Translates between plain text and International Morse code in both directions at once: type in either box and the other follows. It plays the message as audio at any speed from 5 to 60 words per minute, with optional Farnsworth spacing and an adjustable tone, highlights each dot and dash as it sounds, and exports the result as a WAV file. It covers letters, digits, punctuation, and common prosigns like <AR> and <SOS>, and there is a straight key for sending by hand.",
    how: "Type a message in the Text box to get its Morse, or type dots and dashes in the Morse box to get text back, with one space between letters and a slash between words. Press Play to hear it, and use the sliders to set the speed, the Farnsworth spacing, and the tone. To practice sending, hold the key button (or Space while it has focus): short presses become dots, long ones dashes, and your pauses split letters and words.",
    why: "Most Morse translators online only go one direction, refuse the whole message over one unsupported character, or play audio at a single fixed speed. This one translates both ways live, keeps going past a character it cannot send and tells you which one it was, and uses real PARIS-standard timing with Farnsworth spacing for learners, all with no ads: your files and inputs never leave your device.",
    faq: [
      {
        q: "What is Farnsworth spacing?",
        a: "A way to learn Morse by ear. Each character is sent at full speed, so you learn its sound as a whole, while the gaps between letters and words are stretched to give you time to recognize it. Set the speed to the character rate you want to learn, such as 20 words per minute, and pull the Farnsworth slider down to the overall rate you can copy, such as 10. Leaving the two equal gives standard timing.",
      },
      {
        q: "What is the PARIS standard for words per minute?",
        a: 'Morse speed is measured by how long it takes to send the word "PARIS" (including its trailing word gap) repeatedly at a given rate. One dit lasts 1200 divided by the WPM figure in milliseconds; a dah is three dits, the gap between letters is three dits, and the gap between words is seven dits. The exact figures for your settings are shown under the sliders.',
      },
      {
        q: "What happens to characters that have no Morse code?",
        a: "Accented letters are sent as their base letter, so an accented e goes out as E. Anything else with no code, such as an emoji or a tilde, appears as a # in the Morse box, is skipped in playback, and is listed under the boxes so you know what was left out. The rest of the message is still translated.",
      },
    ],
  },
};
