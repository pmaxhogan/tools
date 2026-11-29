/**
 * The curl API for tools.maxhogan.dev.
 *
 * PROJECT.md sections 1 to 3: server code is stateless and pure request to
 * response. Nothing is stored, nothing is logged, no accounts. Every endpoint
 * here is the exact same pure `run()` the web page calls, so the third
 * surface is free rather than a reimplementation (rule 27).
 *
 * The one named exception (server policy, rule 4) is the WebRTC signaling
 * relay for Local File Drop, an in-memory Durable Object in ./drop-room.ts
 * that forwards SDP and ICE between two browsers for a few minutes and never
 * touches storage or file bytes.
 *
 * Routing: /api and /api/* are handled here. Everything else is served
 * straight from the static Astro build by the assets binding, with one
 * exception: /models/* files that were split at build time to fit under the
 * 25 MiB per asset cap are stitched back together here (see reassemble).
 */
import { ToolError, type OptionSpec, type ToolMeta } from "../src/tools/types";
import { flattenSelectOptions } from "../src/lib/select-options";
import { SIGNAL_PATH_PREFIX } from "../src/tools/p2p-file-transfer/index";
import { handleSignalRequest, type DurableObjectNamespace } from "./drop-room";
import { handleMcpRelay } from "./mcp-relay";
import { handleEcho, handleHeaderInspector } from "./reflect";

export { DropRoom } from "./drop-room";

import { meta as baseConverterMeta } from "../src/tools/base-converter/meta";
import { run as baseConverterRun } from "../src/tools/base-converter/index";
import { meta as caseConverterMeta } from "../src/tools/case-converter/meta";
import { run as caseConverterRun } from "../src/tools/case-converter/index";
import { meta as cronParserMeta } from "../src/tools/cron-parser/meta";
import { run as cronParserRun } from "../src/tools/cron-parser/index";
import { meta as csvViewerMeta } from "../src/tools/csv-viewer/meta";
import { run as csvViewerRun } from "../src/tools/csv-viewer/index";
import { meta as dataFormatConverterMeta } from "../src/tools/data-format-converter/meta";
import { run as dataFormatConverterRun } from "../src/tools/data-format-converter/index";
import { meta as decodeAnythingMeta } from "../src/tools/decode-anything/meta";
import { run as decodeAnythingRun } from "../src/tools/decode-anything/index";
import { meta as diffCheckerMeta } from "../src/tools/diff-checker/meta";
import { run as diffCheckerRun } from "../src/tools/diff-checker/index";
import { meta as discordTimestampMeta } from "../src/tools/discord-timestamp/meta";
import { run as discordTimestampRun } from "../src/tools/discord-timestamp/index";
import { meta as durationCalculatorMeta } from "../src/tools/duration-calculator/meta";
import { run as durationCalculatorRun } from "../src/tools/duration-calculator/index";
import { meta as electromagneticSpectrumMeta } from "../src/tools/electromagnetic-spectrum/meta";
import { run as electromagneticSpectrumRun } from "../src/tools/electromagnetic-spectrum/index";
import { meta as emailHeaderAnalyzerMeta } from "../src/tools/email-header-analyzer/meta";
import { run as emailHeaderAnalyzerRun } from "../src/tools/email-header-analyzer/index";
import { meta as epochConverterMeta } from "../src/tools/epoch-converter/meta";
import { run as epochConverterRun } from "../src/tools/epoch-converter/index";
import { meta as escapeUnescapeMeta } from "../src/tools/escape-unescape/meta";
import { run as escapeUnescapeRun } from "../src/tools/escape-unescape/index";
import { meta as factorioBlueprintDecoderMeta } from "../src/tools/factorio-blueprint-decoder/meta";
import { run as factorioBlueprintDecoderRun } from "../src/tools/factorio-blueprint-decoder/index";
import { meta as figletMeta } from "../src/tools/figlet/meta";
import { run as figletRun } from "../src/tools/figlet/index";
import { meta as gamCommandBuilderMeta } from "../src/tools/gam-command-builder/meta";
import { run as gamCommandBuilderRun } from "../src/tools/gam-command-builder/index";
import { meta as hashGeneratorMeta } from "../src/tools/hash-generator/meta";
import { run as hashGeneratorRun } from "../src/tools/hash-generator/index";
import { meta as invisibleCharacterDetectorMeta } from "../src/tools/invisible-character-detector/meta";
import { run as invisibleCharacterDetectorRun } from "../src/tools/invisible-character-detector/index";
import { meta as jsonFormatterMeta } from "../src/tools/json-formatter/meta";
import { run as jsonFormatterRun } from "../src/tools/json-formatter/index";
import { meta as jsonSchemaValidatorMeta } from "../src/tools/json-schema-validator/meta";
import { run as jsonSchemaValidatorRun } from "../src/tools/json-schema-validator/index";
import { meta as jsonToTypescriptMeta } from "../src/tools/json-to-typescript/meta";
import { run as jsonToTypescriptRun } from "../src/tools/json-to-typescript/index";
import { meta as lineSorterMeta } from "../src/tools/line-sorter/meta";
import { run as lineSorterRun } from "../src/tools/line-sorter/index";
import { meta as mojibakeFixerMeta } from "../src/tools/mojibake-fixer/meta";
import { run as mojibakeFixerRun } from "../src/tools/mojibake-fixer/index";
import { meta as oauthScopeDecoderMeta } from "../src/tools/oauth-scope-decoder/meta";
import { run as oauthScopeDecoderRun } from "../src/tools/oauth-scope-decoder/index";
import { meta as placeholderImageMeta } from "../src/tools/placeholder-image/meta";
import { run as placeholderImageRun } from "../src/tools/placeholder-image/index";
import { meta as snowflakeDecoderMeta } from "../src/tools/snowflake-decoder/meta";
import { run as snowflakeDecoderRun } from "../src/tools/snowflake-decoder/index";
import { meta as smartctlAnalyzerMeta } from "../src/tools/smartctl-analyzer/meta";
import { run as smartctlAnalyzerRun } from "../src/tools/smartctl-analyzer/index";
import { meta as sqlFormatterMeta } from "../src/tools/sql-formatter/meta";
import { run as sqlFormatterRun } from "../src/tools/sql-formatter/index";
import { meta as subtitleEditorMeta } from "../src/tools/subtitle-editor/meta";
import { run as subtitleEditorRun } from "../src/tools/subtitle-editor/index";
import { meta as unicodePickerMeta } from "../src/tools/unicode-picker/meta";
import { run as unicodePickerRun } from "../src/tools/unicode-picker/index";
import { meta as urlParserMeta } from "../src/tools/url-parser/meta";
import { run as urlParserRun } from "../src/tools/url-parser/index";
import { meta as userAgentParserMeta } from "../src/tools/user-agent-parser/meta";
import { run as userAgentParserRun } from "../src/tools/user-agent-parser/index";
import { meta as uuidMeta } from "../src/tools/uuid/meta";
import { run as uuidRun } from "../src/tools/uuid/index";
import { meta as weekNumberMeta } from "../src/tools/week-number/meta";
import { run as weekNumberRun } from "../src/tools/week-number/index";
import { meta as terminalQrCodeMeta } from "../src/tools/terminal-qr-code/meta";
import { run as terminalQrCodeRun } from "../src/tools/terminal-qr-code/index";
import { meta as systemdUnitBuilderMeta } from "../src/tools/systemd-unit-builder/meta";
import { run as systemdUnitBuilderRun } from "../src/tools/systemd-unit-builder/index";
import { meta as hashIdentifierMeta } from "../src/tools/hash-identifier/meta";
import { run as hashIdentifierRun } from "../src/tools/hash-identifier/index";
import { meta as raidzCalculatorMeta } from "../src/tools/raidz-calculator/meta";
import { run as raidzCalculatorRun } from "../src/tools/raidz-calculator/index";
import { meta as certificateDecoderMeta } from "../src/tools/certificate-decoder/meta";
import { run as certificateDecoderRun } from "../src/tools/certificate-decoder/index";
import { meta as dockerComposeConverterMeta } from "../src/tools/docker-compose-converter/meta";
import { run as dockerComposeConverterRun } from "../src/tools/docker-compose-converter/index";
import { meta as ohmsLawCalculatorMeta } from "../src/tools/ohms-law-calculator/meta";
import { run as ohmsLawCalculatorRun } from "../src/tools/ohms-law-calculator/index";
import { meta as promqlFormatterMeta } from "../src/tools/promql-formatter/meta";
import { run as promqlFormatterRun } from "../src/tools/promql-formatter/index";
import { meta as subnetCalculatorMeta } from "../src/tools/subnet-calculator/meta";
import { run as subnetCalculatorRun } from "../src/tools/subnet-calculator/index";
import { meta as chartMakerMeta } from "../src/tools/chart-maker/meta";
import { run as chartMakerRun } from "../src/tools/chart-maker/index";
import { meta as colorPickerMeta } from "../src/tools/color-picker/meta";
import { run as colorPickerRun } from "../src/tools/color-picker/index";
import { meta as echoMeta } from "../src/tools/echo/meta";
import { run as echoRun } from "../src/tools/echo/index";
import { meta as httpHeaderInspectorMeta } from "../src/tools/http-header-inspector/meta";
import { run as httpHeaderInspectorRun } from "../src/tools/http-header-inspector/index";
import { meta as photographyCalculatorMeta } from "../src/tools/photography-calculator/meta";
import { run as photographyCalculatorRun } from "../src/tools/photography-calculator/index";
import { meta as resistorColorCodeCalculatorMeta } from "../src/tools/resistor-color-code-calculator/meta";
import { run as resistorColorCodeCalculatorRun } from "../src/tools/resistor-color-code-calculator/index";
import { meta as reverseProxyConfigGeneratorMeta } from "../src/tools/reverse-proxy-config-generator/meta";
import { run as reverseProxyConfigGeneratorRun } from "../src/tools/reverse-proxy-config-generator/index";
import { meta as barcodeGeneratorMeta } from "../src/tools/barcode-generator/meta";
import { run as barcodeGeneratorRun } from "../src/tools/barcode-generator/index";
import { meta as coordinateConverterMeta } from "../src/tools/coordinate-converter/meta";
import { run as coordinateConverterRun } from "../src/tools/coordinate-converter/index";
import { meta as keyboardHeatmapMeta } from "../src/tools/keyboard-heatmap/meta";
import { run as keyboardHeatmapRun } from "../src/tools/keyboard-heatmap/index";
import { meta as wireGaugeCalculatorMeta } from "../src/tools/wire-gauge-calculator/meta";
import { run as wireGaugeCalculatorRun } from "../src/tools/wire-gauge-calculator/index";
import { meta as audioDataCodecMeta } from "../src/tools/audio-data-codec/meta";
import { run as audioDataCodecRun } from "../src/tools/audio-data-codec/index";
import { meta as distanceBearingCalculatorMeta } from "../src/tools/distance-bearing-calculator/meta";
import { run as distanceBearingCalculatorRun } from "../src/tools/distance-bearing-calculator/index";
import { meta as markdownTableEditorMeta } from "../src/tools/markdown-table-editor/meta";
import { run as markdownTableEditorRun } from "../src/tools/markdown-table-editor/index";
import { meta as printCostCalculatorMeta } from "../src/tools/print-cost-calculator/meta";
import { run as printCostCalculatorRun } from "../src/tools/print-cost-calculator/index";
import { meta as chemicalLookupMeta } from "../src/tools/chemical-lookup/meta";
import { run as chemicalLookupRun } from "../src/tools/chemical-lookup/index";
import { meta as ghsPictogramLookupMeta } from "../src/tools/ghs-pictogram-lookup/meta";
import { run as ghsPictogramLookupRun } from "../src/tools/ghs-pictogram-lookup/index";
import { meta as molarMassCalculatorMeta } from "../src/tools/molar-mass-calculator/meta";
import { run as molarMassCalculatorRun } from "../src/tools/molar-mass-calculator/index";
import { meta as nfpa704FireDiamondMeta } from "../src/tools/nfpa-704-fire-diamond/meta";
import { run as nfpa704FireDiamondRun } from "../src/tools/nfpa-704-fire-diamond/index";
import { meta as periodicTableMeta } from "../src/tools/periodic-table/meta";
import { run as periodicTableRun } from "../src/tools/periodic-table/index";
import { meta as airportCodeLookupMeta } from "../src/tools/airport-code-lookup/meta";
import { run as airportCodeLookupRun } from "../src/tools/airport-code-lookup/index";
import { meta as countryCodeLookupMeta } from "../src/tools/country-code-lookup/meta";
import { run as countryCodeLookupRun } from "../src/tools/country-code-lookup/index";
import { meta as languageCodeLookupMeta } from "../src/tools/language-code-lookup/meta";
import { run as languageCodeLookupRun } from "../src/tools/language-code-lookup/index";
import { meta as wikidataCitiesDatabaseMeta } from "../src/tools/wikidata-cities-database/meta";
import { run as wikidataCitiesDatabaseRun } from "../src/tools/wikidata-cities-database/index";
import { meta as cipherToolMeta } from "../src/tools/cipher-tool/meta";
import { run as cipherToolRun } from "../src/tools/cipher-tool/index";
import { meta as fancyTextGeneratorMeta } from "../src/tools/fancy-text-generator/meta";
import { run as fancyTextGeneratorRun } from "../src/tools/fancy-text-generator/index";
import { meta as loremIpsumGeneratorMeta } from "../src/tools/lorem-ipsum-generator/meta";
import { run as loremIpsumGeneratorRun } from "../src/tools/lorem-ipsum-generator/index";
import { meta as morseCodeTranslatorMeta } from "../src/tools/morse-code-translator/meta";
import { run as morseCodeTranslatorRun } from "../src/tools/morse-code-translator/index";
import { meta as natoPhoneticAlphabetMeta } from "../src/tools/nato-phonetic-alphabet/meta";
import { run as natoPhoneticAlphabetRun } from "../src/tools/nato-phonetic-alphabet/index";
import { meta as numberToWordsMeta } from "../src/tools/number-to-words/meta";
import { run as numberToWordsRun } from "../src/tools/number-to-words/index";
import { meta as romanNumeralConverterMeta } from "../src/tools/roman-numeral-converter/meta";
import { run as romanNumeralConverterRun } from "../src/tools/roman-numeral-converter/index";
import { meta as antennaLengthCalculatorMeta } from "../src/tools/antenna-length-calculator/meta";
import { run as antennaLengthCalculatorRun } from "../src/tools/antenna-length-calculator/index";
import { meta as coaxCableLossMeta } from "../src/tools/coax-cable-loss/meta";
import { run as coaxCableLossRun } from "../src/tools/coax-cable-loss/index";
import { meta as dbmWattsVoltsMeta } from "../src/tools/dbm-watts-volts/meta";
import { run as dbmWattsVoltsRun } from "../src/tools/dbm-watts-volts/index";
import { meta as fresnelZoneMeta } from "../src/tools/fresnel-zone/meta";
import { run as fresnelZoneRun } from "../src/tools/fresnel-zone/index";
import { meta as lcResonanceMeta } from "../src/tools/lc-resonance/meta";
import { run as lcResonanceRun } from "../src/tools/lc-resonance/index";
import { meta as pathLossLinkBudgetMeta } from "../src/tools/path-loss-link-budget/meta";
import { run as pathLossLinkBudgetRun } from "../src/tools/path-loss-link-budget/index";
import { meta as vswrReturnLossMeta } from "../src/tools/vswr-return-loss/meta";
import { run as vswrReturnLossRun } from "../src/tools/vswr-return-loss/index";
import { meta as wavelengthFrequencyMeta } from "../src/tools/wavelength-frequency/meta";
import { run as wavelengthFrequencyRun } from "../src/tools/wavelength-frequency/index";
import { meta as tool555TimerCalculatorMeta } from "../src/tools/555-timer-calculator/meta";
import { run as tool555TimerCalculatorRun } from "../src/tools/555-timer-calculator/index";
import { meta as capacitorCodeDecoderMeta } from "../src/tools/capacitor-code-decoder/meta";
import { run as capacitorCodeDecoderRun } from "../src/tools/capacitor-code-decoder/index";
import { meta as ledResistorCalculatorMeta } from "../src/tools/led-resistor-calculator/meta";
import { run as ledResistorCalculatorRun } from "../src/tools/led-resistor-calculator/index";
import { meta as pcbTraceWidthMeta } from "../src/tools/pcb-trace-width/meta";
import { run as pcbTraceWidthRun } from "../src/tools/pcb-trace-width/index";
import { meta as voltageDividerMeta } from "../src/tools/voltage-divider/meta";
import { run as voltageDividerRun } from "../src/tools/voltage-divider/index";
import { meta as boxShadowGeneratorMeta } from "../src/tools/box-shadow-generator/meta";
import { run as boxShadowGeneratorRun } from "../src/tools/box-shadow-generator/index";
import { meta as clipPathGeneratorMeta } from "../src/tools/clip-path-generator/meta";
import { run as clipPathGeneratorRun } from "../src/tools/clip-path-generator/index";
import { meta as cssGradientGeneratorMeta } from "../src/tools/css-gradient-generator/meta";
import { run as cssGradientGeneratorRun } from "../src/tools/css-gradient-generator/index";
import { meta as cssKeyframesBuilderMeta } from "../src/tools/css-keyframes-builder/meta";
import { run as cssKeyframesBuilderRun } from "../src/tools/css-keyframes-builder/index";
import { meta as cubicBezierEasingEditorMeta } from "../src/tools/cubic-bezier-easing-editor/meta";
import { run as cubicBezierEasingEditorRun } from "../src/tools/cubic-bezier-easing-editor/index";
import { meta as fluidClampCalculatorMeta } from "../src/tools/fluid-clamp-calculator/meta";
import { run as fluidClampCalculatorRun } from "../src/tools/fluid-clamp-calculator/index";
import { meta as colorContrastCheckerMeta } from "../src/tools/color-contrast-checker/meta";
import { run as colorContrastCheckerRun } from "../src/tools/color-contrast-checker/index";
import { meta as bufferCalculatorMeta } from "../src/tools/buffer-calculator/meta";
import { run as bufferCalculatorRun } from "../src/tools/buffer-calculator/index";
import { meta as chemicalEquationBalancerMeta } from "../src/tools/chemical-equation-balancer/meta";
import { run as chemicalEquationBalancerRun } from "../src/tools/chemical-equation-balancer/index";
import { meta as dilutionCalculatorMeta } from "../src/tools/dilution-calculator/meta";
import { run as dilutionCalculatorRun } from "../src/tools/dilution-calculator/index";
import { meta as electronConfigurationMeta } from "../src/tools/electron-configuration/meta";
import { run as electronConfigurationRun } from "../src/tools/electron-configuration/index";
import { meta as empiricalFormulaCalculatorMeta } from "../src/tools/empirical-formula-calculator/meta";
import { run as empiricalFormulaCalculatorRun } from "../src/tools/empirical-formula-calculator/index";
import { meta as halfLifeDecayMeta } from "../src/tools/half-life-decay/meta";
import { run as halfLifeDecayRun } from "../src/tools/half-life-decay/index";
import { meta as molaritySolutionPrepMeta } from "../src/tools/molarity-solution-prep/meta";
import { run as molaritySolutionPrepRun } from "../src/tools/molarity-solution-prep/index";
import { meta as phPohCalculatorMeta } from "../src/tools/ph-poh-calculator/meta";
import { run as phPohCalculatorRun } from "../src/tools/ph-poh-calculator/index";
import { meta as stoichiometryCalculatorMeta } from "../src/tools/stoichiometry-calculator/meta";
import { run as stoichiometryCalculatorRun } from "../src/tools/stoichiometry-calculator/index";
import { meta as julianDateConverterMeta } from "../src/tools/julian-date-converter/meta";
import { run as julianDateConverterRun } from "../src/tools/julian-date-converter/index";
import { meta as magnitudeCalculatorMeta } from "../src/tools/magnitude-calculator/meta";
import { run as magnitudeCalculatorRun } from "../src/tools/magnitude-calculator/index";
import { meta as isotopeAbundanceLookupMeta } from "../src/tools/isotope-abundance-lookup/meta";
import { run as isotopeAbundanceLookupRun } from "../src/tools/isotope-abundance-lookup/index";
import { meta as orbitalMechanicsCalculatorMeta } from "../src/tools/orbital-mechanics-calculator/meta";
import { run as orbitalMechanicsCalculatorRun } from "../src/tools/orbital-mechanics-calculator/index";
import { meta as windChillHeatIndexDewPointMeta } from "../src/tools/wind-chill-heat-index-dew-point/meta";
import { run as windChillHeatIndexDewPointRun } from "../src/tools/wind-chill-heat-index-dew-point/index";
import { meta as pressureAltitudeMeta } from "../src/tools/pressure-altitude/meta";
import { run as pressureAltitudeRun } from "../src/tools/pressure-altitude/index";
import { meta as earthquakeMagnitudeEnergyMeta } from "../src/tools/earthquake-magnitude-energy/meta";
import { run as earthquakeMagnitudeEnergyRun } from "../src/tools/earthquake-magnitude-energy/index";
import { meta as netherPortalCalculatorMeta } from "../src/tools/nether-portal-calculator/meta";
import { run as netherPortalCalculatorRun } from "../src/tools/nether-portal-calculator/index";
import { meta as beaconCalculatorMeta } from "../src/tools/beacon-calculator/meta";
import { run as beaconCalculatorRun } from "../src/tools/beacon-calculator/index";
import { meta as tickTimeConverterMeta } from "../src/tools/tick-time-converter/meta";
import { run as tickTimeConverterRun } from "../src/tools/tick-time-converter/index";
import { meta as pixelCircleGeneratorMeta } from "../src/tools/pixel-circle-generator/meta";
import { run as pixelCircleGeneratorRun } from "../src/tools/pixel-circle-generator/index";
import { meta as moonPhaseCalculatorMeta } from "../src/tools/moon-phase-calculator/meta";
import { run as moonPhaseCalculatorRun } from "../src/tools/moon-phase-calculator/index";
import { meta as planetPositionsMeta } from "../src/tools/planet-positions/meta";
import { run as planetPositionsRun } from "../src/tools/planet-positions/index";

export interface Env {
  /** Static assets from the Astro build. */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Signaling rooms for Local File Drop (see ./drop-room.ts). */
  DROP_ROOMS: DurableObjectNamespace;
}

type Options = Record<string, unknown>;

interface Endpoint {
  meta: ToolMeta;
  run: (input: string, opts: Options) => unknown;
  /** Example input for the /api index. Omitted for tools that take no input. */
  sample?: string;
  /** Example option query string for the /api index, without the leading "?". */
  sampleQuery?: string;
  /** Full replacement for the generated sample command, when a one-liner will not do. */
  sampleCommand?: (base: string) => string;
}

/**
 * Adapts a tool's typed `run` to the uniform shape the router calls. The casts
 * live here so nothing downstream has to know a tool's option type, and tools
 * that ignore their input (generators) still fit the same signature.
 */
function expose<I, O, P>(
  meta: ToolMeta,
  run: (input: I, opts: P) => O | Promise<O>,
  extras: Omit<Endpoint, "meta" | "run"> = {},
): Endpoint {
  return {
    meta,
    run: (input, opts) => run(input as unknown as I, opts as unknown as P),
    ...extras,
  };
}

/**
 * Every tool exposed over HTTP, in index order. Tools whose meta has no `http`
 * are absent by construction: adding one here without `http` is filtered out
 * below.
 *
 * Wrangler bundles this worker separately from the Astro client build, so the
 * static imports above cost the site nothing in page weight.
 */
const ALL: Endpoint[] = [
  expose(baseConverterMeta, baseConverterRun, { sample: "255", sampleQuery: "inputBase=auto" }),
  expose(caseConverterMeta, caseConverterRun, { sample: "parseHTMLDocument" }),
  expose(cronParserMeta, cronParserRun, { sample: "0 9 * * 1-5", sampleQuery: "tz=UTC" }),
  expose(csvViewerMeta, csvViewerRun, {
    sampleQuery: "view=stats",
    sampleCommand: (base) =>
      `printf 'name,price\\nwidget,9.50\\ngadget,120\\n' | curl -X POST --data-binary @- "${base}/api/csv-viewer?view=stats"`,
  }),
  expose(dataFormatConverterMeta, dataFormatConverterRun, {
    sampleQuery: "from=auto&to=yaml",
    sampleCommand: (base) =>
      `printf '{"name":"Ada","tags":["a","b"]}' | curl -X POST --data-binary @- "${base}/api/data-format-converter?to=yaml"`,
  }),
  expose(decodeAnythingMeta, decodeAnythingRun, {
    sample: "eyJoZWxsbyI6IndvcmxkIn0=",
    sampleQuery: "maxDepth=10",
  }),
  expose(diffCheckerMeta, diffCheckerRun, {
    sampleQuery: "mode=lines",
    sampleCommand: (base) =>
      `printf 'a\\nb\\n=====\\na\\nc\\n' | curl -X POST --data-binary @- "${base}/api/diff-checker?mode=lines"`,
  }),
  expose(discordTimestampMeta, discordTimestampRun, { sample: "2026-08-06T21:00:00Z" }),
  expose(durationCalculatorMeta, durationCalculatorRun, { sample: "1h 30m + 45m" }),
  expose(electromagneticSpectrumMeta, electromagneticSpectrumRun, {
    sampleQuery: "query=2.45%20GHz",
  }),
  expose(emailHeaderAnalyzerMeta, emailHeaderAnalyzerRun, {
    sampleQuery: "section=hops",
    sampleCommand: (base) =>
      `curl -X POST --data-binary @headers.txt "${base}/api/email-header-analyzer?section=all"`,
  }),
  expose(epochConverterMeta, epochConverterRun, {
    sample: "1754521200",
    sampleQuery: "tz=America/Chicago",
  }),
  expose(escapeUnescapeMeta, escapeUnescapeRun, {
    sample: 'He said "hi"',
    sampleQuery: "format=json&direction=escape",
  }),
  expose(factorioBlueprintDecoderMeta, factorioBlueprintDecoderRun, {
    sampleQuery: "operation=inspect",
    sampleCommand: (base) =>
      `printf '0eNqrVkrKKU0tKMrMK1GyqlbKTC...' | curl -X POST --data-binary @- "${base}/api/factorio-blueprint-decoder?operation=inspect"`,
  }),
  expose(figletMeta, figletRun, { sample: "hello", sampleQuery: "font=Standard" }),
  expose(gamCommandBuilderMeta, gamCommandBuilderRun, {
    sample: "suspend user",
    sampleQuery: "category=all",
  }),
  expose(hashGeneratorMeta, hashGeneratorRun, { sample: "hello world" }),
  expose(invisibleCharacterDetectorMeta, invisibleCharacterDetectorRun, {
    sample: "hello​world",
    sampleQuery: "mode=report",
  }),
  expose(jsonFormatterMeta, jsonFormatterRun, {
    sample: '{"b":1,"a":2}',
    sampleQuery: "mode=format&indent=2",
  }),
  expose(jsonSchemaValidatorMeta, jsonSchemaValidatorRun, {
    sampleQuery: "draft=2020-12",
    sampleCommand: (base) =>
      `printf '{"schema":{"type":"object","required":["name"]},"data":{"age":3}}' | curl -X POST --data-binary @- "${base}/api/json-schema-validator"`,
  }),
  expose(jsonToTypescriptMeta, jsonToTypescriptRun, {
    sampleQuery: "target=typescript&rootName=User",
    sampleCommand: (base) =>
      `printf '{"name":"Ada","langs":["ts"]}' | curl -X POST --data-binary @- "${base}/api/json-to-typescript?target=typescript&rootName=User"`,
  }),
  expose(lineSorterMeta, lineSorterRun, {
    sampleQuery: "operation=sort-az",
    sampleCommand: (base) =>
      `printf 'banana\\napple\\ncherry\\n' | curl -X POST --data-binary @- "${base}/api/line-sorter?operation=sort-az"`,
  }),
  expose(mojibakeFixerMeta, mojibakeFixerRun, { sample: "donâ€™t", sampleQuery: "chain=auto" }),
  expose(oauthScopeDecoderMeta, oauthScopeDecoderRun, {
    sample: "repo delete_repo read:user",
    sampleQuery: "sort=risk",
  }),
  expose(placeholderImageMeta, placeholderImageRun, { sampleQuery: "width=600&height=400" }),
  expose(snowflakeDecoderMeta, snowflakeDecoderRun, {
    sample: "175928847299117063",
    sampleQuery: "platform=discord",
  }),
  expose(smartctlAnalyzerMeta, smartctlAnalyzerRun, {
    sampleQuery: "detail=verdict",
    sampleCommand: (base) =>
      `smartctl -a /dev/sda | curl -X POST --data-binary @- "${base}/api/smartctl-analyzer"`,
  }),
  expose(sqlFormatterMeta, sqlFormatterRun, {
    sampleQuery: "dialect=postgresql&keywordCase=upper",
    sampleCommand: (base) =>
      `printf 'select id,name from users where id=1' | curl -X POST --data-binary @- "${base}/api/sql-formatter?dialect=postgresql"`,
  }),
  expose(subtitleEditorMeta, subtitleEditorRun, {
    sampleQuery: "operation=shift&offset=%2B2.5",
    sampleCommand: (base) =>
      `printf '1\\n00:00:01,000 --> 00:00:02,000\\nHello\\n' | curl -X POST --data-binary @- "${base}/api/subtitle-editor?operation=shift&offset=%2B2.5"`,
  }),
  expose(unicodePickerMeta, unicodePickerRun, { sample: "arrow", sampleQuery: "category=arrows" }),
  expose(urlParserMeta, urlParserRun, { sample: "https://example.com/a/b?x=1&y=2#frag" }),
  expose(userAgentParserMeta, userAgentParserRun, {
    sample:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  }),
  expose(uuidMeta, uuidRun, { sampleQuery: "version=v4&count=3" }),
  expose(weekNumberMeta, weekNumberRun, { sample: "2026-08-06" }),
  expose(terminalQrCodeMeta, terminalQrCodeRun, {
    sample: "https://tools.maxhogan.dev",
    sampleQuery: "ecc=M",
  }),
  expose(systemdUnitBuilderMeta, systemdUnitBuilderRun, {
    sampleQuery: "description=My%20app&exec=%2Fusr%2Fbin%2Fmyapp&restart=on-failure",
  }),
  expose(hashIdentifierMeta, hashIdentifierRun, {
    sample: "5f4dcc3b5aa765d61d8327deb882cf99",
    sampleQuery: "hashcatMode=true",
  }),
  expose(raidzCalculatorMeta, raidzCalculatorRun, {
    sampleQuery: "disks=6&diskSize=4&diskSizeUnit=TB&level=raidz2",
  }),
  expose(certificateDecoderMeta, certificateDecoderRun, {
    sample: "the PEM text of a certificate (curl -X POST --data-binary @cert.pem ...)",
  }),
  expose(dockerComposeConverterMeta, dockerComposeConverterRun, {
    sample: "docker run -d --name web -p 8080:80 -v data:/var/lib/app nginx:alpine",
  }),
  expose(ohmsLawCalculatorMeta, ohmsLawCalculatorRun, {
    sample: "12V 100mA",
    sampleQuery: "mode=ohms-law",
  }),
  expose(promqlFormatterMeta, promqlFormatterRun, {
    sample: 'sum by (job) (rate(http_requests_total{job="api"}[5m]))',
  }),
  expose(subnetCalculatorMeta, subnetCalculatorRun, {
    sample: "192.168.1.0/24",
    sampleQuery: "split=4",
  }),
  expose(chartMakerMeta, chartMakerRun, {
    sample: "month,sales\nJan,120\nFeb,180\nMar,150",
    sampleQuery: "type=bar",
  }),
  expose(colorPickerMeta, colorPickerRun, { sample: "#ff6600", sampleQuery: "mode=convert" }),
  // /api/echo and /api/http-header-inspector are answered by worker/reflect.ts
  // before the generic router; these entries keep them in the index.
  expose(echoMeta, echoRun, {}),
  expose(httpHeaderInspectorMeta, httpHeaderInspectorRun, {}),
  expose(photographyCalculatorMeta, photographyCalculatorRun, {
    sample: "50mm f/2.8 3m",
    sampleQuery: "mode=dof&sensor=full-frame",
  }),
  expose(resistorColorCodeCalculatorMeta, resistorColorCodeCalculatorRun, {
    sample: "brown black red gold",
    sampleQuery: "mode=decode",
  }),
  expose(reverseProxyConfigGeneratorMeta, reverseProxyConfigGeneratorRun, {
    sample: "app.example.com -> http://127.0.0.1:3000",
    sampleQuery: "server=both",
  }),
  expose(barcodeGeneratorMeta, barcodeGeneratorRun, {
    sample: "4006381333931",
    sampleQuery: "type=ean13",
  }),
  expose(coordinateConverterMeta, coordinateConverterRun, { sample: "40.7128, -74.0060" }),
  expose(keyboardHeatmapMeta, keyboardHeatmapRun, {
    sample: "the quick brown fox jumps over the lazy dog",
    sampleQuery: "layout=qwerty&mode=analyze",
  }),
  expose(wireGaugeCalculatorMeta, wireGaugeCalculatorRun, {
    sample: "12 awg",
    sampleQuery: "mode=lookup",
  }),
  expose(audioDataCodecMeta, audioDataCodecRun, {
    sample: "SOS",
    sampleQuery: "mode=text-to-morse",
  }),
  expose(distanceBearingCalculatorMeta, distanceBearingCalculatorRun, {
    sample: "40.7128, -74.0060; 51.5074, -0.1278",
  }),
  expose(markdownTableEditorMeta, markdownTableEditorRun, {
    sample: "name,qty\nwidget,3\ngadget,12",
    sampleQuery: "output=markdown",
  }),
  expose(printCostCalculatorMeta, printCostCalculatorRun, {
    sampleQuery: "grams=25&material=pla&hours=3",
  }),
  expose(chemicalLookupMeta, chemicalLookupRun, { sample: "acetone" }),
  expose(ghsPictogramLookupMeta, ghsPictogramLookupRun, {
    sampleQuery: "pictograms=GHS02,GHS07&mode=all",
  }),
  expose(molarMassCalculatorMeta, molarMassCalculatorRun, { sample: "CuSO4.5H2O" }),
  expose(nfpa704FireDiamondMeta, nfpa704FireDiamondRun, {
    sampleQuery: "health=3&fire=0&instability=2",
  }),
  expose(periodicTableMeta, periodicTableRun, { sampleQuery: "symbol=Fe" }),
  expose(airportCodeLookupMeta, airportCodeLookupRun, { sample: "ORD to LHR" }),
  expose(countryCodeLookupMeta, countryCodeLookupRun, { sample: "DE" }),
  expose(languageCodeLookupMeta, languageCodeLookupRun, { sample: "ja" }),
  expose(wikidataCitiesDatabaseMeta, wikidataCitiesDatabaseRun, {}),
  expose(cipherToolMeta, cipherToolRun, {
    sample: "HELLO WORLD",
    sampleQuery: "cipher=caesar&shift=3",
  }),
  expose(fancyTextGeneratorMeta, fancyTextGeneratorRun, { sample: "Hello world" }),
  expose(loremIpsumGeneratorMeta, loremIpsumGeneratorRun, {
    sampleQuery: "units=paragraphs&count=2",
  }),
  expose(morseCodeTranslatorMeta, morseCodeTranslatorRun, { sample: "SOS" }),
  expose(natoPhoneticAlphabetMeta, natoPhoneticAlphabetRun, { sample: "Hello" }),
  expose(numberToWordsMeta, numberToWordsRun, { sample: "1234.56" }),
  expose(romanNumeralConverterMeta, romanNumeralConverterRun, { sample: "2026" }),
  expose(antennaLengthCalculatorMeta, antennaLengthCalculatorRun, { sample: "146.52 MHz" }),
  expose(coaxCableLossMeta, coaxCableLossRun, { sample: "100ft 446MHz" }),
  expose(dbmWattsVoltsMeta, dbmWattsVoltsRun, { sample: "30dBm" }),
  expose(fresnelZoneMeta, fresnelZoneRun, { sample: "5.8GHz 10km" }),
  expose(lcResonanceMeta, lcResonanceRun, { sample: "L=10uH C=100pF" }),
  expose(pathLossLinkBudgetMeta, pathLossLinkBudgetRun, { sample: "915 MHz 5 km" }),
  expose(vswrReturnLossMeta, vswrReturnLossRun, { sample: "1.5" }),
  expose(wavelengthFrequencyMeta, wavelengthFrequencyRun, { sample: "146.52 MHz" }),
  expose(tool555TimerCalculatorMeta, tool555TimerCalculatorRun, { sample: "r1=10k r2=4.7k c=10n" }),
  expose(capacitorCodeDecoderMeta, capacitorCodeDecoderRun, { sample: "104J" }),
  expose(ledResistorCalculatorMeta, ledResistorCalculatorRun, { sample: "vin=9 if=20mA" }),
  expose(pcbTraceWidthMeta, pcbTraceWidthRun, { sample: "current=3" }),
  expose(voltageDividerMeta, voltageDividerRun, { sample: "vin=12 r1=1k r2=2k" }),
  expose(boxShadowGeneratorMeta, boxShadowGeneratorRun),
  expose(clipPathGeneratorMeta, clipPathGeneratorRun),
  expose(cssGradientGeneratorMeta, cssGradientGeneratorRun),
  expose(cssKeyframesBuilderMeta, cssKeyframesBuilderRun),
  expose(cubicBezierEasingEditorMeta, cubicBezierEasingEditorRun),
  expose(fluidClampCalculatorMeta, fluidClampCalculatorRun, { sample: "16px 24px 320px 1280px" }),
  expose(colorContrastCheckerMeta, colorContrastCheckerRun, { sample: "#5b4bd6 on #f6f4f1" }),
  expose(bufferCalculatorMeta, bufferCalculatorRun, { sample: "pKa=4.76, HA=0.1, A=0.15" }),
  expose(chemicalEquationBalancerMeta, chemicalEquationBalancerRun, { sample: "Fe + O2 -> Fe2O3" }),
  expose(dilutionCalculatorMeta, dilutionCalculatorRun, { sample: "C1=2 M, C2=0.1 M, V2=100 mL" }),
  expose(electronConfigurationMeta, electronConfigurationRun, { sample: "Fe" }),
  expose(empiricalFormulaCalculatorMeta, empiricalFormulaCalculatorRun, {
    sample: "C: 40.0%, H: 6.7%, O: 53.3%, molarMass: 180.16",
  }),
  expose(halfLifeDecayMeta, halfLifeDecayRun, { sample: "remaining=25%" }),
  expose(molaritySolutionPrepMeta, molaritySolutionPrepRun, { sample: "NaCl, C=0.5 M, V=250 mL" }),
  expose(phPohCalculatorMeta, phPohCalculatorRun, { sample: "pH=3.4" }),
  expose(stoichiometryCalculatorMeta, stoichiometryCalculatorRun, {
    sample: "Fe + O2 -> Fe2O3 Fe: 10 g O2: 5 g actual Fe2O3: 12 g",
  }),
  expose(julianDateConverterMeta, julianDateConverterRun, { sample: "2000-01-01 12:00:00" }),
  expose(magnitudeCalculatorMeta, magnitudeCalculatorRun, {
    sample: "apparent: -1.46 parallax: 379.21 mas",
  }),
  expose(isotopeAbundanceLookupMeta, isotopeAbundanceLookupRun, { sample: "C" }),
  expose(orbitalMechanicsCalculatorMeta, orbitalMechanicsCalculatorRun, {
    sample: "body: Earth altitude: 400 km",
  }),
  expose(windChillHeatIndexDewPointMeta, windChillHeatIndexDewPointRun),
  expose(pressureAltitudeMeta, pressureAltitudeRun),
  expose(earthquakeMagnitudeEnergyMeta, earthquakeMagnitudeEnergyRun),
  expose(netherPortalCalculatorMeta, netherPortalCalculatorRun),
  expose(beaconCalculatorMeta, beaconCalculatorRun),
  expose(tickTimeConverterMeta, tickTimeConverterRun),
  expose(pixelCircleGeneratorMeta, pixelCircleGeneratorRun),
  expose(moonPhaseCalculatorMeta, moonPhaseCalculatorRun, { sample: "2024-01-25" }),
  expose(planetPositionsMeta, planetPositionsRun, { sample: "St Louis" }),
];

const ENDPOINTS: Endpoint[] = ALL.filter((e) => e.meta.http);

const BY_SLUG: Map<string, Endpoint> = new Map(ENDPOINTS.map((e) => [e.meta.slug, e]));

/**
 * Tools whose output changes between identical requests. Everything else is a
 * pure function of its input and is safe for shared caches.
 */
const NON_DETERMINISTIC = new Set(["uuid-generator"]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function withCharset(contentType: string): string {
  if (/charset=/i.test(contentType)) return contentType;
  if (/^text\/|json$|\+json$|\+xml$/i.test(contentType)) return `${contentType}; charset=utf-8`;
  return contentType;
}

function respond(body: string, status: number, contentType: string, cache: string): Response {
  return new Response(body, {
    status,
    headers: {
      ...CORS,
      "Content-Type": withCharset(contentType),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function text(body: string, status = 200, cache = "no-store"): Response {
  return respond(body, status, "text/plain", cache);
}

function json(value: unknown, status = 200, cache = "no-store"): Response {
  return respond(`${JSON.stringify(value, null, 2)}\n`, status, "application/json", cache);
}

/** Human-readable summary of one option, for the plain-text index. */
function describeOption(o: OptionSpec): string {
  if (o.kind === "select") {
    const values = flattenSelectOptions(o).map((c) => c.value);
    const detail = values.length <= 6 ? `one of: ${values.join(", ")}` : `${values.length} choices`;
    return `${o.id}=${o.default} (${detail})`;
  }
  if (o.kind === "boolean") return `${o.id}=${o.default} (true or false)`;
  if (o.kind === "number" || o.kind === "slider") {
    const range =
      o.min !== undefined || o.max !== undefined
        ? ` (${o.min ?? "any"} to ${o.max ?? "any"})`
        : " (number)";
    return `${o.id}=${o.default}${range}`;
  }
  return `${o.id}=${o.default === "" ? '""' : o.default} (text)`;
}

function sampleCommand(e: Endpoint, base: string): string {
  if (e.sampleCommand) return e.sampleCommand(base);
  const method = e.meta.http?.method ?? "GET";
  const query = e.sampleQuery ? e.sampleQuery : "";
  if (method === "POST") {
    const url = query ? `${base}/api/${e.meta.slug}?${query}` : `${base}/api/${e.meta.slug}`;
    const body = (e.sample ?? "").replace(/'/g, `'\\''`);
    return `curl -X POST --data-binary '${body}' "${url}"`;
  }
  const parts: string[] = [];
  if (e.sample !== undefined) parts.push(`input=${encodeURIComponent(e.sample)}`);
  if (query) parts.push(query);
  const url = parts.length
    ? `${base}/api/${e.meta.slug}?${parts.join("&")}`
    : `${base}/api/${e.meta.slug}`;
  return `curl "${url}"`;
}

/**
 * Base URL for the examples we print. Production is always https, so an http
 * request still gets copy-pasteable https commands. Local dev keeps its own
 * scheme and port.
 */
function baseUrl(url: URL): string {
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url.host);
  return isLocal ? url.origin : `https://${url.host}`;
}

/** The discoverability surface: `curl https://tools.maxhogan.dev/api`. */
function indexBody(base: string): string {
  const lines: string[] = [
    "tools.maxhogan.dev curl API",
    "",
    "Stateless and pure. Your input is never stored and never logged, and every",
    "response is computed from the request alone. Same code as the web pages.",
    "",
    "  GET  /api                 this index",
    '  GET  /api/<tool>          input comes from the "input" query param',
    "  POST /api/<tool>          input is the raw request body",
    "",
    "Options are extra query params. Any option you leave out uses its default.",
    "Errors return HTTP 400 and a JSON body with a code, a message, and a fix.",
    "",
    `${ENDPOINTS.length} endpoints:`,
    "",
  ];

  for (const e of ENDPOINTS) {
    const method = e.meta.http?.method ?? "GET";
    lines.push(`${method} /api/${e.meta.slug}`);
    lines.push(`  ${e.meta.description}`);
    const options = e.meta.options ?? [];
    if (options.length) {
      lines.push(`  options: ${options.map(describeOption).join(", ")}`);
    }
    lines.push(`  ${sampleCommand(e, base)}`);
    lines.push("");
  }

  lines.push("Source: https://github.com/pmaxhogan/tools (MIT).");
  lines.push("");
  return lines.join("\n");
}

function notFoundBody(slug: string, base: string): string {
  const known = ENDPOINTS.map((e) => `  ${e.meta.http?.method ?? "GET"} /api/${e.meta.slug}`);
  return [
    slug ? `No API endpoint named "${slug}".` : "No API endpoint at that path.",
    "",
    "Some tools run only in the browser, so they have no endpoint here.",
    "These are the ones you can curl:",
    "",
    ...known,
    "",
    `Full index with examples: curl ${base}/api`,
    "",
  ].join("\n");
}

/**
 * Query params to tool options: defaults from meta first, then whatever the
 * caller sent, coerced to the declared kind. Params with no matching option
 * pass through as strings so a tool can read an option its meta does not
 * declare yet.
 */
function readOptions(meta: ToolMeta, params: URLSearchParams): Options {
  const specs = meta.options ?? [];
  const opts: Options = {};
  for (const spec of specs) opts[spec.id] = spec.default;

  for (const [key, raw] of params) {
    if (key === "input") continue;
    const spec = specs.find((s) => s.id === key);
    if (!spec) {
      opts[key] = raw;
      continue;
    }
    if (spec.kind === "number" || spec.kind === "slider") {
      const n = Number(raw);
      opts[key] = Number.isFinite(n) ? n : spec.default;
    } else if (spec.kind === "boolean") {
      const v = raw.trim().toLowerCase();
      opts[key] = v === "true" || v === "1" || v === "yes" || v === "";
    } else {
      opts[key] = raw;
    }
  }
  return opts;
}

function cacheFor(meta: ToolMeta): string {
  if (NON_DETERMINISTIC.has(meta.slug)) return "no-store";
  // A cached POST response can legally be reused for a later GET on the same
  // URI, and the bodies differ, so POST endpoints stay uncached.
  if (meta.http?.method === "POST") return "no-store";
  return "public, max-age=3600";
}

async function handleTool(request: Request, url: URL, slug: string): Promise<Response> {
  const endpoint = BY_SLUG.get(slug);
  if (!endpoint || !endpoint.meta.http) {
    return text(notFoundBody(slug, baseUrl(url)), 404);
  }

  const expected = endpoint.meta.http.method;
  const method = request.method === "HEAD" ? "GET" : request.method;
  if (method !== expected) {
    const body = [
      `/api/${slug} accepts ${expected}, not ${request.method}.`,
      "",
      expected === "GET"
        ? `Try: curl "${baseUrl(url)}/api/${slug}?input=..."`
        : `Try: curl -X POST --data-binary @file "${baseUrl(url)}/api/${slug}"`,
      "",
    ].join("\n");
    return new Response(body, {
      status: 405,
      headers: {
        ...CORS,
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        Allow: `${expected}, OPTIONS`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const input = expected === "POST" ? await request.text() : (url.searchParams.get("input") ?? "");
  const opts = readOptions(endpoint.meta, url.searchParams);
  const cache = cacheFor(endpoint.meta);

  try {
    const result = await endpoint.run(input, opts);
    if (typeof result === "string") {
      return respond(result, 200, endpoint.meta.http.contentType, cache);
    }
    return json(result, 200, cache);
  } catch (err) {
    if (err instanceof ToolError) {
      return json({ error: { code: err.code, message: err.message, fix: err.fix } }, 400);
    }
    return json(
      {
        error: {
          code: "internal-error",
          message: "This tool failed to run on that input.",
          fix: `Check the input and options against ${baseUrl(url)}/api, then try again.`,
        },
      },
      500,
    );
  }
}

/**
 * Model weights, reassembled.
 *
 * scripts/prepare-models.mjs splits any model file over Cloudflare's 25 MiB
 * per asset limit into `<name>.part0..N` plus a `<name>.chunks.json` manifest,
 * and deletes the oversized original. The two large Whisper decoders are the
 * only files this affects today.
 *
 * transformers.js issues plain GETs against `/models/<id>/<file>` and cannot
 * be handed preassembled bytes, so the stitching has to happen on this side of
 * the wire. Parts are fetched one at a time and piped straight through, so a
 * 51 MiB decoder never sits in worker memory.
 */

/**
 * Two Workers runtime globals. Declared locally rather than pulling in
 * @cloudflare/workers-types, which this project does not otherwise need.
 */
declare class FixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(expectedLength: number | bigint);
}
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface ChunkManifest {
  totalBytes: number;
  parts: { name: string; bytes: number }[];
}

/** Part names come from a build artifact, but treat them as untrusted anyway. */
const SAFE_PART_NAME = /^[A-Za-z0-9._-]+$/;

function modelHeaders(totalBytes: number): Record<string, string> {
  return {
    ...CORS,
    "Content-Type": "application/octet-stream",
    "Content-Length": String(totalBytes),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
}

/**
 * Serves one /models/* path. Small files exist as real assets and are passed
 * through untouched; a 404 means the file may have been chunked, so look for
 * its manifest and stream the parts back as one body.
 *
 * Range is deliberately not supported: transformers.js never sends one, and
 * answering a Range request with the full 200 body is allowed.
 */
async function handleModelAsset(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return direct;

  const manifestUrl = new URL(`${url.pathname}.chunks.json`, url.origin);
  const manifestRes = await env.ASSETS.fetch(new Request(manifestUrl.toString()));
  if (!manifestRes.ok) return direct;

  let manifest: ChunkManifest;
  try {
    manifest = (await manifestRes.json()) as ChunkManifest;
  } catch {
    return direct;
  }

  const parts = manifest.parts ?? [];
  if (!parts.length || !parts.every((p) => SAFE_PART_NAME.test(p.name))) return direct;

  const dir = url.pathname.slice(0, url.pathname.lastIndexOf("/") + 1);
  const partUrls = parts.map((p) => new URL(dir + p.name, url.origin).toString());
  const headers = modelHeaders(manifest.totalBytes);

  if (request.method === "HEAD") return new Response(null, { status: 200, headers });

  // FixedLengthStream is what keeps Content-Length on a streamed body, and it
  // errors if the parts do not add up to totalBytes, which is a free check
  // that the build staged a complete set.
  const { readable, writable } = new FixedLengthStream(manifest.totalBytes);

  const pump = (async () => {
    try {
      for (const partUrl of partUrls) {
        const res = await env.ASSETS.fetch(new Request(partUrl));
        if (!res.ok || !res.body) throw new Error(`missing part ${partUrl}`);
        await res.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch {
      // Aborting leaves the client with a truncated body it can detect from
      // the declared Content-Length, which is the honest failure mode here.
      await writable.abort().catch(() => {});
    }
  })();
  ctx.waitUntil(pump);

  return new Response(readable, { status: 200, headers });
}

/**
 * Serves everything that is neither the API nor a model file. The asset store
 * answers first; this only adds what it cannot do on a miss:
 *
 *  - a page shaped path with capitals in it (/Voltage-Divider, or
 *    /category/Electronics as the breadcrumb prints it) is redirected in one
 *    301 to its lower case spelling, with the trailing slash when that is the
 *    form the store serves, since every real page is lower case;
 *  - any other miss on a page shaped path gets the site's own 404 page
 *    (src/pages/404.astro, built to /404.html) instead of an empty body, still
 *    with a 404 status.
 *
 * A miss on a file shaped path (it has an extension) is passed through as is:
 * an HTML body in answer to a missing script or image helps nobody.
 */
async function servePage(request: Request, url: URL, env: Env): Promise<Response> {
  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return direct;
  if (request.method !== "GET" && request.method !== "HEAD") return direct;

  const path = url.pathname;
  const last = path.slice(path.lastIndexOf("/") + 1);
  if (last.includes(".")) return direct;

  const lower = path.toLowerCase();
  if (lower !== path) {
    // Probe both spellings the asset store might use (it redirects /slug to
    // /slug/ itself) and send the visitor straight to the one that serves a
    // page, so a wrong-case address costs one redirect instead of two.
    // Anything else the store answers (its own redirect) still beats a 404.
    const candidates = lower.endsWith("/") ? [lower] : [lower + "/", lower];
    let fallback: string | undefined;
    for (const candidate of candidates) {
      const target = new URL(candidate + url.search, url.origin).toString();
      const probe = await env.ASSETS.fetch(
        new Request(target, { method: "HEAD", redirect: "manual" }),
      );
      if (probe.status === 200) return Response.redirect(target, 301);
      if (probe.status !== 404 && fallback === undefined) fallback = target;
    }
    if (fallback !== undefined) return Response.redirect(fallback, 301);
  }

  // The asset store may serve the built file at either spelling, depending on
  // its HTML handling mode, and may answer the other with a redirect.
  for (const candidate of ["/404.html", "/404"]) {
    const page = await env.ASSETS.fetch(new Request(new URL(candidate, url.origin).toString()));
    if (page.status !== 200) continue;
    return new Response(request.method === "HEAD" ? null : page.body, {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
  return direct;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const isApi = path === "/api" || path === "/api/" || path.startsWith("/api/");
    if (!isApi) {
      if (
        path.startsWith("/models/") &&
        (request.method === "GET" || request.method === "HEAD") &&
        !path.includes("..")
      ) {
        return handleModelAsset(request, url, env, ctx);
      }
      return servePage(request, url, env);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...CORS, "Cache-Control": "no-store" } });
    }

    if (path === "/api" || path === "/api/") {
      return text(indexBody(baseUrl(url)), 200, "public, max-age=3600");
    }

    if (path.startsWith(SIGNAL_PATH_PREFIX)) {
      return handleSignalRequest(request, path, env.DROP_ROOMS);
    }

    if (path === "/api/mcp-relay") {
      return handleMcpRelay(request);
    }

    // Reflection endpoints answer before the generic tool router so the
    // request itself (not an "input" param) is what gets described.
    if (path === "/api/echo") {
      return handleEcho(request, url);
    }
    if (path === "/api/http-header-inspector") {
      return handleHeaderInspector(request);
    }

    let slug = path.slice("/api/".length).replace(/\/+$/, "");
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // A malformed escape sequence just means no such tool.
    }

    if (slug.includes("/")) return text(notFoundBody(slug, baseUrl(url)), 404);

    if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "POST") {
      return text(`/api/${slug} accepts GET, POST and OPTIONS only.`, 405);
    }

    return handleTool(request, url, slug);
  },
};
