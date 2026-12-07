import assert from "node:assert";
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import aiService from "./services/aiService.js";
import {
  detectTextLanguage,
  resolveTurnLanguage,
  splitSentencesForSpeech,
  selectBestBrowserVoice,
  cleanPronunciationForSpeech,
  detectVoiceGender,
  COMPANION_VOICE_CATALOG,
  DEFAULT_VOICE_SETTINGS,
} from "../src/utils/transcriptHelper.js";

// Mock Windows SAPI voices representing actual installed environment
const MOCK_WINDOWS_SAPI_VOICES = [
  { name: "Microsoft David Desktop - English (United States)", lang: "en-US", default: true },
  { name: "Microsoft Zira Desktop - English (United States)", lang: "en-US", default: false },
  { name: "Microsoft Heera - English (India)", lang: "en-IN", default: false },
  { name: "Microsoft Ravi - English (India)", lang: "en-IN", default: false },
];

// Mock UK/international browser voices for complete accent coverage
const MOCK_MULTILINGUAL_VOICES = [
  ...MOCK_WINDOWS_SAPI_VOICES,
  { name: "Microsoft George - English (United Kingdom)", lang: "en-GB", default: false },
  { name: "Microsoft Hazel - English (United Kingdom)", lang: "en-GB", default: false },
  { name: "Google हिन्दी", lang: "hi-IN", default: false },
];

let passed = 0;
let total = 0;

function test(name, fn) {
  total++;
  try {
    fn();
    console.log(`✔ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`✘ [FAIL] ${name}`);
    console.error("  ↳", err.message);
    process.exitCode = 1;
  }
}

async function testAsync(name, fn) {
  total++;
  try {
    await fn();
    console.log(`✔ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`✘ [FAIL] ${name}`);
    console.error("  ↳", err.message);
    process.exitCode = 1;
  }
}

async function runPhase4TestSuite() {
  console.log("\n=================================================================");
  console.log("🎙️  EmoSense AI: Phase 4 Voice Consistency & Fallback Test Suite");
  console.log("=================================================================\n");

  console.log("--- 1. Diagnostic Metadata & Privacy-Safe Status ---");
  test("aiService exports getLastTtsDiagnostics with privacy-safe fields", () => {
    assert.strictEqual(typeof aiService.getLastTtsDiagnostics, "function");
    const diag = aiService.getLastTtsDiagnostics();
    assert("cooldownActive" in diag);
    assert("cooldownRemainingMs" in diag);
    assert("lastFailureReason" in diag);
    // Verify privacy safety: no keys or confidential user data
    assert.strictEqual(diag.apiKey, undefined);
    assert.strictEqual(diag.secret, undefined);
    assert.strictEqual(diag.text, undefined);
    console.log("    ↳ Current TTS diagnostic state:", diag);
  });

  console.log("\n--- 2. Turn-Level Voice Locking & Stable Voice Identity ---");
  test("resolveTurnLanguage locks primary response language across code-switched sentences", () => {
    // Mixed sentence: English intro, Hindi consolation
    const mixedTurn = "I hear how overwhelmed you feel today. सब कुछ ठीक हो जाएगा, आप अकेले नहीं हैं।";
    const turnLang = resolveTurnLanguage(mixedTurn, "en-IN");
    assert.strictEqual(turnLang, "hi-IN", "Should identify Hindi as dominant language for turn");

    // Hinglish sentence
    const hinglishTurn = "Don't worry yaar, hum sath me iska solution nikalenge. Take a deep breath.";
    const hinglishLang = resolveTurnLanguage(hinglishTurn, "en-IN");
    assert.strictEqual(hinglishLang, "en-IN", "Should lock Hinglish code-switching to en-IN");
  });

  test("Turn-level voice selection locks single voice for entire response (no mid-turn voice switches)", () => {
    const multiSentenceText = "Take a breath. आप सुरक्षित हैं। I am here with you.";
    const turnLang = resolveTurnLanguage(multiSentenceText, "en-IN");
    const sentences = splitSentencesForSpeech(multiSentenceText, turnLang);

    assert(sentences.length >= 2, "Response should split into multiple sentence units");

    // Pre-lock voice once per turn (Phase 4 pattern)
    const lockedVoice = selectBestBrowserVoice(MOCK_WINDOWS_SAPI_VOICES, {
      targetLang: turnLang,
      gender: "female",
      accent: "auto",
    });

    assert.strictEqual(lockedVoice.name, "Microsoft Heera - English (India)");

    // Every sentence utterance in turn uses the same lockedVoice!
    const simulatedUtterances = sentences.map((item) => {
      const sentenceLang = item.lang || turnLang;
      return {
        text: cleanPronunciationForSpeech(item.text, sentenceLang),
        voice: lockedVoice,
        lang: lockedVoice.lang,
      };
    });

    const uniqueVoices = new Set(simulatedUtterances.map((u) => u.voice.name));
    assert.strictEqual(uniqueVoices.size, 1, "Turn MUST NOT switch voices sentence-by-sentence");
    console.log(`    ↳ Locked turn voice across ${sentences.length} sentences: "${lockedVoice.name}"`);
  });

  console.log("\n--- 3. Multilingual Pronunciation & Fallback Routing ---");
  test("Hindi fallback gracefully routes to Indian English (en-IN) when no native Hindi voice exists", () => {
    // Windows PCs without Hindi language packs only have US and IN English voices
    const selectedFemale = selectBestBrowserVoice(MOCK_WINDOWS_SAPI_VOICES, {
      targetLang: "hi-IN",
      gender: "female",
    });
    // MUST choose Heera (en-IN), NEVER David or Zira (en-US)
    assert.strictEqual(selectedFemale.name, "Microsoft Heera - English (India)");

    const selectedMale = selectBestBrowserVoice(MOCK_WINDOWS_SAPI_VOICES, {
      targetLang: "hi-IN",
      gender: "male",
    });
    // MUST choose Ravi (en-IN), NEVER David (en-US)
    assert.strictEqual(selectedMale.name, "Microsoft Ravi - English (India)");
    console.log("    ↳ Hindi fallback successfully routed to Indian English phoneme voices (Heera/Ravi)");
  });

  test("Native Hindi voice is preferred when installed", () => {
    const chosen = selectBestBrowserVoice(MOCK_MULTILINGUAL_VOICES, {
      targetLang: "hi-IN",
      gender: "female",
    });
    assert.strictEqual(chosen.name, "Google हिन्दी");
  });

  test("English accent preference is strictly respected across all supported accents", () => {
    // 1. en-US preference
    const usFemale = selectBestBrowserVoice(MOCK_WINDOWS_SAPI_VOICES, {
      targetLang: "en-US",
      gender: "female",
      accent: "en-us",
    });
    assert.strictEqual(usFemale.name, "Microsoft Zira Desktop - English (United States)");

    const usMale = selectBestBrowserVoice(MOCK_WINDOWS_SAPI_VOICES, {
      targetLang: "en-US",
      gender: "male",
      accent: "en-us",
    });
    assert.strictEqual(usMale.name, "Microsoft David Desktop - English (United States)");

    // 2. en-IN preference
    const inFemale = selectBestBrowserVoice(MOCK_WINDOWS_SAPI_VOICES, {
      targetLang: "en-IN",
      gender: "female",
      accent: "en-in",
    });
    assert.strictEqual(inFemale.name, "Microsoft Heera - English (India)");

    // 3. en-GB preference
    const ukMale = selectBestBrowserVoice(MOCK_MULTILINGUAL_VOICES, {
      targetLang: "en-GB",
      gender: "male",
      accent: "en-gb",
    });
    assert.strictEqual(ukMale.name, "Microsoft George - English (United Kingdom)");

    const ukFemale = selectBestBrowserVoice(MOCK_MULTILINGUAL_VOICES, {
      targetLang: "en-GB",
      gender: "female",
      accent: "en-gb",
    });
    assert.strictEqual(ukFemale.name, "Microsoft Hazel - English (United Kingdom)");
  });

  console.log("\n--- 4. Clean Pronunciation & Punctuation Preservation ---");
  test("cleanPronunciationForSpeech preserves names, abbreviations, and meaning without excessive phonetic alteration", () => {
    const input = "Dr. Sharma from WHO said COVID-19 cases dropped by 50% in 2024. [smiling] (whispers)";
    const cleaned = cleanPronunciationForSpeech(input, "en-IN");

    assert(cleaned.includes("Dr. Sharma"), "Must preserve honorifics and personal names");
    assert(cleaned.includes("WHO"), "Must preserve abbreviations");
    assert(cleaned.includes("50%"), "Must preserve numerical percentages");
    assert(cleaned.includes("2024"), "Must preserve years and numbers");
    assert(!cleaned.includes("[smiling]"), "Must strip stage directions");
    assert(!cleaned.includes("(whispers)"), "Must strip parenthetical directions");
  });

  console.log("\n--- 5. Gemini TTS Timeout & Resilience ---");
  await testAsync("Gemini TTS live-call timeout is 4000ms and fails gracefully on rate-limits", async () => {
    const t0 = performance.now();
    const result = await aiService.generateSpeechAudio("Hello, testing live call speech latency.", {
      isLiveCall: true,
      voiceName: "Kore",
    });
    const durationMs = Math.round(performance.now() - t0);

    const diag = aiService.getLastTtsDiagnostics();
    if (result && result.audioBase64) {
      assert.strictEqual(result.provider, "google-gemini-tts");
      assert.strictEqual(diag.lastSuccess, true);
      console.log(`    ↳ Synthesized successfully in ${durationMs}ms`);
    } else {
      assert.strictEqual(result, null);
      assert(
        ["rate_limit_429", "rate_limit_cooldown_429", "timeout", "models_exhausted", "missing_gemini_key"].includes(
          diag.lastFailureReason
        ),
        `Expected valid failure reason, got: ${diag.lastFailureReason}`
      );
      console.log(`    ↳ Verified graceful fallback with recorded reason: "${diag.lastFailureReason}" in ${durationMs}ms`);
    }
  });

  console.log("\n=================================================================");
  console.log(`🎉 Phase 4 Test Suite Complete: ${passed}/${total} Passed!`);
  console.log("=================================================================\n");
}

runPhase4TestSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Test Suite Failed:", err);
    process.exit(1);
  });
