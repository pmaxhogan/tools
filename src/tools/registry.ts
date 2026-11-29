/**
 * Hand-maintained tool registry.
 *
 * Imports each tool's cheap `meta.ts` eagerly (grid, palette, sitemap, SEO)
 * and maps slugs to a lazy import of the logic module (rule 14: heavy code
 * loads only on the page that needs it).
 *
 * Adding a tool: create src/tools/<slug>/{meta.ts,index.ts,index.test.ts},
 * then register meta + loader here, alphabetized by URL slug.
 * tool-matrix.csv stays the planning doc.
 */
import type { ToolMeta } from "./types";
import { meta as airportCodeLookup } from "./airport-code-lookup/meta";
import { meta as audioDataCodec } from "./audio-data-codec/meta";
import { meta as audioSpectrogram } from "./audio-spectrogram/meta";
import { meta as audioTranscriber } from "./audio-transcriber/meta";
import { meta as audioTrimmer } from "./audio-trimmer/meta";
import { meta as backgroundRemover } from "./background-remover/meta";
import { meta as barcodeGenerator } from "./barcode-generator/meta";
import { meta as baseConverter } from "./base-converter/meta";
import { meta as batchProcessor } from "./batch-processor/meta";
import { meta as batteryLifeEstimator } from "./battery-life-estimator/meta";
import { meta as bcryptGenerator } from "./bcrypt-generator/meta";
import { meta as bedMeshVisualizer } from "./bed-mesh-visualizer/meta";
import { meta as bingoCardGenerator } from "./bingo-card-generator/meta";
import { meta as bleSensorDashboard } from "./ble-sensor-dashboard/meta";
import { meta as bookmarklets } from "./bookmarklets/meta";
import { meta as bpmKeyDetector } from "./bpm-key-detector/meta";
import { meta as browserPrivacyCheck } from "./browser-privacy-check/meta";
import { meta as bulkRename } from "./bulk-rename/meta";
import { meta as calc } from "./calc/meta";
import { meta as caseConverter } from "./case-converter/meta";
import { meta as certificateDecoder } from "./certificate-decoder/meta";
import { meta as characterCounter } from "./character-counter/meta";
import { meta as chartMaker } from "./chart-maker/meta";
import { meta as chemicalLookup } from "./chemical-lookup/meta";
import { meta as clipboardInspector } from "./clipboard-inspector/meta";
import { meta as clipboardPipelines } from "./clipboard-pipelines/meta";
import { meta as colorBlindnessSimulator } from "./color-blindness-simulator/meta";
import { meta as colorPicker } from "./color-picker/meta";
import { meta as coordinateConverter } from "./coordinate-converter/meta";
import { meta as countdownTimer } from "./countdown-timer/meta";
import { meta as countryCodeLookup } from "./country-code-lookup/meta";
import { meta as cronParser } from "./cron-parser/meta";
import { meta as cssAnchorPositioningBuilder } from "./css-anchor-positioning-builder/meta";
import { meta as csvViewer } from "./csv-viewer/meta";
import { meta as dataFormatConverter } from "./data-format-converter/meta";
import { meta as decodeAnything } from "./decode-anything/meta";
import { meta as dialUpLoadingGif } from "./dial-up-loading-gif/meta";
import { meta as diffChecker } from "./diff-checker/meta";
import { meta as discordTimestamp } from "./discord-timestamp/meta";
import { meta as discordVideoCompressor } from "./discord-video-compressor/meta";
import { meta as displayInfo } from "./display-info/meta";
import { meta as distanceBearingCalculator } from "./distance-bearing-calculator/meta";
import { meta as dmarcReportViewer } from "./dmarc-report-viewer/meta";
import { meta as dnsLookup } from "./dns-lookup/meta";
import { meta as dnsPropagation } from "./dns-propagation/meta";
import { meta as dockerComposeConverter } from "./docker-compose-converter/meta";
import { meta as documentConverter } from "./document-converter/meta";
import { meta as documentScanner } from "./document-scanner/meta";
import { meta as duplicateFinder } from "./duplicate-finder/meta";
import { meta as durationCalculator } from "./duration-calculator/meta";
import { meta as echo } from "./echo/meta";
import { meta as electromagneticSpectrum } from "./electromagnetic-spectrum/meta";
import { meta as elementRecorder } from "./element-recorder/meta";
import { meta as emailHeaderAnalyzer } from "./email-header-analyzer/meta";
import { meta as epochConverter } from "./epoch-converter/meta";
import { meta as escapeUnescape } from "./escape-unescape/meta";
import { meta as exifTimeShifter } from "./exif-time-shifter/meta";
import { meta as factorioBlueprintDecoder } from "./factorio-blueprint-decoder/meta";
import { meta as fakeDataGenerator } from "./fake-data-generator/meta";
import { meta as faviconGenerator } from "./favicon-generator/meta";
import { meta as figlet } from "./figlet/meta";
import { meta as fileTypeIdentifier } from "./file-type-identifier/meta";
import { meta as firmwareFlasher } from "./firmware-flasher/meta";
import { meta as folderDiff } from "./folder-diff/meta";
import { meta as fontSubsetter } from "./font-subsetter/meta";
import { meta as gamCommandBuilder } from "./gam-command-builder/meta";
import { meta as gamepadTester } from "./gamepad-tester/meta";
import { meta as gcodeViewer } from "./gcode-viewer/meta";
import { meta as ghsPictogramLookup } from "./ghs-pictogram-lookup/meta";
import { meta as gifEditor } from "./gif-editor/meta";
import { meta as gpuInspector } from "./gpu-inspector/meta";
import { meta as gpxViewer } from "./gpx-viewer/meta";
import { meta as gzipCompressionTest } from "./gzip-compression-test/meta";
import { meta as handwritingPad } from "./handwriting-pad/meta";
import { meta as harViewer } from "./har-viewer/meta";
import { meta as hashGenerator } from "./hash-generator/meta";
import { meta as hashIdentifier } from "./hash-identifier/meta";
import { meta as hexViewer } from "./hex-viewer/meta";
import { meta as hidReportExplorer } from "./hid-report-explorer/meta";
import { meta as htmlToMarkdown } from "./html-to-markdown/meta";
import { meta as httpHeaderInspector } from "./http-header-inspector/meta";
import { meta as icsInspector } from "./ics-inspector/meta";
import { meta as imageDiff } from "./image-diff/meta";
import { meta as imageDithering } from "./image-dithering/meta";
import { meta as imageRedactor } from "./image-redactor/meta";
import { meta as imageSteganography } from "./image-steganography/meta";
import { meta as imageToAscii } from "./image-to-ascii/meta";
import { meta as imageToText } from "./image-to-text/meta";
import { meta as imageToolbox } from "./image-toolbox/meta";
import { meta as imageUpscaler } from "./image-upscaler/meta";
import { meta as invisibleCharacterDetector } from "./invisible-character-detector/meta";
import { meta as jinjaTemplateTester } from "./jinja-template-tester/meta";
import { meta as jsonFormatter } from "./json-formatter/meta";
import { meta as jsonSchemaValidator } from "./json-schema-validator/meta";
import { meta as jsonToTypescript } from "./json-to-typescript/meta";
import { meta as jwtVulnerabilityCheck } from "./jwt-vulnerability-check/meta";
import { meta as keyRolloverTester } from "./key-rollover-tester/meta";
import { meta as keyboardHeatmap } from "./keyboard-heatmap/meta";
import { meta as keycode } from "./keycode/meta";
import { meta as languageCodeLookup } from "./language-code-lookup/meta";
import { meta as lightMeter } from "./light-meter/meta";
import { meta as lineSorter } from "./line-sorter/meta";
import { meta as markdownTableEditor } from "./markdown-table-editor/meta";
import { meta as mcpInspector } from "./mcp-inspector/meta";
import { meta as mediaKeyTester } from "./media-key-tester/meta";
import { meta as midiInspector } from "./midi-inspector/meta";
import { meta as minecraftAnvilCalculator } from "./minecraft-anvil-calculator/meta";
import { meta as minecraftCropGrowthCalculator } from "./minecraft-crop-growth-calculator/meta";
import { meta as minecraftDamageCalculator } from "./minecraft-damage-calculator/meta";
import { meta as minecraftElytraCalculator } from "./minecraft-elytra-calculator/meta";
import { meta as minecraftHungerCalculator } from "./minecraft-hunger-calculator/meta";
import { meta as minecraftLootTableCalculator } from "./minecraft-loot-table-calculator/meta";
import { meta as minecraftMobSpawningCalculator } from "./minecraft-mob-spawning-calculator/meta";
import { meta as minecraftProjectileCalculator } from "./minecraft-projectile-calculator/meta";
import { meta as minecraftRedstoneTimingCalculator } from "./minecraft-redstone-timing-calculator/meta";
import { meta as minecraftVillagerTradeCalculator } from "./minecraft-villager-trade-calculator/meta";
import { meta as minecraftXpCalculator } from "./minecraft-xp-calculator/meta";
import { meta as mobileSensors } from "./mobile-sensors/meta";
import { meta as mojibakeFixer } from "./mojibake-fixer/meta";
import { meta as molarMassCalculator } from "./molar-mass-calculator/meta";
import { meta as monitorTest } from "./monitor-test/meta";
import { meta as mouseTester } from "./mouse-tester/meta";
import { meta as multitouchTester } from "./multitouch-tester/meta";
import { meta as nfcTagTool } from "./nfc-tag-tool/meta";
import { meta as nfpa704FireDiamond } from "./nfpa-704-fire-diamond/meta";
import { meta as oauthScopeDecoder } from "./oauth-scope-decoder/meta";
import { meta as ohmsLawCalculator } from "./ohms-law-calculator/meta";
import { meta as oryxLayoutDiff } from "./oryx-layout-diff/meta";
import { meta as p2pFileTransfer } from "./p2p-file-transfer/meta";
import { meta as parquetViewer } from "./parquet-viewer/meta";
import { meta as passkeyTester } from "./passkey-tester/meta";
import { meta as passwordGenerator } from "./password-generator/meta";
import { meta as pdfToolbox } from "./pdf-toolbox/meta";
import { meta as periodicTable } from "./periodic-table/meta";
import { meta as photographyCalculator } from "./photography-calculator/meta";
import { meta as pipelines } from "./pipelines/meta";
import { meta as placeholderImage } from "./placeholder-image/meta";
import { meta as pomodoroTimer } from "./pomodoro-timer/meta";
import { meta as printCostCalculator } from "./print-cost-calculator/meta";
import { meta as promqlFormatter } from "./promql-formatter/meta";
import { meta as protobufDecoder } from "./protobuf-decoder/meta";
import { meta as qrCodeGenerator } from "./qr-code-generator/meta";
import { meta as qrCodeScanner } from "./qr-code-scanner/meta";
import { meta as qrFileTransfer } from "./qr-file-transfer/meta";
import { meta as raidzCalculator } from "./raidz-calculator/meta";
import { meta as randomPicker } from "./random-picker/meta";
import { meta as resistorColorCodeCalculator } from "./resistor-color-code-calculator/meta";
import { meta as reverseProxyConfigGenerator } from "./reverse-proxy-config-generator/meta";
import { meta as screenRecorder } from "./screen-recorder/meta";
import { meta as screenRuler } from "./screen-ruler/meta";
import { meta as screenshotAnnotator } from "./screenshot-annotator/meta";
import { meta as screenshotBeautifier } from "./screenshot-beautifier/meta";
import { meta as serialTerminal } from "./serial-terminal/meta";
import { meta as smartctlAnalyzer } from "./smartctl-analyzer/meta";
import { meta as snowflakeDecoder } from "./snowflake-decoder/meta";
import { meta as speculationRulesGenerator } from "./speculation-rules-generator/meta";
import { meta as spriteSheetPacker } from "./sprite-sheet-packer/meta";
import { meta as sqlFormatter } from "./sql-formatter/meta";
import { meta as sqliteViewer } from "./sqlite-viewer/meta";
import { meta as subnetCalculator } from "./subnet-calculator/meta";
import { meta as subtitleEditor } from "./subtitle-editor/meta";
import { meta as sunriseSunsetCalculator } from "./sunrise-sunset-calculator/meta";
import { meta as svgOptimizer } from "./svg-optimizer/meta";
import { meta as systemdUnitBuilder } from "./systemd-unit-builder/meta";
import { meta as temporalPlayground } from "./temporal-playground/meta";
import { meta as terminalQrCode } from "./terminal-qr-code/meta";
import { meta as timezonePlanner } from "./timezone-planner/meta";
import { meta as toneGenerator } from "./tone-generator/meta";
import { meta as totpGenerator } from "./totp-generator/meta";
import { meta as tunerMetronome } from "./tuner-metronome/meta";
import { meta as uf2Inspector } from "./uf2-inspector/meta";
import { meta as unicodePicker } from "./unicode-picker/meta";
import { meta as urlParser } from "./url-parser/meta";
import { meta as urlpatternTester } from "./urlpattern-tester/meta";
import { meta as userAgentParser } from "./user-agent-parser/meta";
import { meta as uuid } from "./uuid/meta";
import { meta as videoConverter } from "./video-converter/meta";
import { meta as videoFrameExtractor } from "./video-frame-extractor/meta";
import { meta as videoToGif } from "./video-to-gif/meta";
import { meta as videoTrimmer } from "./video-trimmer/meta";
import { meta as wasmFeatureDetector } from "./wasm-feature-detector/meta";
import { meta as wasmInspector } from "./wasm-inspector/meta";
import { meta as webcamMicTest } from "./webcam-mic-test/meta";
import { meta as webrtcTester } from "./webrtc-tester/meta";
import { meta as weekNumber } from "./week-number/meta";
import { meta as wikidataCitiesDatabase } from "./wikidata-cities-database/meta";
import { meta as wireGaugeCalculator } from "./wire-gauge-calculator/meta";
import { meta as wireguardConfigGenerator } from "./wireguard-config-generator/meta";
import { meta as cipherTool } from "./cipher-tool/meta";
import { meta as fancyTextGenerator } from "./fancy-text-generator/meta";
import { meta as loremIpsumGenerator } from "./lorem-ipsum-generator/meta";
import { meta as morseCodeTranslator } from "./morse-code-translator/meta";
import { meta as natoPhoneticAlphabet } from "./nato-phonetic-alphabet/meta";
import { meta as numberToWords } from "./number-to-words/meta";
import { meta as romanNumeralConverter } from "./roman-numeral-converter/meta";
import { meta as globPatternTester } from "./glob-pattern-tester/meta";
import { meta as jsonpathQuery } from "./jsonpath-query/meta";
import { meta as regexTester } from "./regex-tester/meta";
import { meta as semverRangeTester } from "./semver-range-tester/meta";
import { meta as unifiedDiffPatchApplier } from "./unified-diff-patch-applier/meta";
import { meta as xpathCssSelectorTester } from "./xpath-css-selector-tester/meta";
import { meta as hmacGenerator } from "./hmac-generator/meta";
import { meta as jwtGenerator } from "./jwt-generator/meta";
import { meta as passwordStrengthChecker } from "./password-strength-checker/meta";
import { meta as selfSignedCertificateGenerator } from "./self-signed-certificate-generator/meta";
import { meta as sshKeyGenerator } from "./ssh-key-generator/meta";
import { meta as textEncrypter } from "./text-encrypter/meta";
import { meta as archiveViewer } from "./archive-viewer/meta";
import { meta as logFileAnalyzer } from "./log-file-analyzer/meta";
import { meta as mp3TagEditor } from "./mp3-tag-editor/meta";
import { meta as torrentFileInspector } from "./torrent-file-inspector/meta";
import { meta as xlsxViewer } from "./xlsx-viewer/meta";
import { meta as antennaLengthCalculator } from "./antenna-length-calculator/meta";
import { meta as coaxCableLoss } from "./coax-cable-loss/meta";
import { meta as dbmWattsVolts } from "./dbm-watts-volts/meta";
import { meta as fresnelZone } from "./fresnel-zone/meta";
import { meta as lcResonance } from "./lc-resonance/meta";
import { meta as pathLossLinkBudget } from "./path-loss-link-budget/meta";
import { meta as vswrReturnLoss } from "./vswr-return-loss/meta";
import { meta as wavelengthFrequency } from "./wavelength-frequency/meta";
import { meta as tool555TimerCalculator } from "./555-timer-calculator/meta";
import { meta as capacitorCodeDecoder } from "./capacitor-code-decoder/meta";
import { meta as ledResistorCalculator } from "./led-resistor-calculator/meta";
import { meta as pcbTraceWidth } from "./pcb-trace-width/meta";
import { meta as voltageDivider } from "./voltage-divider/meta";
import { meta as boxShadowGenerator } from "./box-shadow-generator/meta";
import { meta as clipPathGenerator } from "./clip-path-generator/meta";
import { meta as cssGradientGenerator } from "./css-gradient-generator/meta";
import { meta as cssKeyframesBuilder } from "./css-keyframes-builder/meta";
import { meta as cubicBezierEasingEditor } from "./cubic-bezier-easing-editor/meta";
import { meta as fluidClampCalculator } from "./fluid-clamp-calculator/meta";
import { meta as colorContrastChecker } from "./color-contrast-checker/meta";
import { meta as exifViewerAndStripper } from "./exif-viewer-and-stripper/meta";
import { meta as imageColorPaletteExtractor } from "./image-color-palette-extractor/meta";
import { meta as imageToDataUrl } from "./image-to-data-url/meta";
import { meta as imageWatermark } from "./image-watermark/meta";
import { meta as memeGenerator } from "./meme-generator/meta";
import { meta as bufferCalculator } from "./buffer-calculator/meta";
import { meta as chemicalEquationBalancer } from "./chemical-equation-balancer/meta";
import { meta as dilutionCalculator } from "./dilution-calculator/meta";
import { meta as electronConfiguration } from "./electron-configuration/meta";
import { meta as empiricalFormulaCalculator } from "./empirical-formula-calculator/meta";
import { meta as halfLifeDecay } from "./half-life-decay/meta";
import { meta as molaritySolutionPrep } from "./molarity-solution-prep/meta";
import { meta as phPohCalculator } from "./ph-poh-calculator/meta";
import { meta as stoichiometryCalculator } from "./stoichiometry-calculator/meta";
import { meta as julianDateConverter } from "./julian-date-converter/meta";
import { meta as magnitudeCalculator } from "./magnitude-calculator/meta";
import { meta as isotopeAbundanceLookup } from "./isotope-abundance-lookup/meta";
import { meta as orbitalMechanicsCalculator } from "./orbital-mechanics-calculator/meta";
import { meta as windChillHeatIndexDewPoint } from "./wind-chill-heat-index-dew-point/meta";
import { meta as pressureAltitude } from "./pressure-altitude/meta";
import { meta as earthquakeMagnitudeEnergy } from "./earthquake-magnitude-energy/meta";
import { meta as netherPortalCalculator } from "./nether-portal-calculator/meta";
import { meta as beaconCalculator } from "./beacon-calculator/meta";
import { meta as tickTimeConverter } from "./tick-time-converter/meta";
import { meta as pixelCircleGenerator } from "./pixel-circle-generator/meta";
import { meta as clickSpeedTest } from "./click-speed-test/meta";
import { meta as reactionTimeTest } from "./reaction-time-test/meta";
import { meta as sudokuGeneratorSolver } from "./sudoku-generator-solver/meta";
import { meta as moonPhaseCalculator } from "./moon-phase-calculator/meta";
import { meta as planetPositions } from "./planet-positions/meta";

export const tools: ToolMeta[] = [
  airportCodeLookup,
  audioDataCodec,
  audioSpectrogram,
  audioTranscriber,
  audioTrimmer,
  backgroundRemover,
  barcodeGenerator,
  baseConverter,
  batchProcessor,
  batteryLifeEstimator,
  bcryptGenerator,
  bedMeshVisualizer,
  bingoCardGenerator,
  bleSensorDashboard,
  bookmarklets,
  bpmKeyDetector,
  browserPrivacyCheck,
  bulkRename,
  calc,
  caseConverter,
  certificateDecoder,
  characterCounter,
  chartMaker,
  chemicalLookup,
  clipboardInspector,
  clipboardPipelines,
  colorBlindnessSimulator,
  colorPicker,
  coordinateConverter,
  countdownTimer,
  countryCodeLookup,
  cronParser,
  cssAnchorPositioningBuilder,
  csvViewer,
  dataFormatConverter,
  decodeAnything,
  dialUpLoadingGif,
  diffChecker,
  discordTimestamp,
  discordVideoCompressor,
  displayInfo,
  distanceBearingCalculator,
  dmarcReportViewer,
  dnsLookup,
  dnsPropagation,
  dockerComposeConverter,
  documentConverter,
  documentScanner,
  duplicateFinder,
  durationCalculator,
  echo,
  electromagneticSpectrum,
  elementRecorder,
  emailHeaderAnalyzer,
  epochConverter,
  escapeUnescape,
  exifTimeShifter,
  factorioBlueprintDecoder,
  fakeDataGenerator,
  faviconGenerator,
  figlet,
  fileTypeIdentifier,
  firmwareFlasher,
  folderDiff,
  fontSubsetter,
  gamCommandBuilder,
  gamepadTester,
  gcodeViewer,
  ghsPictogramLookup,
  gifEditor,
  gpuInspector,
  gpxViewer,
  gzipCompressionTest,
  handwritingPad,
  harViewer,
  hashGenerator,
  hashIdentifier,
  hexViewer,
  hidReportExplorer,
  htmlToMarkdown,
  httpHeaderInspector,
  icsInspector,
  imageDiff,
  imageDithering,
  imageRedactor,
  imageSteganography,
  imageToAscii,
  imageToText,
  imageToolbox,
  imageUpscaler,
  invisibleCharacterDetector,
  jinjaTemplateTester,
  jsonFormatter,
  jsonSchemaValidator,
  jsonToTypescript,
  jwtVulnerabilityCheck,
  keyRolloverTester,
  keyboardHeatmap,
  keycode,
  languageCodeLookup,
  lightMeter,
  lineSorter,
  markdownTableEditor,
  mcpInspector,
  mediaKeyTester,
  midiInspector,
  minecraftAnvilCalculator,
  minecraftCropGrowthCalculator,
  minecraftDamageCalculator,
  minecraftElytraCalculator,
  minecraftHungerCalculator,
  minecraftLootTableCalculator,
  minecraftMobSpawningCalculator,
  minecraftProjectileCalculator,
  minecraftRedstoneTimingCalculator,
  minecraftVillagerTradeCalculator,
  minecraftXpCalculator,
  mobileSensors,
  mojibakeFixer,
  molarMassCalculator,
  monitorTest,
  mouseTester,
  multitouchTester,
  nfcTagTool,
  nfpa704FireDiamond,
  oauthScopeDecoder,
  ohmsLawCalculator,
  oryxLayoutDiff,
  p2pFileTransfer,
  parquetViewer,
  passkeyTester,
  passwordGenerator,
  pdfToolbox,
  periodicTable,
  photographyCalculator,
  pipelines,
  placeholderImage,
  pomodoroTimer,
  printCostCalculator,
  promqlFormatter,
  protobufDecoder,
  qrCodeGenerator,
  qrCodeScanner,
  qrFileTransfer,
  raidzCalculator,
  randomPicker,
  resistorColorCodeCalculator,
  reverseProxyConfigGenerator,
  screenRecorder,
  screenRuler,
  screenshotAnnotator,
  screenshotBeautifier,
  serialTerminal,
  smartctlAnalyzer,
  snowflakeDecoder,
  speculationRulesGenerator,
  spriteSheetPacker,
  sqlFormatter,
  sqliteViewer,
  subnetCalculator,
  subtitleEditor,
  sunriseSunsetCalculator,
  svgOptimizer,
  systemdUnitBuilder,
  temporalPlayground,
  terminalQrCode,
  timezonePlanner,
  toneGenerator,
  totpGenerator,
  tunerMetronome,
  uf2Inspector,
  unicodePicker,
  urlParser,
  urlpatternTester,
  userAgentParser,
  uuid,
  videoConverter,
  videoFrameExtractor,
  videoToGif,
  videoTrimmer,
  wasmFeatureDetector,
  wasmInspector,
  webcamMicTest,
  webrtcTester,
  weekNumber,
  wikidataCitiesDatabase,
  wireGaugeCalculator,
  wireguardConfigGenerator,
  cipherTool,
  fancyTextGenerator,
  loremIpsumGenerator,
  morseCodeTranslator,
  natoPhoneticAlphabet,
  numberToWords,
  romanNumeralConverter,
  globPatternTester,
  jsonpathQuery,
  regexTester,
  semverRangeTester,
  unifiedDiffPatchApplier,
  xpathCssSelectorTester,
  hmacGenerator,
  jwtGenerator,
  passwordStrengthChecker,
  selfSignedCertificateGenerator,
  sshKeyGenerator,
  textEncrypter,
  archiveViewer,
  logFileAnalyzer,
  mp3TagEditor,
  torrentFileInspector,
  xlsxViewer,
  antennaLengthCalculator,
  coaxCableLoss,
  dbmWattsVolts,
  fresnelZone,
  lcResonance,
  pathLossLinkBudget,
  vswrReturnLoss,
  wavelengthFrequency,
  tool555TimerCalculator,
  capacitorCodeDecoder,
  ledResistorCalculator,
  pcbTraceWidth,
  voltageDivider,
  boxShadowGenerator,
  clipPathGenerator,
  cssGradientGenerator,
  cssKeyframesBuilder,
  cubicBezierEasingEditor,
  fluidClampCalculator,
  colorContrastChecker,
  exifViewerAndStripper,
  imageColorPaletteExtractor,
  imageToDataUrl,
  imageWatermark,
  memeGenerator,
  bufferCalculator,
  chemicalEquationBalancer,
  dilutionCalculator,
  electronConfiguration,
  empiricalFormulaCalculator,
  halfLifeDecay,
  molaritySolutionPrep,
  phPohCalculator,
  stoichiometryCalculator,
  julianDateConverter,
  magnitudeCalculator,
  isotopeAbundanceLookup,
  orbitalMechanicsCalculator,
  windChillHeatIndexDewPoint,
  pressureAltitude,
  earthquakeMagnitudeEnergy,
  netherPortalCalculator,
  beaconCalculator,
  tickTimeConverter,
  pixelCircleGenerator,
  clickSpeedTest,
  reactionTimeTest,
  sudokuGeneratorSolver,
  moonPhaseCalculator,
  planetPositions,
];

export { loaders } from "./loaders";

export function getTool(slug: string): ToolMeta | undefined {
  return tools.find((t) => t.slug === slug);
}

export const categories = (): string[] => [...new Set(tools.map((t) => t.category))];
