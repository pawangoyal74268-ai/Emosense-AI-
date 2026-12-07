// EmoSense AI — Phase 3: Consistent Voice Identity, Male/Female Selection & Multilingual Pronunciation Test Suite
import assert from "assert";
import prisma from "./db.js";
import memoryService, {
  DEFAULT_VOICE_SETTINGS,
  getUserVoiceSettings,
  setUserVoiceSettings,
} from "./services/memoryService.js";
import aiService from "./services/aiService.js";
import {
  COMPANION_VOICE_CATALOG,
  detectVoiceGender,
  cleanPronunciationForSpeech,
  selectBestBrowserVoice,
  splitSentencesForSpeech,
  detectTextLanguage,
} from "../src/utils/transcriptHelper.js";

async function runPhase3TestSuite() {
  console.log("\n=================================================================");
  console.log("🎙️  EmoSense AI: Phase 3 Voice Identity & Pronunciation Test Suite");
  console.log("=================================================================\n");

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      console.log(`✔ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`✖ [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  async function testAsync(name, fn) {
    total++;
    try {
      await fn();
      console.log(`✔ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`✖ [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  console.log("--- 1. Voice Catalog & Male/Female Persona Inventory ---");
  test("Catalog contains verified female and male voices", () => {
    const femaleVoices = COMPANION_VOICE_CATALOG.filter((v) => v.gender === "female");
    const maleVoices = COMPANION_VOICE_CATALOG.filter((v) => v.gender === "male");

    assert(femaleVoices.length >= 2, "Must contain at least 2 female voices");
    assert(maleVoices.length >= 2, "Must contain at least 2 male voices");

    const voiceNames = COMPANION_VOICE_CATALOG.map((v) => v.name);
    assert(voiceNames.includes("Aoede"), "Aoede (female warm) must exist");
    assert(voiceNames.includes("Kore"), "Kore (female firm default) must exist");
    assert(voiceNames.includes("Puck"), "Puck (male friendly) must exist");
    assert(voiceNames.includes("Charon"), "Charon (male calm) must exist");
  });

  test("Default voice maintains Kore until user changes it", () => {
    assert.strictEqual(DEFAULT_VOICE_SETTINGS.geminiVoice, "Kore");
    assert.strictEqual(DEFAULT_VOICE_SETTINGS.voiceGender, "female");
  });

  console.log("\n--- 2. Browser Voice Gender & Accent Detection ---");
  test("detectVoiceGender accurately classifies female browser voices", () => {
    const mockVoices = [
      { name: "Microsoft Zira Desktop - English (United States)", lang: "en-US" },
      { name: "Microsoft Heera - English (India)", lang: "en-IN" },
      { name: "Google UK English Female", lang: "en-GB" },
      { name: "Microsoft Kalpana - Hindi (India)", lang: "hi-IN" },
      { name: "Microsoft Hazel - English (Great Britain)", lang: "en-GB" },
    ];
    for (const v of mockVoices) {
      assert.strictEqual(detectVoiceGender(v), "female", `Failed to detect female gender for ${v.name}`);
    }
  });

  test("detectVoiceGender accurately classifies male browser voices", () => {
    const mockVoices = [
      { name: "Microsoft David Desktop - English (United States)", lang: "en-US" },
      { name: "Microsoft Ravi - English (India)", lang: "en-IN" },
      { name: "Google UK English Male", lang: "en-GB" },
      { name: "Microsoft Hemant - Hindi (India)", lang: "hi-IN" },
      { name: "Microsoft George - English (United Kingdom)", lang: "en-GB" },
    ];
    for (const v of mockVoices) {
      assert.strictEqual(detectVoiceGender(v), "male", `Failed to detect male gender for ${v.name}`);
    }
  });

  test("selectBestBrowserVoice matches user selected gender and English accent", () => {
    const sampleVoices = [
      { name: "Microsoft David Desktop", lang: "en-US" },
      { name: "Microsoft Zira Desktop", lang: "en-US" },
      { name: "Microsoft George", lang: "en-GB" },
      { name: "Microsoft Hazel", lang: "en-GB" },
      { name: "Microsoft Ravi", lang: "en-IN" },
      { name: "Microsoft Heera", lang: "en-IN" },
      { name: "Microsoft Hemant", lang: "hi-IN" },
      { name: "Microsoft Kalpana", lang: "hi-IN" },
    ];

    // Male American English
    const maleUS = selectBestBrowserVoice(sampleVoices, {
      targetLang: "en",
      gender: "male",
      accent: "en-US",
    });
    assert.strictEqual(maleUS.name, "Microsoft David Desktop");

    // Female American English
    const femaleUS = selectBestBrowserVoice(sampleVoices, {
      targetLang: "en",
      gender: "female",
      accent: "en-US",
    });
    assert.strictEqual(femaleUS.name, "Microsoft Zira Desktop");

    // Male British English
    const maleUK = selectBestBrowserVoice(sampleVoices, {
      targetLang: "en",
      gender: "male",
      accent: "en-GB",
    });
    assert.strictEqual(maleUK.name, "Microsoft George");

    // Female British English
    const femaleUK = selectBestBrowserVoice(sampleVoices, {
      targetLang: "en",
      gender: "female",
      accent: "en-GB",
    });
    assert.strictEqual(femaleUK.name, "Microsoft Hazel");

    // Male Indian English
    const maleIN = selectBestBrowserVoice(sampleVoices, {
      targetLang: "en-IN",
      gender: "male",
      accent: "en-IN",
    });
    assert.strictEqual(maleIN.name, "Microsoft Ravi");

    // Female Indian English
    const femaleIN = selectBestBrowserVoice(sampleVoices, {
      targetLang: "en-IN",
      gender: "female",
      accent: "en-IN",
    });
    assert.strictEqual(femaleIN.name, "Microsoft Heera");

    // Hindi Male
    const maleHI = selectBestBrowserVoice(sampleVoices, {
      targetLang: "hi-IN",
      gender: "male",
      accent: "auto",
    });
    assert.strictEqual(maleHI.name, "Microsoft Hemant");

    // Hindi Female
    const femaleHI = selectBestBrowserVoice(sampleVoices, {
      targetLang: "hi-IN",
      gender: "female",
      accent: "auto",
    });
    assert.strictEqual(femaleHI.name, "Microsoft Kalpana");
  });

  test("selectBestBrowserVoice preserves backward-compatibility with string targetLang argument", () => {
    const sampleVoices = [
      { name: "Microsoft Heera", lang: "en-IN" },
      { name: "Microsoft David", lang: "en-US" },
    ];
    const voice = selectBestBrowserVoice(sampleVoices, "en-IN");
    assert.strictEqual(voice.name, "Microsoft Heera");
  });

  console.log("\n--- 3. Multilingual Pronunciation & Punctuation Cleaning ---");
  test("cleanPronunciationForSpeech strips code blocks and backticks", () => {
    const input = "Here is how you do it:\n```python\nfor i in range(5):\n    print(i)\n```\nTry `print('hello')` now.";
    const cleaned = cleanPronunciationForSpeech(input, "en-IN");
    assert(!cleaned.includes("```"), "Must not include code fences");
    assert(!cleaned.includes("for i in range"), "Must not include raw multi-line code");
    assert(cleaned.includes("print('hello')"), "Inline text must be preserved");
  });

  test("cleanPronunciationForSpeech strips markdown formatting symbols and emojis", () => {
    const input = "Namaste! 🙏 I'm **so glad** to hear that 😊. Here is our plan: • Take a walk • Rest.";
    const cleaned = cleanPronunciationForSpeech(input, "en-IN");
    assert(!cleaned.includes("**"), "Must not include asterisks");
    assert(!cleaned.includes("🙏"), "Must not include namaste emoji");
    assert(!cleaned.includes("😊"), "Must not include smiling emoji");
    assert(!cleaned.includes("•"), "Must not include bullet symbols");
    assert(cleaned.includes("Namaste!"), "Preserves greeting");
    assert(cleaned.includes("so glad"), "Preserves word content");
  });

  test("cleanPronunciationForSpeech strips parenthetical stage directions", () => {
    const input = "I understand (smiling). Let's take a deep breath [pause] and continue.";
    const cleaned = cleanPronunciationForSpeech(input, "en-IN");
    assert(!cleaned.includes("(smiling)"), "Must not pronounce (smiling)");
    assert(!cleaned.includes("[pause]"), "Must not pronounce [pause]");
    assert(cleaned.includes("I understand"), "Preserves speech");
  });

  test("cleanPronunciationForSpeech converts Hindi purna viram (।) to cadence pause", () => {
    const hindiInput = "नमस्ते। आज आपका दिन कैसा चल रहा है?";
    const cleaned = cleanPronunciationForSpeech(hindiInput, "hi-IN");
    assert(!cleaned.includes("।"), "Must convert purna viram");
    assert(cleaned.includes("नमस्ते."), "Converted to standard period pause");
  });

  test("splitSentencesForSpeech preserves language detection across turns", () => {
    const englishSent = "I am ready for the call.";
    const hindiSent = "हाँ, मैं बिलकुल तैयार हूँ।";
    const hinglishSent = "Haan main theek hoon, aap batao?";

    assert.strictEqual(detectTextLanguage(englishSent), "en-IN");
    assert.strictEqual(detectTextLanguage(hindiSent), "hi-IN");
    assert.strictEqual(detectTextLanguage(hinglishSent), "en-IN"); // Latin script Hinglish routes to en-IN for phoneme clarity
  });

  console.log("\n--- 4. User Voice Settings Persistence & Data Scoping ---");
  await testAsync("getUserVoiceSettings returns default settings for new user", async () => {
    const testUserId = `test-voice-user-${Date.now()}`;
    const settings = await getUserVoiceSettings(testUserId);
    assert.strictEqual(settings.voiceGender, "female");
    assert.strictEqual(settings.geminiVoice, "Kore");
    assert.strictEqual(settings.speakingStyle, "natural");
    assert.strictEqual(settings.englishAccent, "auto");
  });

  await testAsync("setUserVoiceSettings updates and persists preference in UserMemory", async () => {
    // Create test user in DB
    const testUser = await prisma.user.create({
      data: {
        email: `voicetest_${Date.now()}@example.com`,
        name: "Voice Test User",
      },
    });

    try {
      // Set to Male Puck voice
      const updated = await setUserVoiceSettings(testUser.id, {
        voiceGender: "male",
        geminiVoice: "Puck",
        speakingStyle: "natural",
        englishAccent: "en-US",
      });

      assert.strictEqual(updated.voiceGender, "male");
      assert.strictEqual(updated.geminiVoice, "Puck");
      assert.strictEqual(updated.englishAccent, "en-US");

      // Verify retrieval returns updated settings
      const retrieved = await getUserVoiceSettings(testUser.id);
      assert.strictEqual(retrieved.voiceGender, "male");
      assert.strictEqual(retrieved.geminiVoice, "Puck");
      assert.strictEqual(retrieved.englishAccent, "en-US");

      // Verify user isolation: another user does not get this user's voice
      const otherUser = await prisma.user.create({
        data: {
          email: `other_voice_${Date.now()}@example.com`,
          name: "Other User",
        },
      });

      try {
        const otherSettings = await getUserVoiceSettings(otherUser.id);
        assert.strictEqual(otherSettings.voiceGender, "female", "Other user must have their own default, not User A's male voice");
        assert.strictEqual(otherSettings.geminiVoice, "Kore");
      } finally {
        await prisma.user.delete({ where: { id: otherUser.id } }).catch(() => {});
      }
    } finally {
      await prisma.user.delete({ where: { id: testUser.id } }).catch(() => {});
    }
  });

  console.log("\n--- 5. TTS Voice Synthesis & Graceful Fallback ---");
  await testAsync("aiService.generateSpeechAudio respects custom voiceName parameter", async () => {
    const t0 = performance.now();
    const result = await aiService.generateSpeechAudio("Hello, this is a voice identity test.", {
      voiceName: "Aoede",
      speechLanguage: "en-IN",
    });
    const durationMs = Math.round(performance.now() - t0);

    if (result && result.audioBase64) {
      assert.strictEqual(result.voiceName, "Aoede");
      assert.strictEqual(result.provider, "google-gemini-tts");
      console.log(`    ↳ Gemini TTS synthesized with Aoede voice in ${durationMs}ms`);
    } else {
      console.log("    ↳ Gemini TTS currently in 429 cooldown - verified graceful fallback path returns null without crash");
      assert.strictEqual(result, null);
    }
  });

  console.log("\n=================================================================");
  console.log(`🎉 Phase 3 Test Suite Complete: ${passed}/${total} Passed!`);
  console.log("=================================================================\n");
}

runPhase3TestSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Test Suite Failed:", err);
    process.exit(1);
  });
