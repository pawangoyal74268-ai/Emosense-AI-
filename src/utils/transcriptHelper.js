// EmoSense AI — Pure Speech Recognition & Transcript Merging Utilities
// Provides robust word-level overlap deduplication, sentence completion heuristics,
// and language configuration for the Live Companion Call voice pipeline.

/**
 * Supported speech recognition languages with accent and locality guidance.
 */
export const SUPPORTED_SPEECH_LANGUAGES = [
  {
    code: "en-IN",
    label: "English (India)",
    description: "Optimized for Indian English accents, local idioms, and Hinglish mixed vocabulary.",
  },
  {
    code: "en-US",
    label: "English (US)",
    description: "Standard American English speech models.",
  },
  {
    code: "en-GB",
    label: "English (UK)",
    description: "British English pronunciation and accent models.",
  },
  {
    code: "hi-IN",
    label: "Hindi (हिंदी)",
    description: "Native Hindi speech recognition for Devnagari and conversational Hindi phrases.",
  },
];

/**
 * Conjunctions, prepositions, hesitations, and trailing connectors indicating that
 * the user is mid-thought and needs a slightly more patient pause window.
 */
export const INCOMPLETE_CONNECTORS = new Set([
  // English conjunctions, prepositions, and discourse connectors
  "and", "or", "but", "so", "because", "with", "to", "for", "that", "if",
  "when", "while", "although", "though", "like", "as", "then", "about", "which",
  "where", "who", "whom", "whose", "since", "unless", "until", "into", "onto",
  "also", "well", "actually", "besides", "plus", "after", "before", "than",
  "by", "from", "at", "in", "on", "of", "uh", "um", "er", "ah",
  "once", "again", "meaning", "such", "just",
  // Hindi & Hinglish conjunctions & connectors
  "aur", "ya", "lekin", "kyunki", "par", "toh", "ki", "agar", "jab",
  "bhi", "se", "ko", "mein", "pe", "jaise", "isliye", "kintu", "magar",
  "phir", "vaise", "balki", "matlab", "yani", "tab",
]);

/**
 * Words that are commonly and intentionally repeated for emphasis, greetings, affirmations,
 * or reduplication in natural English, Hindi, and Hinglish.
 * These are preserved and never stripped by the stutter deduplicator.
 */
export const LEGITIMATE_REPEATED_WORDS = new Set([
  // English emphasis, greetings, and affirmations
  "very", "really", "so", "too", "many", "much", "more", "now", "well", "great",
  "no", "yes", "yeah", "yep", "sure", "bye", "please", "wait", "never",
  "knock", "hear", "talk", "again", "long", "far",
  // Hindi & Hinglish conversational reduplications
  "haan", "nahi", "na", "sach", "theek", "accha", "achha", "sahi",
  "dheere", "jaldi", "thoda", "bohot", "bahut", "chup", "ruk", "suno", "bolo", "bhai",
]);

/**
 * Normalizes a single word for comparison by trimming leading and trailing
 * punctuation while preserving letters, numbers, and unicode characters.
 *
 * @param {string} word - Raw word string (e.g. "store.", "(hello)", "नमस्ते,")
 * @returns {string} Lowercased, punctuation-stripped comparison key
 */
export function normalizeWordForComparison(word) {
  if (!word || typeof word !== "string") return "";
  const stripped = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  return (stripped || word).toLowerCase();
}

/**
 * Determines the best initial speech recognition language code based on browser locale.
 * Defaults to 'en-IN' (Indian English) when appropriate.
 *
 * @param {string} [navLang] - Navigator language string (e.g. navigator.language)
 * @returns {"en-IN" | "en-US" | "en-GB" | "hi-IN"}
 */
export function getInitialSpeechLanguage(navLang) {
  if (!navLang || typeof navLang !== "string") {
    return "en-IN";
  }
  const lower = navLang.toLowerCase().trim();
  if (lower.startsWith("hi")) {
    return "hi-IN";
  }
  if (lower === "en-gb" || lower.startsWith("en-gb")) {
    return "en-GB";
  }
  if (lower === "en-us") {
    return "en-US";
  }
  if (lower === "en-in" || lower.includes("in")) {
    return "en-IN";
  }
  // Default to en-IN for EmoSense companion
  return "en-IN";
}

/**
 * Finds the maximum word-level overlap between the suffix of string A and the prefix of string B.
 * Normalizes punctuation and case so that boundaries like "store." and "store and bought" match.
 * Example: A = ["I", "went", "to", "the", "store."], B = ["the", "store", "and", "bought", "milk"]
 * -> overlap = 2 words ("the store")
 *
 * @param {string[]} wordsA - Suffix candidate word list
 * @param {string[]} wordsB - Prefix candidate word list
 * @param {number} [maxCheck=6] - Maximum overlap length to inspect
 * @returns {number} Number of overlapping words
 */
export function findWordOverlap(wordsA, wordsB, maxCheck = 6) {
  if (!wordsA.length || !wordsB.length) return 0;
  const maxLen = Math.min(wordsA.length, wordsB.length, maxCheck);
  for (let len = maxLen; len >= 1; len--) {
    let match = true;
    for (let i = 0; i < len; i++) {
      const a = normalizeWordForComparison(wordsA[wordsA.length - len + i]);
      const b = normalizeWordForComparison(wordsB[i]);
      if (a !== b) {
        match = false;
        break;
      }
    }
    if (match) {
      return len;
    }
  }
  return 0;
}

/**
 * Merges uncommitted speech across recognition restarts, final transcripts, and interim transcripts
 * without duplicating words and preserving meaningful trailing punctuation.
 *
 * @param {string} prefix - Accumulated final text from previous sessions of current uncommitted turn
 * @param {string} currentFinal - Final recognized text in current active session
 * @param {string} currentInterim - Transient interim recognized text in current active session
 * @returns {string} Clean, unified transcript string
 */
export function mergeSessionTranscripts(prefix = "", currentFinal = "", currentInterim = "") {
  const cleanPrefix = (prefix || "").trim();
  const cleanFinal = (currentFinal || "").trim();
  const cleanInterim = (currentInterim || "").trim();

  let committedBase = cleanPrefix;

  if (cleanFinal) {
    if (!committedBase) {
      committedBase = cleanFinal;
    } else {
      const prefixWords = committedBase.split(/\s+/);
      const finalWords = cleanFinal.split(/\s+/);
      const overlapCount = findWordOverlap(prefixWords, finalWords);

      if (overlapCount > 0) {
        const remainingFinal = finalWords.slice(overlapCount).join(" ");
        committedBase = remainingFinal ? `${committedBase} ${remainingFinal}` : committedBase;
      } else {
        committedBase = `${committedBase} ${cleanFinal}`;
      }
    }
  }

  if (!cleanInterim) {
    return committedBase;
  }

  if (!committedBase) {
    return cleanInterim;
  }

  const baseWords = committedBase.split(/\s+/);
  const interimWords = cleanInterim.split(/\s+/);
  const overlapWithInterim = findWordOverlap(baseWords, interimWords);

  if (overlapWithInterim > 0) {
    const remainingInterim = interimWords.slice(overlapWithInterim).join(" ");
    return remainingInterim ? `${committedBase} ${remainingInterim}` : committedBase;
  }

  return `${committedBase} ${cleanInterim}`;
}

/**
 * Inspects whether a transcript ends on an incomplete thought (trailing connector or preposition).
 *
 * @param {string} text - Spoken transcript
 * @returns {boolean} True if the sentence appears incomplete
 */
export function isThoughtIncomplete(text) {
  if (!text || typeof text !== "string") return false;
  const words = text
    .trim()
    .split(/\s+/)
    .map(normalizeWordForComparison)
    .filter(Boolean);
  if (!words.length) return false;
  const lastWord = words[words.length - 1];
  return INCOMPLETE_CONNECTORS.has(lastWord);
}

/**
 * Calculates the silence commit debounce duration.
 * Normalizes silence threshold so that:
 * 1. Pauses within sentences (e.g., breathing, brief thought) do NOT cut off speech prematurely.
 * 2. Incomplete thoughts receive an extra patience buffer (+400ms).
 * 3. Terminal punctuation (. ? !) receives a slightly snappier commit without premature cutoff (~85% of base, min 750ms).
 * 4. Never drops below 700ms (eliminates premature cutoff).
 *
 * @param {string} text - Current recognized transcript
 * @param {number} [baseSilenceMs=1500] - Configured silence preset (e.g. Snappy 900ms, Balanced 1500ms, Patient 2000ms)
 * @returns {number} Effective commit debounce in milliseconds
 */
export function getEffectiveSilenceDelay(text, baseSilenceMs = 1500) {
  const safeBase = Math.max(700, Number(baseSilenceMs) || 1500);
  const clean = (text || "").trim();

  if (!clean) {
    return safeBase;
  }

  // Trailing connector or incomplete thought: add extra patience so speaker can finish thought
  if (isThoughtIncomplete(clean)) {
    return safeBase + 400;
  }

  // Sentence-ending punctuation: commit cleanly at ~85% of base threshold (min 750ms)
  if (/[.?!]$/.test(clean)) {
    return Math.max(750, Math.round(safeBase * 0.85));
  }

  return safeBase;
}

/**
 * Removes immediate consecutive duplicate words caused by Web Speech API interim stutters (e.g. "I I", "a a").
 * Preserves intentional repeated words (e.g. "very very", "haan haan", "no no", "bye bye").
 *
 * @param {string} text - Merged text
 * @returns {string} Text with recognizer stutters collapsed while preserving legitimate emphasis
 */
export function cleanStutterRepetitions(text) {
  if (!text || typeof text !== "string") return "";
  const words = text.trim().split(/\s+/).filter(Boolean);
  const deduplicated = [];

  for (let i = 0; i < words.length; i++) {
    const curr = words[i];
    const prev = deduplicated[deduplicated.length - 1];

    if (prev) {
      const normCurr = normalizeWordForComparison(curr);
      const normPrev = normalizeWordForComparison(prev);

      if (normCurr === normPrev) {
        // If this word is intentionally repeated for emphasis (e.g. "very very", "haan haan", "no no")
        if (LEGITIMATE_REPEATED_WORDS.has(normCurr)) {
          // Allow up to 2 consecutive occurrences; suppress 3rd+ runaway repeats
          const prevPrev = deduplicated[deduplicated.length - 2];
          if (prevPrev && normalizeWordForComparison(prevPrev) === normCurr) {
            continue; // Skip 3rd or more
          }
          deduplicated.push(curr);
          continue;
        }

        // Accidental interim stutter: collapse 1-4 character duplicates (e.g. "I I", "the the", "a a")
        if (normCurr.length <= 4) {
          continue;
        }
      }
    }
    deduplicated.push(curr);
  }
  return deduplicated.join(" ");
}

/**
 * High-level speech merger: combines prefix, final, and interim with boundary overlap deduplication
 * and removes speech-recognizer stutter duplications while preserving legitimate repetitions.
 */
export function mergeSpeechTranscripts(prefix = "", currentFinal = "", currentInterim = "") {
  const merged = mergeSessionTranscripts(prefix, currentFinal, currentInterim);
  return cleanStutterRepetitions(merged);
}

/**
 * Checks if the text ends on an open conjunction, preposition, or connector indicating mid-thought.
 */
export function hasContinuingThought(text) {
  return isThoughtIncomplete(text);
}

/**
 * Resolves the default speech recognition language.
 * Defaults to en-IN when appropriate for users in India or using Indian English,
 * while supporting en-US, en-GB, and hi-IN.
 */
export function getDefaultSpeechLanguage(navLang) {
  if (typeof navLang === "string") {
    return getInitialSpeechLanguage(navLang);
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    let timeZone = "";
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch {
      // ignore
    }
    const navLower = (navigator.language || "").toLowerCase();
    const isIndia = navLower.includes("in") || timeZone.includes("Calcutta") || timeZone.includes("Kolkata");
    if (navLower.startsWith("hi")) return "hi-IN";
    if (navLower.startsWith("en-gb")) return "en-GB";
    if (navLower.startsWith("en-us") && !isIndia) return "en-US";
    if (isIndia || navLower.startsWith("en")) return "en-IN";
    return getInitialSpeechLanguage(navigator.language);
  }
  return "en-IN";
}

/**
 * Acoustic echo guard: checks if recognized text is an echo of the AI companion's current speech.
 * Supports string or array of recent assistant sentences, with robust contraction/punctuation normalization.
 *
 * @param {string} recognizedText - Text heard from microphone
 * @param {string|string[]} currentAiSpeech - Assistant utterance or recent sentences
 * @returns {boolean} True if the heard text is an acoustic echo of the companion
 */
export function isEchoOfAiSpeech(recognizedText, currentAiSpeech) {
  if (!recognizedText || !currentAiSpeech) return false;

  if (Array.isArray(currentAiSpeech)) {
    return currentAiSpeech.some((sentence) => isEchoOfAiSpeech(recognizedText, sentence));
  }

  if (typeof currentAiSpeech !== "string") return false;

  const normalizeForEcho = (str) =>
    (str || "")
      .toLowerCase()
      .replace(/[’']/g, "")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

  const cleanRecog = normalizeForEcho(recognizedText);
  const cleanAi = normalizeForEcho(currentAiSpeech);

  if (!cleanRecog || !cleanAi) return false;

  // 1. Direct substring match (e.g. "once again" in "let me explain once again")
  if (cleanAi.includes(cleanRecog)) return true;

  // 2. High word overlap match
  const recogWords = cleanRecog.split(/\s+/).filter((w) => w.length > 1);
  if (recogWords.length === 0) return false;

  const aiWordSet = new Set(cleanAi.split(/\s+/));
  const matchedCount = recogWords.filter((w) => aiWordSet.has(w)).length;
  const matchRatio = matchedCount / recogWords.length;

  // If 2 or more significant words are heard, a 60% match against the AI's current text indicates speaker bleed
  if (recogWords.length >= 2 && matchRatio >= 0.6) return true;

  // Single word echoes only match if word is at least 4 characters long and explicitly in the AI text
  if (recogWords.length === 1 && recogWords[0].length >= 4 && aiWordSet.has(recogWords[0])) {
    return true;
  }

  return matchRatio >= 0.7;
}

/**
 * Detects whether an audio input device label indicates a Bluetooth headset or wireless mic.
 */
export function isBluetoothDeviceLabel(label = "") {
  if (!label || typeof label !== "string") return false;
  return /bluetooth|hands-free|headset|airpods|buds|wireless|wh-1000|wf-1000|freebuds|galaxy buds|pixel buds|headphone|earphone/i.test(label);
}

/**
 * Common Hinglish markers for detecting Indian English / Hinglish speech.
 */
export const HINGLISH_MARKERS = new Set([
  "kya", "hai", "hain", "ho", "main", "hum", "aap", "tum", "theek", "accha", "achha",
  "bohot", "bahut", "kaise", "samajh", "tension", "karna", "raha", "rahi", "rahe",
  "hoga", "hogi", "nahi", "yaar", "bhai", "karo", "bolo", "suno", "baat", "din",
  "kaam", "chahiye", "lagta", "sakte", "sakta", "kuch", "sab", "yeh", "woh", "ab",
  "mat", "pe", "se", "aur", "lekin", "kyunki"
]);

/**
 * Detects the language family and locale for spoken text:
 * - 'hi-IN' if it contains Devanagari script
 * - 'en-IN' if it contains Hinglish Latin words or Indian English phrasing
 * - 'en-US' for general English
 */
export function detectTextLanguage(text = "", defaultLang = "en-IN") {
  if (!text || typeof text !== "string") return defaultLang;
  // 1. Devanagari script check
  if (/[\u0900-\u097F]/.test(text)) {
    return "hi-IN";
  }
  // 2. Hinglish marker check
  const words = text.toLowerCase().replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter(Boolean);
  let hinglishCount = 0;
  for (const w of words) {
    if (HINGLISH_MARKERS.has(w)) {
      hinglishCount++;
    }
  }
  if (hinglishCount >= 1 || (words.length > 0 && hinglishCount / words.length >= 0.15)) {
    return "en-IN";
  }
  return defaultLang;
}

/**
 * Splits text into sentence units preserving language detection for sentence-level voice routing.
 */
export function splitSentencesForSpeech(text = "", defaultLang = "en-IN") {
  if (!text || typeof text !== "string") return [];
  const clean = text.replace(/[*_#`~•]/g, "").trim();
  if (!clean) return [];

  // Split on sentence terminators (. ! ? | ।)
  const rawSentences = clean.match(/[^.!?।|]+[.!?।|]+|[^.!?।|]+$/g) || [clean];
  return rawSentences
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((sentence) => ({
      text: sentence,
      lang: detectTextLanguage(sentence, defaultLang),
    }));
}

/**
 * Resolves the primary response language across all sentences for turn-level voice consistency.
 */
export function resolveTurnLanguage(text = "", defaultLang = "en-IN") {
  if (!text || typeof text !== "string") return defaultLang;
  if (/[\u0900-\u097F]/.test(text)) return "hi-IN";

  const words = text.toLowerCase().replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter(Boolean);
  let hinglishCount = 0;
  for (const w of words) {
    if (HINGLISH_MARKERS.has(w)) hinglishCount++;
  }
  if (hinglishCount >= 1 || (words.length > 0 && hinglishCount / words.length >= 0.12)) {
    return "en-IN";
  }
  return defaultLang;
}

/**
 * Prebuilt AI Companion Voice Catalog
 */
export const DEFAULT_VOICE_SETTINGS = {
  voiceGender: "female",
  geminiVoice: "Kore", // Preserved default until user changes
  speakingStyle: "natural",
  englishAccent: "auto",
  speechSpeed: 1.0,
};

export const COMPANION_VOICE_CATALOG = [
  {
    id: "Aoede",
    name: "Aoede",
    gender: "female",
    style: "warm",
    title: "Aoede — Warm & Natural",
    description: "Empathetic, breezy, and conversational female tone.",
    samplePhrase: "Hello! I am your EmoSense companion. I'm here to listen, support, and reflect with you anytime.",
    hindiSamplePhrase: "नमस्ते! मैं आपकी इमोसेंस साथी हूँ। मैं हमेशा आपके साथ हूँ।",
  },
  {
    id: "Kore",
    name: "Kore",
    gender: "female",
    style: "professional",
    title: "Kore — Clear & Focused",
    description: "Articulate, firm, and composed female tone.",
    samplePhrase: "Welcome to EmoSense. Let's take a moment to reflect on your day and focus on your emotional wellness.",
    hindiSamplePhrase: "इमोसेंस में आपका स्वागत है। चलिए आपके दिन पर विचार करते हैं।",
  },
  {
    id: "Puck",
    name: "Puck",
    gender: "male",
    style: "natural",
    title: "Puck — Friendly & Upbeat",
    description: "Approachable, lively, and engaging male tone.",
    samplePhrase: "Hey there! Great to catch up with you today. What's on your mind?",
    hindiSamplePhrase: "नमस्ते दोस्त! आज आपसे बात करके बहुत अच्छा लगा। आपके मन में क्या चल रहा है?",
  },
  {
    id: "Charon",
    name: "Charon",
    gender: "male",
    style: "professional",
    title: "Charon — Calm & Reassuring",
    description: "Deep, composed, and soothing male tone.",
    samplePhrase: "Take a deep breath. You are in a safe, unhurried space to talk through whatever you're experiencing.",
    hindiSamplePhrase: "एक गहरी सांस लीजिए। आप एक शांत और सुरक्षित जगह पर हैं।",
  },
];

/**
 * Detects whether a browser SpeechSynthesisVoice represents a male or female persona.
 */
export function detectVoiceGender(voice) {
  if (!voice) return "neutral";
  const name = (voice.name || "").toLowerCase();

  // Female indicators
  const femalePatterns = [
    /\b(female|woman|girl)\b/i,
    /\b(zira|heera|neerja|kalpana|swara|veena|hazel|susan|jenny|aria|michelle|ava|samantha|victoria|libby|sonia|mia|ananya|kore|aoede)\b/i,
  ];
  if (femalePatterns.some((p) => p.test(name))) return "female";

  // Male indicators
  const malePatterns = [
    /\b(male|man|boy)\b/i,
    /\b(david|mark|ravi|hemant|george|prabhat|guy|roger|christopher|eric|oliver|ryan|alfie|madhur|puck|charon|fenrir)\b/i,
  ];
  if (malePatterns.some((p) => p.test(name))) return "male";

  return "neutral";
}

/**
 * Prepares and sanitizes text for optimal pronunciation before speech synthesis:
 * - Strips code blocks, markdown tags, backticks, emojis, and brackets
 * - Replaces long dashes and ellipses with natural breath commas
 * - Normalizes Hindi purna viram (।) to natural pauses
 */
export function cleanPronunciationForSpeech(text, targetLang = "en-IN") {
  if (!text || typeof text !== "string") return "";

  let cleaned = text
    // Strip fenced code blocks
    .replace(/```[\s\S]*?```/g, " ")
    // Strip inline code backticks
    .replace(/`([^`]+)`/g, "$1")
    // Strip markdown formatting symbols (bold, italic, strikethrough, headers, bullets)
    .replace(/[*_#~•]/g, " ")
    // Strip parenthetical stage directions or internal status e.g. (laughs), [pause], (smiling)
    .replace(/\s*\([a-zA-Z\s_-]{2,30}\)/gi, " ")
    .replace(/\s*\[[a-zA-Z\s_-]{2,30}\]/gi, " ")
    .replace(/\s*\([^)]*?(?:smil|laugh|sigh|pause|chuckle|nod|giggle|whisper|snicker|crying|breath)[^)]*?\)/gi, " ")
    .replace(/\s*\[[^\]]*?(?:smil|laugh|sigh|pause|chuckle|nod|giggle|whisper|snicker|crying|breath)[^\]]*?\]/gi, " ")
    // Strip common emojis that otherwise cause TTS to speak literal descriptions
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, " ")
    // Convert multiple ellipses or long dashes into soft breath pauses
    .replace(/\.{3,}/g, ", ")
    .replace(/[—–-]{2,}/g, ", ")
    // Convert Hindi purna viram to standard period pause
    .replace(/।/g, ". ")
    // Clean up extra spaces before punctuation
    .replace(/\s+([.,!?;:])/g, "$1")
    // Collapse excess spaces and newlines
    .replace(/\s+/g, " ")
    .trim();

  // Ensure trailing punctuation for natural cadence
  if (cleaned.length > 0 && !/[.!?]$/.test(cleaned)) {
    cleaned += ".";
  }

  return cleaned;
}

/**
 * Selects the best browser voice for a target language, gender, and accent from available SpeechSynthesis voices.
 * Fully backwards-compatible with `selectBestBrowserVoice(voices, targetLang)`.
 */
export function selectBestBrowserVoice(voices = [], options = "en-IN") {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  // Support both legacy signature: selectBestBrowserVoice(voices, "en-IN")
  // and options signature: selectBestBrowserVoice(voices, { targetLang, gender, accent })
  const opts = typeof options === "string" ? { targetLang: options } : options || {};
  const targetLang = (opts.targetLang || "en-IN").toLowerCase();
  const desiredGender = (opts.gender || "female").toLowerCase(); // "female" | "male"
  const desiredAccent = (opts.accent || "auto").toLowerCase(); // "auto" | "en-in" | "en-us" | "en-gb"

  const isHindi = targetLang.startsWith("hi");

  // 1. Filter candidate voices by requested language / accent
  let langVoices = [];
  if (isHindi) {
    langVoices = voices.filter(
      (v) =>
        (v.lang && (v.lang.toLowerCase().startsWith("hi") || v.lang.toLowerCase() === "hi-in")) ||
        /hindi|swara|kalpana|hemant/i.test(v.name || "")
    );
    // Graceful routing: If no native Hindi voice installed on this OS,
    // match Indian English (en-IN) voices (e.g. Heera/Ravi) that naturally handle South Asian phonemes.
    // NEVER fall back to US/UK English voices which butcher Hindi/Hinglish words.
    if (langVoices.length === 0) {
      langVoices = voices.filter(
        (v) =>
          (v.lang && (v.lang.toLowerCase() === "en-in" || v.lang.toLowerCase() === "en_in")) ||
          /india|neerja|heera|ravi|veena|prabhat/i.test(v.name || "")
      );
    }
  } else {
    // English language evaluation
    if (desiredAccent === "en-us") {
      langVoices = voices.filter(
        (v) => v.lang && (v.lang.toLowerCase() === "en-us" || v.lang.toLowerCase() === "en_us")
      );
    } else if (desiredAccent === "en-gb") {
      langVoices = voices.filter(
        (v) => v.lang && (v.lang.toLowerCase() === "en-gb" || v.lang.toLowerCase() === "en_gb")
      );
    } else if (desiredAccent === "en-in" || targetLang === "en-in" || targetLang.includes("india")) {
      langVoices = voices.filter(
        (v) =>
          (v.lang && (v.lang.toLowerCase() === "en-in" || v.lang.toLowerCase() === "en_in")) ||
          /india|neerja|heera|ravi|veena|prabhat/i.test(v.name || "")
      );
    }

    // If specific accent didn't match or accent is 'auto', use targetLang guidance
    if (langVoices.length === 0) {
      if (targetLang.includes("-in") || targetLang.startsWith("hi")) {
        langVoices = voices.filter(
          (v) =>
            (v.lang && (v.lang.toLowerCase() === "en-in" || v.lang.toLowerCase() === "en_in")) ||
            /india|neerja|heera|ravi|veena|prabhat/i.test(v.name || "")
        );
      }
      if (langVoices.length === 0) {
        langVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
      }
    }
  }

  // 2. Fallback pool if no specific language match found
  const candidatePool = langVoices.length > 0 ? langVoices : voices;

  // 3. Match desired gender in candidate pool
  const genderMatched = candidatePool.filter((v) => detectVoiceGender(v) === desiredGender);
  if (genderMatched.length > 0) {
    return genderMatched[0];
  }

  // 4. If exact gender is not in language pool, return first voice from language pool
  if (langVoices.length > 0) {
    return langVoices[0];
  }

  // 5. Ultimate fallback
  return voices.find((v) => v.default) || voices[0] || null;
}

/**
 * Safely resolves device fallback when a chosen device disappears.
 */
export function findFallbackDevice(availableDevices = [], targetDeviceId = "") {
  if (!Array.isArray(availableDevices) || availableDevices.length === 0) {
    return { device: null, isFallback: false };
  }
  if (targetDeviceId && targetDeviceId !== "default") {
    const match = availableDevices.find((d) => d.deviceId === targetDeviceId);
    if (match) {
      return { device: match, isFallback: false };
    }
    // Device was selected but is now missing (e.g. Bluetooth headset powered off)
    const defaultDev = availableDevices.find((d) => d.deviceId === "default") || availableDevices[0];
    return { device: defaultDev, isFallback: true };
  }
  const defaultDev = availableDevices.find((d) => d.deviceId === "default") || availableDevices[0];
  return { device: defaultDev, isFallback: false };
}

/**
 * Detects the best supported browser recording MIME type for MediaRecorder.
 */
export function getSupportedAudioMimeType(isTypeSupportedFn) {
  const checkFn =
    isTypeSupportedFn ||
    (typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    typeof window.MediaRecorder.isTypeSupported === "function"
      ? (type) => window.MediaRecorder.isTypeSupported(type)
      : null);

  if (!checkFn) return "";

  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];

  for (const mime of candidates) {
    if (checkFn(mime)) return mime;
  }
  return "";
}

/**
 * Validates audio payload size and format before WebSocket transmission or backend handling.
 */
export function validateAudioPayload(audioBase64, mimeType = "audio/webm", maxSizeBytes = 5 * 1024 * 1024) {
  if (!audioBase64 || typeof audioBase64 !== "string") {
    return { isValid: false, valid: false, error: "Audio payload is missing or empty" };
  }
  // Base64 is ~4/3 larger than binary
  const approximateBinarySize = Math.round((audioBase64.length * 3) / 4);
  if (approximateBinarySize > maxSizeBytes) {
    return {
      isValid: false,
      valid: false,
      error: `Audio payload exceeds maximum allowed size (${Math.round(maxSizeBytes / (1024 * 1024))}MB)`,
    };
  }
  if (approximateBinarySize < 800) {
    return { isValid: false, valid: false, error: "Audio recording is too short or empty" };
  }
  const cleanMime = (mimeType || "").toLowerCase();
  if (!/audio\/(webm|wav|ogg|mp4|aac|x-m4a)/.test(cleanMime)) {
    return { isValid: false, valid: false, error: "Unsupported audio MIME type" };
  }
  return { isValid: true, valid: true, sizeBytes: approximateBinarySize };
}

/**
 * Sanitizes response text for natural, human-like spoken speech synthesis:
 * - Strips all markdown symbols (* _ # ` ~ • > [ ] ( ) { } |)
 * - Removes bracketed actions/notes (e.g. "[laughs]", "(sighs)")
 * - Normalizes ellipses and dashes to natural pause commas
 * - Cleans multiple whitespace and newlines
 */
export function sanitizeSpeechText(text = "") {
  if (!text || typeof text !== "string") return "";
  return text
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[*_#`~•>|]/g, "")
    .replace(/\.{2,}/g, ", ")
    .replace(/--+/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Calculates separate durations for the 6 distinct voice companion turn stages:
 * 1. User speech finalized (clientSentAt / tSpeechFinalized)
 * 2. Speech transcription completed (tTranscriptionDone)
 * 3. AI response text received (tTextReceived)
 * 4. TTS request started (tTtsStart)
 * 5. First audio became playable (tAudioPlayable)
 * 6. First audio actually started playing (tAudioPlayStart)
 */
export function calculateStageLatencies(metrics = {}) {
  const {
    tSpeechFinalized,
    tTranscriptionDone,
    tTextReceived,
    tTtsStart,
    tAudioPlayable,
    tAudioPlayStart,
    wsNetworkMs,
    aiGenMs,
    ttsGenMs,
    audioPlayDelayMs,
    totalTurnaroundMs,
  } = metrics;

  return {
    stage1SpeechToTranscribedMs:
      tTranscriptionDone && tSpeechFinalized
        ? Math.max(0, Math.round(tTranscriptionDone - tSpeechFinalized))
        : (wsNetworkMs || 0),
    stage2TranscribedToTextReceivedMs:
      tTextReceived && tTranscriptionDone
        ? Math.max(0, Math.round(tTextReceived - tTranscriptionDone))
        : (aiGenMs || 0),
    stage3TextReceivedToTtsStartMs:
      tTtsStart && tTextReceived
        ? Math.max(0, Math.round(tTtsStart - tTextReceived))
        : 0,
    stage4TtsStartToAudioPlayableMs:
      tAudioPlayable && tTtsStart
        ? Math.max(0, Math.round(tAudioPlayable - tTtsStart))
        : (ttsGenMs || 0),
    stage5AudioPlayableToPlayStartMs:
      tAudioPlayStart && tAudioPlayable
        ? Math.max(0, Math.round(tAudioPlayStart - tAudioPlayable))
        : (audioPlayDelayMs || 0),
    totalTurnaroundMs:
      totalTurnaroundMs ||
      (tAudioPlayStart && tSpeechFinalized
        ? Math.max(0, Math.round(tAudioPlayStart - tSpeechFinalized))
        : null),
  };
}

