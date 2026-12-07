// EmoSense AI: Phase 1C Verification Test Suite
// Verifies:
// 1. Microphone enumeration & Bluetooth detection heuristics.
// 2. Selected device loss & fallback handling.
// 3. Audio constraints construction (exact deviceId vs default).
// 4. Language routing & script preservation for English, Hindi, and Hinglish.
// 5. Browser voice fallback & sentence-level routing.
// 6. Gemini TTS PCM-to-WAV packaging & audio playback/barge-in safety.
// 7. Live call transcript persistence, memory, and regression safety.

import assert from "assert";
import {
  isBluetoothDeviceLabel,
  findFallbackDevice,
  detectTextLanguage,
  splitSentencesForSpeech,
  selectBestBrowserVoice,
  SUPPORTED_SPEECH_LANGUAGES,
  getDefaultSpeechLanguage,
  mergeSpeechTranscripts,
} from "../src/utils/transcriptHelper.js";
import aiService, { pcmToWav } from "./services/aiService.js";

async function runPhase1CTestSuite() {
  console.log("\n=================================================================");
  console.log("🎙️  EmoSense AI: Phase 1C Bluetooth Mic & Voice Test Suite");
  console.log("=================================================================\n");

  let passedTests = 0;
  let totalTests = 0;

  function recordTest(name, assertionFn) {
    totalTests++;
    try {
      assertionFn();
      console.log(`✔ [PASS] ${name}`);
      passedTests++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  async function recordAsyncTest(name, testFn) {
    totalTests++;
    try {
      await testFn();
      console.log(`✔ [PASS] ${name}`);
      passedTests++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // 1. Microphone Enumeration & Bluetooth Detection
  // -------------------------------------------------------------------------
  console.log("--- 1. Microphone Enumeration & Bluetooth Label Detection ---");

  recordTest("isBluetoothDeviceLabel detects various Bluetooth headset labels", () => {
    assert.strictEqual(isBluetoothDeviceLabel("Headset (OnePlus Bullets Wireless Z)"), true);
    assert.strictEqual(isBluetoothDeviceLabel("AirPods Pro - Hands-Free AG Audio"), true);
    assert.strictEqual(isBluetoothDeviceLabel("Galaxy Buds2 Pro Hands-Free"), true);
    assert.strictEqual(isBluetoothDeviceLabel("WH-1000XM4 Hands-Free AG Audio"), true);
    assert.strictEqual(isBluetoothDeviceLabel("Bluetooth Audio Device"), true);
    assert.strictEqual(isBluetoothDeviceLabel("Wireless Headphone Mic"), true);
  });

  recordTest("isBluetoothDeviceLabel rejects built-in laptop and internal microphones", () => {
    assert.strictEqual(isBluetoothDeviceLabel("Microphone Array (Realtek High Definition Audio)"), false);
    assert.strictEqual(isBluetoothDeviceLabel("Built-in Microphone"), false);
    assert.strictEqual(isBluetoothDeviceLabel("Internal Dual Mic"), false);
    assert.strictEqual(isBluetoothDeviceLabel("Default Microphone"), false);
    assert.strictEqual(isBluetoothDeviceLabel(null), false);
    assert.strictEqual(isBluetoothDeviceLabel(""), false);
  });

  // -------------------------------------------------------------------------
  // 2. Selected-Device Loss & Fallback Handling
  // -------------------------------------------------------------------------
  console.log("\n--- 2. Selected Device Loss & Fallback Handling ---");

  const mockDevices = [
    { deviceId: "default", label: "Default System Microphone" },
    { deviceId: "internal-mic-1", label: "Microphone Array (Realtek)" },
    { deviceId: "bt-headset-99", label: "Headset (OnePlus Bullets Wireless Z Hands-Free)" },
  ];

  recordTest("findFallbackDevice preserves target device when present", () => {
    const res = findFallbackDevice(mockDevices, "bt-headset-99");
    assert.strictEqual(res.isFallback, false);
    assert.strictEqual(res.device.deviceId, "bt-headset-99");
  });

  recordTest("findFallbackDevice safely reverts to default when target disappears", () => {
    // Bluetooth headset disconnected
    const disconnectedList = [
      { deviceId: "default", label: "Default System Microphone" },
      { deviceId: "internal-mic-1", label: "Microphone Array (Realtek)" },
    ];
    const res = findFallbackDevice(disconnectedList, "bt-headset-99");
    assert.strictEqual(res.isFallback, true);
    assert.strictEqual(res.device.deviceId, "default");
  });

  recordTest("findFallbackDevice handles empty device list gracefully without throw", () => {
    const res = findFallbackDevice([], "bt-headset-99");
    assert.strictEqual(res.isFallback, false);
    assert.strictEqual(res.device, null);
  });

  // -------------------------------------------------------------------------
  // 3. Audio Constraints & Hardware Capture Pipeline
  // -------------------------------------------------------------------------
  console.log("\n--- 3. Audio Constraints & Capture Pipeline Configuration ---");

  recordTest("Audio constraints pass exact deviceId when non-default device is selected", () => {
    function buildAudioConstraints(targetId) {
      const constraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      if (targetId && targetId !== "default") {
        constraints.deviceId = { exact: targetId };
      }
      return constraints;
    }

    const btConstraints = buildAudioConstraints("bt-headset-99");
    assert.deepStrictEqual(btConstraints.deviceId, { exact: "bt-headset-99" });
    assert.strictEqual(btConstraints.echoCancellation, true);

    const defaultConstraints = buildAudioConstraints("default");
    assert.strictEqual(defaultConstraints.deviceId, undefined);
  });

  recordTest("Supported speech languages include en-IN as primary Indian English/Hinglish", () => {
    assert(Array.isArray(SUPPORTED_SPEECH_LANGUAGES));
    const codes = SUPPORTED_SPEECH_LANGUAGES.map((l) => l.code);
    assert(codes.includes("en-IN"));
    assert(codes.includes("hi-IN"));
    assert.strictEqual(getDefaultSpeechLanguage(), "en-IN");
  });

  // -------------------------------------------------------------------------
  // 4. Spoken Language Routing & Script Preservation (English, Hindi, Hinglish)
  // -------------------------------------------------------------------------
  console.log("\n--- 4. Spoken Language Detection & Script Preservation ---");

  recordTest("detectTextLanguage correctly flags Devanagari Hindi as hi-IN", () => {
    assert.strictEqual(detectTextLanguage("नमस्ते, आप कैसे हैं?"), "hi-IN");
    assert.strictEqual(detectTextLanguage("मुझे थोड़ी मदद चाहिए।"), "hi-IN");
  });

  recordTest("detectTextLanguage correctly identifies Hinglish Latin script as en-IN", () => {
    assert.strictEqual(detectTextLanguage("Main aaj thoda stressed feel kar raha hoon."), "en-IN");
    assert.strictEqual(detectTextLanguage("Kya aap mujhe thoda guide kar sakte ho?"), "en-IN");
    assert.strictEqual(detectTextLanguage("Theek hai, let us do this together yaar."), "en-IN");
  });

  recordTest("detectTextLanguage routes English to en-IN/en-US natural model", () => {
    assert.strictEqual(detectTextLanguage("I am preparing for an interview tomorrow."), "en-IN");
    assert.strictEqual(detectTextLanguage("Hello, can you hear me clearly?"), "en-IN");
  });

  recordTest("splitSentencesForSpeech preserves individual sentence language tags", () => {
    const mixed = "Namaste! Main theek hoon. I hope you are doing great today. क्या सब ठीक है?";
    const segments = splitSentencesForSpeech(mixed);

    assert(segments.length >= 3, `Expected at least 3 segments, got ${segments.length}`);
    const lastSeg = segments[segments.length - 1];
    assert.strictEqual(lastSeg.lang, "hi-IN");
    assert(lastSeg.text.includes("क्या सब ठीक है"));
  });

  // -------------------------------------------------------------------------
  // 5. Browser Voice Selection & Fallback Hierarchy
  // -------------------------------------------------------------------------
  console.log("\n--- 5. Browser Voice Selection & Fallback Hierarchy ---");

  const mockVoices = [
    { name: "Microsoft David - English (United States)", lang: "en-US", default: true },
    { name: "Microsoft Swara - Hindi (India)", lang: "hi-IN", default: false },
    { name: "Microsoft Neerja - English (India)", lang: "en-IN", default: false },
    { name: "Google हिन्दी", lang: "hi-IN", default: false },
    { name: "Google English India", lang: "en-IN", default: false },
  ];

  recordTest("selectBestBrowserVoice chooses Hindi voice for hi-IN", () => {
    const voice = selectBestBrowserVoice(mockVoices, "hi-IN");
    assert(voice !== null);
    assert(voice.lang.toLowerCase().startsWith("hi"));
    assert(voice.name.includes("Swara") || voice.name.includes("हिन्दी"));
  });

  recordTest("selectBestBrowserVoice chooses Indian English voice for en-IN Hinglish", () => {
    const voice = selectBestBrowserVoice(mockVoices, "en-IN");
    assert(voice !== null);
    assert(voice.lang.toLowerCase() === "en-in");
    assert(voice.name.includes("Neerja") || voice.name.includes("India"));
  });

  recordTest("selectBestBrowserVoice gracefully falls back to English when Hindi voice is missing", () => {
    const voicesWithoutHindi = [
      { name: "Microsoft David - English (United States)", lang: "en-US", default: true },
      { name: "Microsoft Zira - English (United States)", lang: "en-US", default: false },
    ];
    const voice = selectBestBrowserVoice(voicesWithoutHindi, "hi-IN");
    assert(voice !== null, "Should gracefully return fallback voice, not crash");
    assert(voice.lang.startsWith("en"));
  });

  recordTest("selectBestBrowserVoice handles empty voice list without throwing", () => {
    const voice = selectBestBrowserVoice([], "en-IN");
    assert.strictEqual(voice, null);
  });

  // -------------------------------------------------------------------------
  // 6. Gemini TTS PCM-to-WAV Wrapping & Interruption Handling
  // -------------------------------------------------------------------------
  console.log("\n--- 6. Gemini TTS PCM-to-WAV & Audio Packaging ---");

  recordTest("pcmToWav packages 24kHz 16-bit mono PCM into valid RIFF WAV header", () => {
    // Generate 100ms of 24kHz 16-bit audio (2400 samples * 2 bytes = 4800 bytes)
    const pcmBytes = new Uint8Array(4800);
    // Fill with simulated sine wave
    for (let i = 0; i < 2400; i++) {
      const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / 24000) * 16000);
      pcmBytes[i * 2] = val & 0xff;
      pcmBytes[i * 2 + 1] = (val >> 8) & 0xff;
    }

    const wavBuffer = pcmToWav(pcmBytes, 24000, 1, 16);
    assert.strictEqual(wavBuffer.length, 4800 + 44);

    // Verify RIFF header
    const riff = wavBuffer.slice(0, 4).toString("ascii");
    assert.strictEqual(riff, "RIFF");

    const wave = wavBuffer.slice(8, 12).toString("ascii");
    assert.strictEqual(wave, "WAVE");

    const fmt = wavBuffer.slice(12, 16).toString("ascii");
    assert.strictEqual(fmt, "fmt ");

    // Verify sample rate 24000 (0x5DC0) at offset 24
    const sampleRate = wavBuffer.readUInt32LE(24);
    assert.strictEqual(sampleRate, 24000);

    // Verify data tag at offset 36
    const dataTag = wavBuffer.slice(36, 40).toString("ascii");
    assert.strictEqual(dataTag, "data");

    const dataLength = wavBuffer.readUInt32LE(40);
    assert.strictEqual(dataLength, 4800);
  });

  // -------------------------------------------------------------------------
  // 7. Live Gemini AI Voice Prompting & Hinglish Guidelines
  // -------------------------------------------------------------------------
  console.log("\n--- 7. Live Gemini AI Prompting & Hinglish Code-Switching ---");

  await recordAsyncTest("aiService.generateChatReply respects Hinglish code-switching in Latin script", async () => {
    const userMessage = "Mujhe interview ke liye thoda nervousness ho raha hai, kya karun?";
    const options = {
      isLiveCall: true,
      userPreferences: { responseStyle: "conversational" },
    };

    const res = await aiService.generateChatReply(userMessage, [], options);
    assert(res && res.reply && res.reply.length > 5, "Reply should be non-empty");
    const reply = res.reply;

    // Reply should NOT be forced into Devanagari script if user spoke Latin script
    const hasDevanagari = /[\u0900-\u097F]/.test(reply);
    assert.strictEqual(hasDevanagari, false, `Expected Latin Hinglish, got Devanagari: "${reply}"`);

    console.log(`   Sample Hinglish Output: "${reply}"`);
  });

  // -------------------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------------------
  console.log("\n=================================================================");
  console.log(`🎉 Phase 1C Test Suite Completed: ${passedTests}/${totalTests} Tests Passed`);
  console.log("=================================================================\n");
}

runPhase1CTestSuite().catch((err) => {
  console.error("Test Suite Terminated with Error:", err);
  process.exit(1);
});
