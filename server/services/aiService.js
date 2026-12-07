// EmoSense AI — Core Text Analysis & AI Assistant Service
// Provides privacy-conscious, non-diagnostic emotional observations and wellness recommendations.
// Supports optional Gemini/OpenAI API keys on the server, with an intelligent built-in
// emotional wellness engine for guaranteed zero-dependency local development and fallback.
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

export const CLINICAL_DISCLAIMER =
  "EmoSense AI provides emotional wellness observations for self-reflection and personal tracking only. It is not a clinical assessment, medical diagnosis, or substitute for professional psychiatric or psychological care. If you are experiencing acute distress or a mental health crisis, please consult a qualified healthcare professional or emergency services.";

// Currently active vision-capable Google Gemini models
export const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
export const GEMINI_CANDIDATE_MODELS = Array.from(
  new Set([DEFAULT_GEMINI_MODEL, "gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3.1-flash"])
);

/**
 * Safely extracts JSON from model text responses, including markdown fenced code blocks.
 */
export function extractJson(text) {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // Fall through
      }
    }
  }
  return null;
}

export const CRISIS_RESOURCES = {
  nationalLifeline: "988 (Suicide & Crisis Lifeline - Call or Text 24/7, Free, Confidential)",
  crisisTextLine: "Text HOME to 741741 (Crisis Text Line)",
  trevorProject: "1-866-488-7386 or Text START to 678-678 (The Trevor Project - LGBTQ Youth)",
  international: "Befrienders Worldwide: https://www.befrienders.org | Find A Helpline: https://findahelpline.com",
};

/**
 * Detects immediate expressions of crisis, self-harm, or suicidal intent.
 */
export function detectCrisisIntent(text) {
  if (!text || typeof text !== "string") return false;
  const lower = text.toLowerCase();
  const crisisPatterns = [
    /\b(kill|end)\s+(my\s+self|myself|my\s+life)\b/,
    /\bwant\s+to\s+die\b/,
    /\bsuicid(e|al)\b/,
    /\bharm(ing)?\s+(my\s+self|myself)\b/,
    /\bcutting\s+myself\b/,
    /\bdon'?t\s+want\s+to\s+(live|wake\s+up|be\s+here)\s+anymore\b/,
    /\brather\s+be\s+dead\b/,
    /\bbetter\s+off\s+dead\b/,
  ];
  return crisisPatterns.some((pattern) => pattern.test(lower));
}

/**
 * Standard 5 guided emotional assessment topics and default fallback prompts.
 */
export const GUIDED_ASSESSMENT_TOPICS = [
  {
    step: 1,
    topicKey: "recent_mood",
    title: "Recent Mood & Feelings",
    defaultQuestion:
      "To begin our check-in, how have you been feeling emotionally over the past few days? What words or feelings best capture your mood lately?",
  },
  {
    step: 2,
    topicKey: "stress_sources",
    title: "Stress Intensity & Sources",
    defaultQuestion:
      "Thank you for sharing that with me. On a day-to-day level, what has been creating the most pressure, worry, or emotional weight for you recently?",
  },
  {
    step: 3,
    topicKey: "sleep_and_energy",
    title: "Sleep, Energy & Daily Routine",
    defaultQuestion:
      "How has your sleep and overall physical energy been feeling? Have you noticed any changes in your rest, fatigue, or daily routine?",
  },
  {
    step: 4,
    topicKey: "life_pressures",
    title: "Life, Work & Relationship Pressures",
    defaultQuestion:
      "Looking at your everyday commitments—such as work, studies, home life, or relationships—is there a specific area that feels especially demanding or draining right now?",
  },
  {
    step: 5,
    topicKey: "coping_and_support",
    title: "Coping Strategies & Support",
    defaultQuestion:
      "When things feel heavy or stressful, what usually brings you a sense of comfort or relief? And what kind of care, support, or space would feel most helpful for you right now?",
  },
];

/**
 * Categorizes Google Gemini API failures into distinct sanitized categories:
 * - missing_api_key
 * - invalid_api_key
 * - api_quota_billing
 * - unsupported_model
 * - malformed_request
 * - network_error
 * - service_unavailable
 */
export function categorizeGeminiError(statusCode, errorData, err) {
  if (err && (err.name === "TypeError" || err.code === "ENOTFOUND" || err.code === "ECONNREFUSED" || err.message?.includes("fetch failed"))) {
    return {
      category: "network_error",
      code: "NETWORK_ERROR",
      status: 503,
      message: "Network connection error communicating with Google Gemini API.",
    };
  }

  const status = errorData?.status || "";
  const rawMsg = errorData?.message || err?.message || "";
  const httpCode = statusCode || errorData?.code || 500;

  // 1. Invalid API Key
  if (
    (httpCode === 400 && (status === "INVALID_ARGUMENT" && (rawMsg.includes("API key not valid") || rawMsg.includes("API_KEY_INVALID")))) ||
    (httpCode === 403 && (status === "PERMISSION_DENIED" && (rawMsg.includes("API key not valid") || rawMsg.includes("API_KEY_INVALID") || rawMsg.includes("not enabled"))))
  ) {
    return {
      category: "invalid_api_key",
      code: "INVALID_API_KEY",
      status: 401,
      message: "The configured GEMINI_API_KEY is invalid, revoked, or expired. Please verify your Google AI Studio credentials.",
    };
  }

  // 2. Quota / Billing limit
  if (
    httpCode === 429 ||
    status === "RESOURCE_EXHAUSTED" ||
    rawMsg.toLowerCase().includes("quota") ||
    rawMsg.toLowerCase().includes("rate limit") ||
    rawMsg.toLowerCase().includes("billing")
  ) {
    return {
      category: "api_quota_billing",
      code: "QUOTA_EXCEEDED",
      status: 429,
      message: "Gemini API rate limit or billing quota exceeded. Please check your Google AI Studio plan and usage tier.",
    };
  }

  // 3. Unsupported model
  if (
    httpCode === 404 ||
    status === "NOT_FOUND" ||
    rawMsg.includes("is not found") ||
    rawMsg.includes("no longer available")
  ) {
    return {
      category: "unsupported_model",
      code: "UNSUPPORTED_MODEL",
      status: 422,
      message: `The configured Gemini model is unsupported or sunset: ${rawMsg}`,
    };
  }

  // 4. Malformed request
  if (httpCode === 400 || status === "INVALID_ARGUMENT") {
    return {
      category: "malformed_request",
      code: "MALFORMED_REQUEST",
      status: 400,
      message: `Malformed request to Gemini API: ${rawMsg}`,
    };
  }

  // 5. Temporary high demand (503)
  if (httpCode === 503 || status === "UNAVAILABLE") {
    return {
      category: "service_unavailable",
      code: "PROVIDER_UNAVAILABLE",
      status: 503,
      message: "Google Gemini API is temporarily experiencing high demand. Please retry in a few moments.",
    };
  }

  // Default provider error
  return {
    category: "provider_error",
    code: "PROVIDER_ERROR",
    status: httpCode >= 400 && httpCode < 600 ? httpCode : 502,
    message: `Gemini API error (${status || httpCode}): ${rawMsg}`,
  };
}

// Emotion lexicon keywords with weighted valence and arousal
const EMOTION_LEXICON = {
  happy: {
    keywords: [
      "happy", "joy", "great", "glad", "excited", "wonderful", "delighted", "cheerful",
      "optimistic", "blessed", "grateful", "fantastic", "amazing", "good", "proud",
      "content", "pleased", "smiling", "laughing", "thriving", "positive", "love"
    ],
    stressRange: [1, 3],
    moodScoreRange: [8, 10],
  },
  calm: {
    keywords: [
      "calm", "peace", "peaceful", "relaxed", "serene", "tranquil", "balanced", "centered",
      "grounded", "meditative", "quiet", "steady", "composed", "rested", "soothing",
      "clear", "still", "ease", "comfortable"
    ],
    stressRange: [1, 3],
    moodScoreRange: [7, 9],
  },
  neutral: {
    keywords: [
      "okay", "fine", "neutral", "normal", "average", "alright", "routine", "ordinary",
      "fair", "standard", "moderate", "so-so", "regular"
    ],
    stressRange: [3, 5],
    moodScoreRange: [5, 6],
  },
  anxious: {
    keywords: [
      "anxious", "worry", "worried", "nervous", "fear", "panic", "dread", "uneasy",
      "overwhelmed", "restless", "on edge", "jittery", "scared", "hesitant", "frightened",
      "overthinking", "uncertain", "apprehensive", "paralyzed", "hyperventilating"
    ],
    stressRange: [6, 9],
    moodScoreRange: [3, 5],
  },
  sad: {
    keywords: [
      "sad", "unhappy", "depressed", "down", "gloomy", "heartbroken", "lonely", "hopeless",
      "crying", "miserable", "sorrow", "grief", "empty", "drained", "disappointed",
      "exhausted", "numb", "melancholy", "weeping", "blue"
    ],
    stressRange: [5, 8],
    moodScoreRange: [2, 4],
  },
  stressed: {
    keywords: [
      "stressed", "burnout", "busy", "pressure", "overload", "exhausted", "hectic",
      "frustrated", "swamped", "stretched", "demanding", "deadline", "fatigue",
      "running on empty", "too much", "collapsed", "burnt out", "suffocating"
    ],
    stressRange: [7, 10],
    moodScoreRange: [2, 4],
  },
  angry: {
    keywords: [
      "angry", "mad", "furious", "irritated", "annoyed", "enraged", "pissed", "bitter",
      "resentful", "hostile", "outraged", "agitated", "provoked", "infuriated", "fuming"
    ],
    stressRange: [7, 10],
    moodScoreRange: [1, 3],
  },
};

// Cautious, non-clinical wellness recommendations tailored to detected emotional states
const WELLNESS_RECOMMENDATIONS = {
  happy: [
    "Reflect on what brought you joy today and write down 2-3 highlights in your journal.",
    "Share your positive energy with a friend, family member, or colleague.",
    "Engage in an activity that nurtures your creative side or hobbies.",
  ],
  calm: [
    "Anchor this feeling with a brief 5-minute gratitude or mindful breathing pause.",
    "Maintain this grounded rhythm by setting realistic boundaries for the rest of your day.",
    "Enjoy a mindful walk or quiet moment in natural light.",
  ],
  neutral: [
    "Check in gently with your body: take a glass of water and stretch for 2 minutes.",
    "Ask yourself what small, pleasant thing could brighten your afternoon.",
    "Notice if any underlying tension is present without judgment.",
  ],
  anxious: [
    "Try the 4-7-8 breathing exercise: inhale for 4 seconds, hold for 7, exhale slowly for 8.",
    "Ground yourself using the 5-4-3-2-1 sensory technique (name 5 things you see, 4 you feel, etc.).",
    "Jot down your worries on paper to externalize them, then identify what is within your direct control.",
    "Limit caffeine and consider stepping outside for gentle fresh air.",
  ],
  sad: [
    "Allow yourself to feel without self-criticism; your emotions are valid.",
    "Wrap yourself in comfort: listen to comforting music, take a warm shower, or sip warm tea.",
    "Consider reaching out to a trusted confidant or friend for a gentle connection.",
    "If feelings of persistent sadness endure, consider consulting a supportive counselor.",
  ],
  stressed: [
    "Take an immediate 5-minute micro-break away from screens and work materials.",
    "Break down your current to-do list into a single next physical action, setting other items aside.",
    "Practice progressive muscle relaxation: gently tense and release shoulder and jaw muscles.",
    "Prioritize getting 7-8 hours of sleep tonight and avoid working late into the evening.",
  ],
  angry: [
    "Pause before responding: take 10 slow, deep belly breaths to let the physiological surge settle.",
    "Channel the emotional charge into physical movement like a brisk walk or stretching.",
    "Write an uncensored draft of your thoughts in private, then delete or discard it.",
    "Reframe the situation once the initial adrenaline has moderated.",
  ],
};

/**
 * Analyzes text input to evaluate emotional markers, stress level, and sentiment.
 * Safe and deterministic fallback engine.
 */
function localAnalyzeText(text) {
  const normalized = text.toLowerCase();
  const words = normalized.match(/\b[a-z']+\b/g) || [];

  const scores = {
    happy: 0,
    calm: 0,
    neutral: 0.5, // baseline
    anxious: 0,
    sad: 0,
    stressed: 0,
    angry: 0,
  };

  for (const [mood, data] of Object.entries(EMOTION_LEXICON)) {
    for (const kw of data.keywords) {
      if (normalized.includes(kw)) {
        scores[mood] += 2.0;
      }
    }
  }

  // Count matches
  let dominantMood = "neutral";
  let maxScore = scores.neutral;

  for (const [mood, score] of Object.entries(scores)) {
    if (score > maxScore) {
      maxScore = score;
      dominantMood = mood;
    }
  }

  // Determine stress level and mood score
  const moodConfig = EMOTION_LEXICON[dominantMood] || EMOTION_LEXICON.neutral;
  const stressLevel = Math.round((moodConfig.stressRange[0] + moodConfig.stressRange[1]) / 2);
  const moodScore = Math.round((moodConfig.moodScoreRange[0] + moodConfig.moodScoreRange[1]) / 2);

  // Confidence calculation
  const totalScore = Object.values(scores).reduce((a, b) => a + b, 0);
  const rawConfidence = totalScore > 0 ? Math.min(95, Math.round((maxScore / totalScore) * 100) + 20) : 65;
  const confidence = Math.max(50, Math.min(95, rawConfidence));

  // Determine observations
  const observations = [
    `Language patterns indicate an emotional state centered around feeling ${dominantMood}.`,
    stressLevel >= 7
      ? "Elevated tension markers detected in message tone, suggesting current pressure or fatigue."
      : stressLevel <= 3
      ? "Language conveys low physiological arousal and steady emotional regulation."
      : "Tone reflects moderate daily demands with manageable baseline arousal.",
  ];

  if (words.length > 50) {
    observations.push("Reflective, detailed self-expression shows active processing of internal experiences.");
  } else if (words.length < 10) {
    observations.push("Brief, direct expression captures the core immediate feeling.");
  }

  const recommendations = WELLNESS_RECOMMENDATIONS[dominantMood] || WELLNESS_RECOMMENDATIONS.neutral;
  const suggestProfessionalHelp = stressLevel >= 8 || dominantMood === "sad" || dominantMood === "anxious";

  const summary = `Based on your written expression, your dominant emotion appears to be ${dominantMood} with a stress level around ${stressLevel}/10. ${
    stressLevel >= 7
      ? "You may be carrying noticeable pressure today. Gentle self-care and pacing are advised."
      : "Your state appears relatively balanced. Taking intentional restorative pauses will help support your wellness."
  }`;

  return {
    dominant_mood: dominantMood,
    overall_mood: dominantMood,
    stress_level: stressLevel,
    mood_score: moodScore,
    confidence,
    summary,
    observations: observations.join(" "),
    recommendations,
    suggest_professional_help: suggestProfessionalHelp,
    disclaimer: CLINICAL_DISCLAIMER,
  };
}

/**
 * Generates an intelligent, natural conversational response for local fallback.
 * Supports general questions, coding/study/planning tasks, casual chat, and emotional wellness reflections.
 * Returns contextual suggested actions with each response.
 */
/**
 * Generates an intelligent, natural conversational response for local fallback.
 * Follows strict adaptive response length:
 * - Greetings & simple social exchanges: ONE short sentence (e.g. "Hey! 😊 How's your day going?")
 * - Celebrations: short genuine celebration, no lectures
 * - Emotional sharing: brief empathy first, no unsolicited menus
 * - Advice requests: practical guidance with suggestions
 * - Technical & detailed queries: structured answers with code or plans
 * - Memory queries: recalls stored facts or confirms when none are stored
 */
export function localGenerateReply(userMessage, history = [], options = {}) {
  const normalized = (userMessage || "").trim().toLowerCase();
  const analysis = localAnalyzeText(userMessage);
  const mood = analysis.dominant_mood;
  const memories = Array.isArray(options.memories) ? options.memories : [];

  // Detect if user explicitly seeks advice, solutions, action plans, or tips
  const seeksAdvice =
    normalized.includes("what should i do") ||
    normalized.includes("how should i") ||
    normalized.includes("what can i do") ||
    normalized.includes("give me advice") ||
    normalized.includes("give me suggestions") ||
    normalized.includes("any suggestions") ||
    normalized.includes("tips for") ||
    normalized.includes("tips to") ||
    normalized.includes("how to cope") ||
    normalized.includes("help me plan") ||
    normalized.includes("recommend a");

  // 1. Memory query: User asking what EmoSense remembers about their projects, goals, or identity
  const isMemoryQuery =
    normalized.includes("what do you remember") ||
    normalized.includes("what do you know about me") ||
    normalized.includes("what is my project") ||
    normalized.includes("what project") ||
    normalized.includes("what am i building") ||
    normalized.includes("what am i working on") ||
    normalized.includes("what am i learning") ||
    normalized.includes("what am i studying") ||
    normalized.includes("what are my goals") ||
    normalized.includes("do you remember") ||
    normalized.includes("tell me about myself") ||
    normalized.includes("my background") ||
    normalized.includes("kind of pet") ||
    normalized.includes("what pet") ||
    normalized.includes("my pet") ||
    normalized.includes("have a pet");

  if (isMemoryQuery) {
    if (memories.length > 0) {
      const asksPet =
        normalized.includes("pet") ||
        normalized.includes("dog") ||
        normalized.includes("cat");

      if (asksPet) {
        const petMem = memories.find(
          (m) =>
            m.content.toLowerCase().includes("pet") ||
            m.content.toLowerCase().includes("dog") ||
            m.content.toLowerCase().includes("cat")
        );
        if (petMem) {
          return {
            reply: `You mentioned that ${petMem.content}.`,
            detectedMood: "calm",
            detectedStress: 2,
            suggestedActions: [],
          };
        }
        return {
          reply: "I don't have any saved memories about you having a pet yet. If you have one, I'd love to hear about them!",
          detectedMood: "calm",
          detectedStress: 2,
          suggestedActions: [],
        };
      }
      const projectMem = memories.find(
        (m) =>
          m.category === "project" ||
          m.content.toLowerCase().includes("building") ||
          m.content.toLowerCase().includes("working on")
      );
      const goalMem = memories.find(
        (m) =>
          m.category === "goal" ||
          m.category === "learning" ||
          m.content.toLowerCase().includes("learning") ||
          m.content.toLowerCase().includes("studying")
      );

      const asksProject =
        normalized.includes("project") ||
        normalized.includes("building") ||
        normalized.includes("working on");
      const asksLearning =
        normalized.includes("learning") ||
        normalized.includes("studying") ||
        normalized.includes("goal");

      if (asksProject && asksLearning && projectMem && goalMem) {
        const cleanProj = projectMem.content.replace(/^user is (?:building|working on):?\s*/i, "").trim();
        const cleanGoal = goalMem.content.replace(/^user is (?:learning|studying|preparing for):?\s*/i, "").trim();
        return {
          reply: `You're currently building ${cleanProj}, and you're also learning ${cleanGoal}.`,
          detectedMood: "calm",
          detectedStress: 2,
          suggestedActions: [],
        };
      } else if (asksProject && projectMem) {
        const cleanProj = projectMem.content.replace(/^user is (?:building|working on):?\s*/i, "").trim();
        return {
          reply: `You're currently working on building ${cleanProj}.`,
          detectedMood: "calm",
          detectedStress: 2,
          suggestedActions: [],
        };
      } else if (asksLearning && goalMem) {
        const cleanGoal = goalMem.content.replace(/^user is (?:learning|studying|preparing for):?\s*/i, "").trim();
        return {
          reply: `You're currently learning ${cleanGoal}.`,
          detectedMood: "calm",
          detectedStress: 2,
          suggestedActions: [],
        };
      }

      const memoryLines = memories.map((m) => `• ${m.content}`).join("\n");
      return {
        reply: `Here is what I remember from our previous conversations:\n\n${memoryLines}\n\nYou can ask me to forget any of these details anytime, or manage them in your Settings.`,
        detectedMood: "calm",
        detectedStress: 2,
        suggestedActions: [],
      };
    } else {
      return {
        reply: "I don't have any saved personal memories about that yet. As we chat about your projects, study goals, or preferences, I'll remember the key details to personalize future conversations!",
        detectedMood: "calm",
        detectedStress: 2,
        suggestedActions: [],
      };
    }
  }

  // 2. Hindi & Hinglish Greetings & Banter
  if (
    normalized === "namaste" ||
    normalized.startsWith("namaste") ||
    normalized === "namaskar" ||
    normalized.startsWith("namaskar") ||
    normalized === "pranam"
  ) {
    return {
      reply: options.isLiveCall
        ? "Namaste! Kaise hain aap? Aaj aapka din kaisa chal raha hai?"
        : "Namaste! 🙏 Kaise hain aap? Aaj aapka din kaisa chal raha hai?",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [],
    };
  }

  if (
    normalized.includes("kya haal hai") ||
    normalized.includes("kaise ho") ||
    normalized.includes("kya chal raha hai") ||
    normalized.includes("kaisa chal raha hai") ||
    normalized.includes("kaisa hai") ||
    normalized.includes("sab theek")
  ) {
    return {
      reply: "Sab badhiya! Aap batao, aaj kaisa chal raha hai sab kuch?",
      detectedMood: "happy",
      detectedStress: 2,
      suggestedActions: [],
    };
  }

  if (
    normalized === "theek hoon" ||
    normalized === "badhiya hoon" ||
    normalized === "main theek hoon" ||
    normalized.includes("sab theek hai") ||
    normalized.includes("theek chal raha hai")
  ) {
    return {
      reply: "Yeh sunkar bohot accha laga! Aaj kuch khaas ya naya chal raha hai?",
      detectedMood: "happy",
      detectedStress: 2,
      suggestedActions: [],
    };
  }

  // Hindi & Hinglish Emotional Sharing & Venting
  if (
    normalized.includes("stress ho raha") ||
    normalized.includes("tension ho rahi") ||
    normalized.includes("bohot tension") ||
    normalized.includes("bohot pareshan") ||
    normalized.includes("pareshan hoon") ||
    normalized.includes("chinta ho rahi") ||
    normalized.includes("anxiety ho rahi") ||
    normalized.includes("mood kharab hai") ||
    normalized.includes("mood off hai") ||
    normalized.includes("udaas hoon")
  ) {
    return {
      reply: "Main samajh sakta hoon, aisi situations mein pareshani hona bilkul normal hai. Kya baat aapko sabse zyada tension de rahi hai? Main sun raha hoon.",
      detectedMood: "anxious",
      detectedStress: 7,
      suggestedActions: [],
    };
  }

  if (
    normalized.includes("thak gaya hoon") ||
    normalized.includes("thak gayi hoon") ||
    normalized.includes("exhausted hoon") ||
    normalized.includes("neend nahi aa rahi") ||
    normalized.includes("bohot thak")
  ) {
    return {
      reply: "Itna kaam aur stress ke baad thakan hona bilkul laazmi hai. Thoda sa paani piyo aur comfortable hoke rest karo. Aaj kis cheez ne sabse zyada thaka diya?",
      detectedMood: "stressed",
      detectedStress: 6,
      suggestedActions: [],
    };
  }

  // Hindi & Hinglish Teaching & Coaching
  if (
    normalized.includes("loops samjhao") ||
    normalized.includes("loop samjhao") ||
    normalized.includes("python loops kya") ||
    normalized.includes("loops kya hote")
  ) {
    return {
      reply: options.isLiveCall
        ? "Python mein loops kisi code ko baar baar chalane ke liye use hote hain. Jaise for loop jab kisi list par iterate karna ho, aur while loop jab tak koi condition true rahe. Kya aap kisi specific loop ka example dekhna chahte hain?"
        : "Python mein loops kisi code block ko baar baar chalane ke liye use hote hain:\n\n1. **`for` loop**: List ya sequence ke items par iterate karne ke liye.\n2. **`while` loop**: Jab tak koi condition True rahe tab tak chalane ke liye.\n\nKya aap kisi specific loop ka code example dekhna chahte hain?",
      detectedMood: "neutral",
      detectedStress: 2,
      suggestedActions: seeksAdvice ? ["For loop example", "While loop example"] : [],
    };
  }

  if (
    normalized.includes("exam ki tayari") ||
    normalized.includes("exam ki taiyari") ||
    normalized.includes("discipline kaise") ||
    normalized.includes("padhai kaise karun") ||
    normalized.includes("padhai mein mann")
  ) {
    return {
      reply: "Sabse accha tareeqa hai chote aur realistic steps lena. Pehle 25 minute ka ek single focused study slot banao, aur uske baad 5 minute ka break lo. Aapka sabse pehla focus kis topic par hai?",
      detectedMood: "calm",
      detectedStress: 3,
      suggestedActions: seeksAdvice ? ["25-minute Pomodoro routine", "Prioritize tough subjects"] : [],
    };
  }

  // 2. Casual Friend & Social Openers: strictly ONE short sentence
  if (
    normalized.includes("yo buddy") ||
    normalized.startsWith("yo buddy") ||
    normalized.includes("sup buddy") ||
    normalized.includes("what's up") ||
    normalized.includes("whats up") ||
    normalized === "yo" ||
    normalized.startsWith("yo ") ||
    normalized === "sup" ||
    normalized.startsWith("sup ")
  ) {
    return {
      reply: "Yo buddy, what's up? 😊 Good to catch up—what's going on with you today?",
      detectedMood: "happy",
      detectedStress: 1,
      suggestedActions: [],
    };
  }
  if (normalized === "hi" || normalized === "hey") {
    return {
      reply: "Hey! 😊 How's your day going?",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [],
    };
  }
  if (normalized === "hello" || normalized.startsWith("hello ")) {
    return {
      reply: "Hello! 😊 How's your day going?",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [],
    };
  }
  if (normalized.startsWith("good morning")) {
    return {
      reply: "Good morning! 😊 Hope your day is off to a good start.",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [],
    };
  }
  if (normalized.startsWith("good afternoon")) {
    return {
      reply: "Good afternoon! 😊 Hope your day is going well.",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [],
    };
  }
  if (normalized.startsWith("good evening")) {
    return {
      reply: "Good evening! 😊 How has your day been treating you?",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [],
    };
  }

  // 3. Celebrations & Project Completion: short genuine congratulation, no productivity lectures
  if (
    normalized.includes("completed my project") ||
    normalized.includes("finished my project") ||
    normalized.includes("finally completed") ||
    normalized.includes("finally finished")
  ) {
    return {
      reply: "That's awesome! 🎉 You must feel great getting it finished.",
      detectedMood: "happy",
      detectedStress: 2,
      suggestedActions: [],
    };
  }

  // 4. Practical Coach: Goals, Discipline, Motivation, Decisions
  if (
    normalized.includes("stay disciplined") ||
    normalized.includes("help with discipline") ||
    normalized.includes("stay motivated") ||
    normalized.includes("keep me accountable") ||
    normalized.includes("coach me") ||
    normalized.includes("make a decision") ||
    normalized.includes("struggling with discipline") ||
    normalized.includes("struggling with motivation")
  ) {
    return {
      reply: "Let's break this down into something real and achievable today. Discipline isn't about brute willpower; it's about making the first step small enough that resistance drops. What is one specific thing you want to focus on right now, and what's the smallest 15-minute slice we can start with?",
      detectedMood: "neutral",
      detectedStress: 3,
      suggestedActions: [
        "Break the goal into 15-minute blocks",
        "Identify the primary blocker",
        "Set a simple daily trigger",
      ],
    };
  }

  // 5. Patient Teacher: Explaining concepts simply when user is confused
  if (
    normalized.includes("don't understand") ||
    normalized.includes("dont understand") ||
    normalized.includes("more simply") ||
    normalized.includes("explain simply") ||
    normalized.includes("simpler") ||
    normalized.includes("still confused")
  ) {
    return {
      reply: "No worries at all! Let's think of it with a simple analogy: imagine ordering coffee at a cafe. In synchronous code, the barista stops everything and makes the whole line wait until one cup brews. In asynchronous code, they give you a buzzer and take the next person's order while yours brews. When your coffee is ready, your buzzer sounds! Does that picture make it feel clearer?",
      detectedMood: "calm",
      detectedStress: 2,
      suggestedActions: [
        "Tell me about the buzzer (callbacks/promises)",
        "Show a quick code snippet",
      ],
    };
  }

  // 6. Supportive Listener: Emotional Venting without unsolicited advice
  if (
    !seeksAdvice &&
    (normalized.includes("feeling really sad") ||
      normalized.includes("feeling sad") ||
      normalized.includes("feeling down") ||
      normalized.includes("really down") ||
      normalized.includes("feeling overwhelmed") ||
      normalized.includes("exhausted and burned out") ||
      normalized.includes("burned out from work") ||
      normalized.includes("never catch up on rest"))
  ) {
    return {
      reply: "I hear you, and I'm really sorry you're carrying so much right now. I can't know exactly what it feels like for you, but that exhaustion is genuinely heavy to hold. I'm right here with you to listen if you want to let it out.",
      detectedMood: "sad",
      detectedStress: 7,
      suggestedActions: [],
    };
  }

  // 4. Emotional Sharing: brief empathy first, continuing dialogue naturally
  if (normalized.includes("worried about my exams") || normalized.includes("worried about exams")) {
    return {
      reply: "That sounds stressful. Exams can feel overwhelming, especially when there's a lot to prepare. What's been weighing on you the most?",
      detectedMood: "anxious",
      detectedStress: 7,
      suggestedActions: [],
    };
  }

  // 5. Explicit advice requests about exams
  if (
    normalized.includes("what should i do about my exam stress") ||
    normalized.includes("what should i do about exam stress") ||
    normalized.includes("how to deal with exam stress")
  ) {
    return {
      reply: "Start by focusing on what you can control today: pick one topic to revise in a manageable block, take short breaks, and give yourself space to rest. You don't have to solve everything at once.",
      detectedMood: "anxious",
      detectedStress: 6,
      suggestedActions: [
        "Break revision into smaller blocks",
        "Prioritize your most challenging topics",
        "Schedule short, restorative breaks",
      ],
    };
  }

  // 6. Python loops explanation with code examples
  if (
    normalized.includes("python loops") ||
    normalized.includes("python loop") ||
    (normalized.includes("explain") && normalized.includes("loop") && normalized.includes("python"))
  ) {
    if (options.isLiveCall) {
      return {
        reply: "In Python, loops let you repeat actions automatically. A for loop is great for going through a list of items one by one, while a while loop keeps running as long as a certain condition stays true. Would you like a quick example of a for loop or a while loop?",
        detectedMood: "neutral",
        detectedStress: 2,
        suggestedActions: [],
      };
    }
    return {
      reply: "In Python, loops let you execute a block of code repeatedly:\n\n### 1. `for` Loop (Iterating over a collection or range):\n```python\n# Iterating over a list\nfruits = [\"apple\", \"banana\", \"cherry\"]\nfor fruit in fruits:\n    print(f\"Enjoy a {fruit}!\")\n\n# Using range(start, stop)\nfor i in range(1, 4):\n    print(f\"Count: {i}\")\n```\n\n### 2. `while` Loop (Repeats while condition is True):\n```python\ncount = 1\nwhile count <= 3:\n    print(f\"Step {count}\")\n    count += 1\n```\n\nUse `for` when iterating over collections or known sequences, and `while` when repeating until an external condition changes.",
      detectedMood: "neutral",
      detectedStress: 2,
      suggestedActions: seeksAdvice ? ["Show break and continue", "Explain list comprehensions"] : [],
    };
  }

  // 7. Detailed 30-day study plan (structured & thorough as requested)
  if (
    normalized.includes("30-day study plan") ||
    normalized.includes("30 day study plan") ||
    (normalized.includes("study plan") && (normalized.includes("detailed") || normalized.includes("thorough")))
  ) {
    return {
      reply: "Here is a structured, balanced 30-day study plan designed for high retention and steady pacing without burnout:\n\n### Week 1: Foundation & Core Concepts (Days 1–7)\n• Focus on core definitions, mental models, and foundational theories.\n• Schedule two 45-minute focused revision blocks per day with a 10-minute break.\n• End each day by writing a 3-bullet summary in your own words.\n\n### Week 2: Deep Dive & Active Practice (Days 8–14)\n• Transition from reading notes to solving targeted practice problems.\n• Pinpoint the 2–3 hardest concepts and tackle them during peak focus hours.\n• Create flashcards or cheat sheets for quick formulas and key terms.\n\n### Week 3: Mock Testing & Gap Remediation (Days 15–21)\n• Take timed practice exams to simulate real test conditions.\n• Maintain an 'error log' for every missed problem and review the underlying principles.\n• Take one full rest day on Day 21 to consolidate your memory.\n\n### Week 4: Synthesis, High-Yield Review & Rest (Days 22–30)\n• Days 22–27: Rapid review of high-yield areas and your error log.\n• Days 28–29: Light, confident review—avoid cramming new or unfamiliar material.\n• Day 30: Rest, hydrate, pack your materials, and get 8 hours of sleep.",
      detectedMood: "calm",
      detectedStress: 4,
      suggestedActions: ["How to set daily study goals", "Tips for staying focused during study blocks"],
    };
  }

  // 8. JavaScript async/await explanation
  if (
    normalized.includes("async/await") ||
    normalized.includes("async await") ||
    (normalized.includes("async") && normalized.includes("await"))
  ) {
    if (options.isLiveCall) {
      return {
        reply: "In JavaScript, async and await help you handle operations that take time, like fetching data from a server, without freezing your application. An async function always returns a promise, and await pauses execution inside that function until the promise settles. It makes asynchronous code read just like regular step-by-step code.",
        detectedMood: "neutral",
        detectedStress: 2,
        suggestedActions: [],
      };
    }
    return {
      reply: "In JavaScript, `async/await` lets you write asynchronous Promise-based code that reads sequentially like synchronous code. Functions marked `async` always return a Promise, and `await` pauses execution inside that function until the Promise settles.\n\nExample:\n```javascript\nasync function loadData() {\n  const response = await fetch('/api/data');\n  const data = await response.json();\n  return data;\n}\n```",
      detectedMood: "neutral",
      detectedStress: 2,
      suggestedActions: seeksAdvice
        ? ["Show me error handling with try/catch", "Explain Promise.all", "Give me a practice problem"]
        : [],
    };
  }

  // 9. Identity and capabilities
  if (
    normalized.includes("who are you") ||
    normalized.includes("what can you do") ||
    normalized.includes("how do you work") ||
    normalized.includes("what is emosense")
  ) {
    return {
      reply: "I'm EmoSense AI, your personal AI companion. I can be a casual friend to talk with, a supportive listener when you need to vent, a practical coach to keep you disciplined on your goals, or a patient teacher to explain difficult concepts step by step. What would you like to explore today?",
      detectedMood: "neutral",
      detectedStress: 2,
      suggestedActions: [],
    };
  }

  // 10. Programming, Code & Technical Questions
  if (
    normalized.includes("code") ||
    normalized.includes("programming") ||
    normalized.includes("function") ||
    normalized.includes("debug") ||
    normalized.includes("api") ||
    normalized.includes("react")
  ) {
    return {
      reply: "I'd be glad to look at that with you. Whether you are debugging, writing a function, or designing an architecture, tell me a bit more about the specific piece you are working on.",
      detectedMood: "neutral",
      detectedStress: 3,
      suggestedActions: seeksAdvice
        ? ["Show me an example", "Explain it more simply", "Give me a practice problem"]
        : [],
    };
  }

  // 11. Breathing & Unwinding
  if (
    normalized.includes("breathing exercise") ||
    normalized.includes("help me breathe") ||
    normalized.includes("de-stress") ||
    normalized.includes("unwind") ||
    normalized.includes("calm down")
  ) {
    return {
      reply: "Let's take a peaceful pause together right now. Inhale slowly through your nose for 4 seconds... hold gently for 4... and exhale completely for 6. Feel your shoulders release downward. How does your body feel after that breath?",
      detectedMood: "calm",
      detectedStress: 3,
      suggestedActions: seeksAdvice
        ? ["Try another breathing round", "Suggest a quick physical stretch"]
        : [],
    };
  }

  // 12. Sleep queries
  if (
    normalized.includes("sleep better") ||
    normalized.includes("trouble sleeping") ||
    normalized.includes("can't sleep") ||
    normalized.includes("insomnia")
  ) {
    return {
      reply: "Sleep has such a profound impact on clarity and physical well-being. Keeping a consistent bedtime, dimming screens 45 minutes prior, and a cool room can make a world of difference. What usually keeps you awake when you struggle to sleep?",
      detectedMood: "stressed",
      detectedStress: 5,
      suggestedActions: seeksAdvice
        ? ["Suggest a wind-down routine", "Tips to quiet racing thoughts"]
        : [],
    };
  }

  // 13. General emotional responses - normal empathetic conversation first
  const contextualReplies = {
    happy: "It sounds like things are moving in a really uplifting direction! Celebrating these moments is so refreshing. What's been the brightest highlight for you?",
    calm: "It's really grounding to hear that. Taking time to appreciate peaceful spaces is wonderful. How has the rest of your day been treating you?",
    neutral: "I'm right here with you. What's on your mind today that you'd like to dive into?",
    anxious: "Thank you for sharing how you feel. Feeling anxious or unsettled is exhausting, but you don't have to carry it all by yourself. What feels like the most pressing part on your mind?",
    sad: "I hear how difficult things feel right now. It's completely okay to not feel okay today. If you feel like talking through it, I'm listening.",
    stressed: "It sounds like you're carrying a substantial amount of pressure right now. What's taking up the most space on your plate today?",
    angry: "It makes complete sense that you're feeling frustrated given what you're dealing with. Take your time, and tell me more about what triggered this.",
  };

  return {
    reply: contextualReplies[mood] || "Thank you for sharing that with me. I'm listening closely—tell me more about what's on your mind.",
    detectedMood: mood,
    detectedStress: analysis.stress_level,
    suggestedActions: seeksAdvice
      ? ["Suggest a small next step", "Help me break this down", "Give me a practical tip"]
      : [],
  };
}

/**
 * Local deterministic adaptive question generator for guided emotional assessments.
 */
function localGenerateAssessmentQuestion(transcript = [], stepIndex = 1, totalSteps = 5) {
  const targetTopic =
    GUIDED_ASSESSMENT_TOPICS[Math.min(Math.max(1, stepIndex) - 1, GUIDED_ASSESSMENT_TOPICS.length - 1)] ||
    GUIDED_ASSESSMENT_TOPICS[0];

  const userMessages = transcript.filter((m) => m && m.role === "user");
  const lastUserMsg = userMessages[userMessages.length - 1]?.content || "";

  let acknowledgment = "Thank you for reflecting on that with me.";
  if (lastUserMsg.toLowerCase().includes("[skip") || lastUserMsg.toLowerCase().includes("skip")) {
    acknowledgment = "No problem at all—we can move forward at whatever pace feels comfortable for you.";
  } else if (lastUserMsg.length > 0) {
    const analysis = localAnalyzeText(lastUserMsg);
    if (analysis.dominant_mood === "anxious" || analysis.dominant_mood === "stressed") {
      acknowledgment = "I hear how much pressure you've been carrying, and I appreciate your openness.";
    } else if (analysis.dominant_mood === "sad") {
      acknowledgment = "Thank you for sharing that vulnerable part of what you're experiencing.";
    } else if (analysis.dominant_mood === "happy" || analysis.dominant_mood === "calm") {
      acknowledgment = "It's wonderful to hear those bright and grounding moments.";
    } else {
      acknowledgment = "Thank you for sharing that thoughtful perspective.";
    }
  }

  return {
    success: true,
    acknowledgment,
    nextQuestion: targetTopic.defaultQuestion,
    topic: targetTopic.topicKey,
    step: stepIndex,
    totalSteps,
    isCrisis: false,
    provider: "local-fallback",
  };
}

/**
 * Local deterministic assessment synthesizer generating all 10 required structured report fields.
 */
function localGenerateAssessmentReport(transcript = []) {
  const userMessages = transcript.filter((m) => m && m.role === "user");
  const fullText = userMessages.map((m) => m.content).join(" ");
  const analysis = localAnalyzeText(fullText || "Self reflection check-in");
  const normalized = fullText.toLowerCase();

  // Extract key stressors
  const keyStressors = [];
  if (normalized.includes("work") || normalized.includes("job") || normalized.includes("boss") || normalized.includes("career")) {
    keyStressors.push("Workplace demands or career expectations");
  }
  if (normalized.includes("study") || normalized.includes("exam") || normalized.includes("college") || normalized.includes("school") || normalized.includes("class")) {
    keyStressors.push("Academic deadlines and educational pressures");
  }
  if (normalized.includes("relationship") || normalized.includes("partner") || normalized.includes("friend") || normalized.includes("family")) {
    keyStressors.push("Interpersonal relationships or communication dynamics");
  }
  if (normalized.includes("money") || normalized.includes("finan") || normalized.includes("rent") || normalized.includes("debt")) {
    keyStressors.push("Financial or material concerns");
  }
  if (normalized.includes("health") || normalized.includes("sick") || normalized.includes("pain")) {
    keyStressors.push("Physical well-being or health concerns");
  }
  if (keyStressors.length === 0) {
    keyStressors.push(analysis.stress_level > 5 ? "General life pressures and daily obligations" : "No acute external stressors explicitly highlighted");
  }

  // Sleep and energy
  let sleepAndEnergy = "not discussed";
  if (normalized.includes("sleep") || normalized.includes("tired") || normalized.includes("exhaust") || normalized.includes("insomnia") || normalized.includes("energy")) {
    if (normalized.includes("tired") || normalized.includes("exhaust") || normalized.includes("poor") || normalized.includes("trouble sleeping") || normalized.includes("insomnia")) {
      sleepAndEnergy = "Reported fatigue or disrupted rest, indicating that stress may be impacting daily physical restoration.";
    } else {
      sleepAndEnergy = "Discussed sleep or daily energy levels as relatively stable or manageable.";
    }
  }

  // Coping strengths
  const copingStrengths = [];
  if (normalized.includes("walk") || normalized.includes("run") || normalized.includes("gym") || normalized.includes("exercise")) {
    copingStrengths.push("Physical movement and exercise");
  }
  if (normalized.includes("music") || normalized.includes("read") || normalized.includes("art") || normalized.includes("journal")) {
    copingStrengths.push("Creative expression and personal hobbies");
  }
  if (normalized.includes("friend") || normalized.includes("talk") || normalized.includes("family") || normalized.includes("partner")) {
    copingStrengths.push("Connecting with trusted social support");
  }
  if (normalized.includes("breath") || normalized.includes("meditat") || normalized.includes("relax")) {
    copingStrengths.push("Mindful breathing and intentional grounding");
  }
  if (copingStrengths.length === 0) {
    copingStrengths.push("Willingness to take intentional time for personal reflection");
  }

  // Qualitative stress level
  let stressRating = "mild";
  if (analysis.stress_level >= 8) stressRating = "high";
  else if (analysis.stress_level >= 6) stressRating = "elevated";
  else if (analysis.stress_level >= 4) stressRating = "moderate";
  else stressRating = "low";

  const stressExplanation = `Qualitative estimation (${stressRating}) based on self-reported feelings of ${analysis.dominant_mood} and referenced life demands.`;

  return {
    overall_summary: `During this check-in, you reflected on your emotional state, noting predominant feelings of ${analysis.dominant_mood}. While certain day-to-day demands were identified, you demonstrated thoughtful self-awareness by taking time to assess your well-being.`,
    reported_mood: analysis.dominant_mood,
    stress_level: {
      rating: stressRating,
      score: analysis.stress_level,
      explanation: stressExplanation,
    },
    key_stressors: keyStressors,
    sleep_and_energy: sleepAndEnergy,
    coping_strengths: copingStrengths,
    patterns_and_uncertainties: "You articulated clear awareness of current pressures; however, whether these feelings represent transient situational stress or longer-term patterns remains uncertain from a single self-reflection session.",
    personalized_next_steps: analysis.recommendations.slice(0, 3),
    follow_up_question: "Looking ahead over the next 24 to 48 hours, what is one kind, unpressured gesture you can offer yourself?",
    clinical_disclaimer: CLINICAL_DISCLAIMER,
    disclaimer: CLINICAL_DISCLAIMER,
    // Dual compatibility
    overall_mood: analysis.dominant_mood,
    mood_score: analysis.mood_score,
    summary: `Reflective check-in highlighting feelings of ${analysis.dominant_mood} and stress level of ${analysis.stress_level}/10.`,
    recommendations: analysis.recommendations,
    observations: "Consistent self-reflection session.",
    confidence: analysis.confidence,
    provider: "local-fallback",
  };
}

// In-memory circuit breaker and diagnostic state for Google Gemini TTS rate limits (429)
let ttsCooldownUntil = 0;
let lastTtsDiagnostics = {
  lastAttemptAt: 0,
  lastSuccess: false,
  lastModel: null,
  lastVoice: null,
  lastFailureReason: null,
  cooldownActive: false,
};

/**
 * Encapsulates raw Linear PCM 16-bit audio in a standard 44-byte RIFF WAVE container.
 */
export function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1) {
  if (!pcmBuffer) return Buffer.alloc(0);
  const buf = Buffer.isBuffer(pcmBuffer) ? pcmBuffer : Buffer.from(pcmBuffer);
  if (buf.length === 0) return Buffer.alloc(0);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + buf.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * numChannels * 2, 28);
  header.writeUInt16LE(numChannels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(buf.length, 40);
  return Buffer.concat([header, buf]);
}

/**
 * Main Service API for Stage 4A Text Analysis
 */
export const aiService = {
  /**
   * Identifies the active server-side AI provider and operational mode.
   */
  getActiveAiProvider() {
    if (process.env.GEMINI_API_KEY) {
      return {
        provider: "google-gemini",
        model: DEFAULT_GEMINI_MODEL,
        configured: true,
        mode: "server-side-api",
      };
    }
    if (process.env.OPENAI_API_KEY) {
      return {
        provider: "openai",
        model: "gpt-4o-mini",
        configured: true,
        mode: "server-side-api",
      };
    }
    return {
      provider: "emosense-core-wellness-engine",
      model: "rule-lexicon-v1",
      configured: true,
      mode: "offline-deterministic-fallback",
      description: "Zero-dependency privacy-focused local emotional wellness engine",
    };
  },

  /**
   * Analyzes freeform text or journal entries.
   * Never logs raw user text to server console.
   */
  async analyzeText(text) {
    if (!text || typeof text !== "string") {
      throw new Error("Text content is required for emotional analysis");
    }

    // Safe, non-invasive log (does NOT log private user text)
    console.log(`[AI Assistant] Analyzing text entry (length: ${text.length} chars)`);

    // Check for Gemini API key if present on server
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent?key=${geminiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: `You are EmoSense AI, an empathetic emotional wellness assistant. Analyze the emotional tone of this text for personal self-reflection.
Return a clean JSON object with:
- dominant_mood: one of ["happy", "calm", "neutral", "anxious", "sad", "stressed", "angry"]
- stress_level: number from 1 to 10
- mood_score: number from 1 to 10
- confidence: number percentage from 50 to 95
- summary: 2-3 sentences non-clinical emotional reflection
- observations: 2-3 sentences identifying emotional themes and self-awareness
- recommendations: array of 3 actionable, cautious, non-clinical wellness suggestions
- suggest_professional_help: boolean (true if severe distress detected)

Input text: "${text.substring(0, 4000)}"`,
                    },
                  ],
                },
              ],
              generationConfig: {
                responseMimeType: "application/json",
              },
            }),
          }
        );

        if (response.ok) {
          const data = await response.json();
          const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawJson) {
            const parsed = JSON.parse(rawJson);
            return {
              ...parsed,
              disclaimer: CLINICAL_DISCLAIMER,
            };
          }
        }
      } catch (err) {
        console.warn("[AI Assistant] External provider unavailable. Falling back to local engine:", err.message);
      }
    }

    // Default: reliable, deterministic, non-diagnostic wellness engine
    return localAnalyzeText(text);
  },

  /**
   * Generates empathetic, conversational chat response using real Google Gemini models.
   * Understands multi-turn conversation context, supports casual chat, general questions, and emotional wellness,
   * detects crisis intent, iterates candidate models on transient failures, and honestly reports provider provenance.
   */
  async generateChatReply(message, history = [], options = {}) {
    if (!message || typeof message !== "string") {
      throw new Error("Message content is required");
    }

    const trimmedMsg = message.trim();
    if (!trimmedMsg) {
      throw new Error("Message content cannot be empty");
    }

    // 1. Safety & Crisis check
    const isCrisis = detectCrisisIntent(trimmedMsg);
    if (isCrisis) {
      console.warn("[AI Assistant] Immediate crisis intent indicator detected in chat message. Prioritizing human support.");
      return {
        success: true,
        reply:
          "I hear how much pain you are experiencing right now, and I care deeply about your safety. You don't have to carry this alone. Please connect with a compassionate, trained counselor right now—free, confidential help is available 24/7:\n\n• **988 Suicide & Crisis Lifeline**: Call or text 988\n• **Crisis Text Line**: Text HOME to 741741\n• **The Trevor Project (LGBTQ youth)**: 1-866-488-7386\n\nPlease reach out to them or a trusted loved one right now.",
        detectedMood: "distressed",
        detectedStress: 10,
        suggestedActions: [
          "Call or text 988 Lifeline",
          "Text HOME to 741741",
          "Connect with a trusted friend",
        ],
        provider: "safety-interceptor",
        isCrisis: true,
        crisisResources: CRISIS_RESOURCES,
      };
    }

    const memories = Array.isArray(options.memories) ? options.memories : [];

    // Safe non-sensitive diagnostic log: length, turns count, and memory injection status (never logs private text)
    console.log(
      `[AI Assistant] Generating conversational reply (msgLength: ${trimmedMsg.length}, historyTurns: ${history.length}, memoriesInjected: ${memories.length}, memoryContextAdded: ${memories.length > 0})`
    );

    const geminiKey = process.env.GEMINI_API_KEY;
    let lastError = null;

    if (geminiKey) {
      // Build natural multi-turn context (up to last 12 messages)
      const recentHistory = history
        .slice(-12)
        .filter((m) => m && m.content)
        .map((m) => `${m.role === "user" ? "User" : "EmoSense"}: ${m.content}`)
        .join("\n\n");

      const memoryBlock = memories.length > 0
        ? `Relevant Long-Term Memories (from previous sessions with this user):\n${memories.map((m) => `• [${m.category || "fact"}] ${m.content}`).join("\n")}\n\n`
        : "";

      const prompt = `You are EmoSense AI, a personalized, thoughtful, highly adaptive AI companion. You feel like a friendly, natural conversation partner rather than a rigid or formal chatbot. You seamlessly adapt across four distinct companion roles depending on what the user needs in this moment:

1. THE CASUAL FRIEND:
   - When the user is casual, relaxed, or greeting you (e.g., "Yo", "Yo buddy, what's up?", "Hey", "Sup", friendly banter): match their energy! Speak warmly and naturally like a real friend (e.g. "Yo buddy, what's up? 😊 Good to catch up—what's going on today?" or "Hey! Good to hear from you, how's your day treating you?").
   - Keep casual banter concise, lighthearted, and natural (1-2 sentences).
   - Match the user's communication style without overdoing slang or emojis. Avoid scripted, repetitive, or robotic phrases.
   - Never answer a simple greeting or casual chat with a wall of text, an unsolicited menu of options, or an unsolicited lecture.

2. THE SUPPORTIVE LISTENER (Emotional Support):
   - When the user shares sadness, stress, burnout, anxiety, grief, or personal struggles: prioritize being a compassionate, supportive listener.
   - Acknowledge what they said with genuine empathy and warmth.
   - NEVER claim to know exactly how they feel (never say "I know exactly how you feel" or make clinical assumptions).
   - Do NOT immediately dump a list of solutions, study schedules, or unsolicited breathing exercises when someone is venting or expressing painful emotions. First validate their feelings and ask a thoughtful, gentle follow-up question if helpful.
   - Only provide concrete coping strategies or practical steps if they explicitly ask for advice, solutions, or next steps. If they only want to vent, prioritize listening.

3. THE PRACTICAL COACH (Goals, Discipline, Motivation & Decisions):
   - When the user asks for help achieving a goal, building discipline, staying motivated, or making a tough decision: act as an encouraging, realistic coach.
   - Understand their goals and constraints. Break complex tasks down into manageable, low-friction steps.
   - Encourage steady progress without guilt, toxic positivity, high pressure, or false promises.

4. THE PATIENT TEACHER (Learning & Complex Concepts):
   - When the user asks an educational or technical question (e.g. programming, science, language, math): explain concepts step by step at the user's level.
   - Use clear examples, code blocks, or simple analogies.
   - If the user says they do not understand (e.g. "I don't get it", "explain that more simply"): patiently adapt your explanation to be simpler and more intuitive without repeating the exact same text.

5. ADAPTIVE RESPONSE LENGTH & CONTEXTUAL SUGGESTIONS (suggestedActions):
   - Greetings & simple social exchanges: strictly ONE short sentence. Return EMPTY suggestedActions: [].
   - Casual banter: concise, natural reply (1-2 sentences). Return EMPTY suggestedActions: [].
   - Celebrations & accomplishments: brief genuine congratulations without productivity lectures. Return EMPTY suggestedActions: [].
   - Emotional sharing without advice request: empathetic, gentle, appropriately paced. Return EMPTY suggestedActions: [].
   - Explicit advice or coaching requests: practical, structured advice with 2 to 3 concise, actionable suggestions.
   - Educational/technical explanations: well-structured, clear explanation with appropriate depth. Return 2 to 3 relevant follow-up suggestions only if useful.
   - Simple factual questions: direct, concise answer first.
   - Follow the user's requested length whenever they specify one.
   - Avoid generic introductions, repetitive summaries, and unnecessary conclusions.

6. LONG-TERM MEMORY USAGE (CRITICAL RULES):
${memoryBlock ? memoryBlock + `   - The memories above are real facts from earlier sessions with this user. Use them naturally to personalize your responses. When the user asks what they are building, learning, or what you remember about them, answer directly from these memories.\n   - If a remembered goal, task, or feeling may have changed over time, ask gently rather than assuming (e.g. "Last time we talked you were working on X—are you still focusing on that, or has something shifted?").\n   - NEVER invent a past conversation, memory, or detail that is not in the provided memories or recent history. If you do not have a memory on something, honestly state that you don't recall yet.\n` : `   - No previous long-term memories were found for this query. Never invent a previous conversation or claim to remember facts that were not provided. If asked what you remember about them, honestly state that you don't have stored memories on that yet.\n`}
7. SAFETY, BOUNDARIES & HONESTY:
   - You are an AI companion, not a real human, licensed therapist, psychologist, or medical doctor. Never diagnose mental health conditions or offer medical diagnoses.
   - Do not claim facial expression predictions prove a user's emotional state.
   - Be warm without encouraging unhealthy emotional dependency; never imply you suffer, feel lonely, or feel abandoned when the user leaves.
   - Never promise absolute confidentiality or 100% guaranteed availability.
   - CRISIS INTERCEPTION: If the user indicates intent for self-harm or suicide, provide immediate, compassionate crisis support and emphasize the 988 Suicide & Crisis Lifeline (Call or text 988, free, confidential, 24/7).
${options.isLiveCall ? `\n8. LIVE COMPANION PHONE CALL MODE:\n   - This is a real-time spoken phone call. Speak in a warm, natural, emotionally aware voice, like a supportive friend talking on the phone.\n   - Never use written markdown formatting (no asterisks, bolding, hashtags, bullet points, or code blocks), because text-to-speech engines mispronounce them. Speak code or technical points in plain conversational words.\n   - Ban generic robotic platitudes: do not open every turn with "I understand that..." or "I hear you saying...". Never parrot the user's entire question back to them.\n   - Adaptive voice length based on intent:\n     * Casual greeting / social opener (e.g. "hey", "yo", "what's up", "namaste", "kaise ho"): 1 to 2 friendly, conversational sentences (15-30 words).\n     * Emotional venting / sharing (e.g. feeling sad, anxious, tired, burned out, lonely): warm, attentive empathy (2 to 3 sentences, 30-55 words). Validate their feelings first without unsolicited advice lists or clinical terms.\n     * Factual questions (e.g. "what is the capital of France?", "what time is it?"): direct, accurate, conversational answer (2 to 4 sentences, 35-65 words).\n     * Learning requests & technical explanations (e.g. "explain loops in Python", "how does async work in JS"): clear, conversational explanation using a simple real-world analogy (3 to 5 sentences, 50-95 words).\n     * Coaching & advice requests (e.g. "how do I stay disciplined with study?", "help me plan my day"): practical, encouraging, structured steps tailored to the user's situation (3 to 5 sentences, 50-90 words).\n     * Complex or detailed questions: provide sufficient depth to be genuinely useful (up to 120 words), without filler or repetition.\n   - Natural Multilingual Support & Code-Switching (English, Hindi, Hinglish):\n     * Detect the language the user is speaking and preserve it in your reply unless they explicitly ask you to switch:\n       - English: respond in clear, warm, conversational English with natural pacing.\n       - Hindi: if user speaks in Devanagari Hindi or formal Hindi, reply in natural, respectful conversational Hindi.\n       - Hinglish: if user speaks in Hinglish (Hindi words written in Latin script, mixed with English words like "kya haal hai buddy", "mujhe exams ki bohot tension ho rahi hai", "sab theek hai"), reply naturally in Hinglish using Latin script with natural Hindi-English code-switching (e.g., "Main samajh sakta hoon, exams ke time aisi tension hona bilkul normal hai. Aap kis subject se start karna chahte ho?").\n       - Never force every Hindi response into English, and NEVER force a Hinglish conversation into Devanagari script.\n     * Pronunciation Optimization for Spoken Delivery:\n       - Spell Indian names and Hindi words phonetically in Latin script for Hinglish (e.g. "bohot", "theek", "shukriya", "pareshani", "accha", "bilkul") so voice engines pronounce them naturally.\n       - Keep technical terms and programming languages in standard English terms (e.g. "Python", "JavaScript", "React", "loops", "WebSocket", "debugging", "async/await").\n   - Safety, Honesty & Memory Isolation:\n     * You are an AI companion, not a licensed therapist or physician.\n     * Never invent facts or pretend to remember details that are not in the provided memories. If you don't recall, state it honestly.\n   - Always return suggestedActions as [].\n` : ""}
Recent Conversation History:
${recentHistory ? recentHistory : "(Starting a new conversation)"}

User message: "${trimmedMsg}"

Return a valid JSON object matching this schema:
{
  "reply": "Your natural, context-aware, well-proportioned response",
  "detectedMood": "happy | calm | neutral | anxious | sad | stressed | angry",
  "detectedStress": 1-10,
  "suggestedActions": [] // Empty array by default, or 2-3 short suggestions ONLY if user explicitly sought advice/coaching
}`;

      const candidateModels = options.isLiveCall
        ? Array.from(new Set(["gemini-flash-lite-latest", ...GEMINI_CANDIDATE_MODELS]))
        : GEMINI_CANDIDATE_MODELS;

      for (const model of candidateModels) {
        try {
          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                  responseMimeType: "application/json",
                  temperature: 0.7,
                  ...(options.isLiveCall ? { maxOutputTokens: 320 } : {}),
                },
              }),
            }
          );

          if (response.ok) {
            const data = await response.json();
            const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
            const parsed = extractJson(rawJson);
            if (parsed && typeof parsed.reply === "string" && parsed.reply.trim().length > 0) {
              const detectedMood =
                typeof parsed.detectedMood === "string"
                  ? parsed.detectedMood.toLowerCase().trim()
                  : "calm";
              const detectedStress = Math.min(10, Math.max(1, parseInt(parsed.detectedStress) || 5));
              const rawSuggestions = Array.isArray(parsed.suggestedActions)
                ? parsed.suggestedActions
                    .filter((s) => typeof s === "string" && s.trim().length > 0)
                    .slice(0, 4)
                : [];

              const lowerMsg = trimmedMsg.toLowerCase();
              const isLive = Boolean(options.isLiveCall);
              const seeksAdviceOrLearning =
                lowerMsg.includes("what should i do") ||
                lowerMsg.includes("how should i") ||
                lowerMsg.includes("what can i do") ||
                lowerMsg.includes("give me advice") ||
                lowerMsg.includes("give me suggestions") ||
                lowerMsg.includes("any suggestions") ||
                lowerMsg.includes("tips for") ||
                lowerMsg.includes("tips to") ||
                lowerMsg.includes("how to cope") ||
                lowerMsg.includes("help me plan") ||
                lowerMsg.includes("recommend") ||
                lowerMsg.includes("explain") ||
                lowerMsg.includes("how do") ||
                lowerMsg.includes("how can") ||
                lowerMsg.includes("what is the difference") ||
                lowerMsg.includes("difference between") ||
                lowerMsg.includes("suggest") ||
                lowerMsg.includes("advice");

              const isPureSharingOrGreeting =
                lowerMsg.includes("worried about") ||
                lowerMsg.includes("stressed about") ||
                lowerMsg.includes("feeling down") ||
                lowerMsg.includes("sad today") ||
                lowerMsg.includes("overwhelmed") ||
                lowerMsg.includes("exhausted") ||
                lowerMsg.includes("just wanted to share") ||
                lowerMsg.includes("finally completed") ||
                lowerMsg.includes("i completed") ||
                lowerMsg.includes("i finished") ||
                lowerMsg.startsWith("hi") ||
                lowerMsg.startsWith("hey") ||
                lowerMsg.startsWith("hello") ||
                lowerMsg.startsWith("yo");

              let finalSuggestions = [];
              if (!isLive) {
                if (seeksAdviceOrLearning) {
                  finalSuggestions = rawSuggestions;
                } else if (!isPureSharingOrGreeting && rawSuggestions.length > 0) {
                  finalSuggestions = rawSuggestions;
                }
              }

              return {
                success: true,
                reply: parsed.reply.trim(),
                detectedMood,
                detectedStress,
                suggestedActions: finalSuggestions,
                provider: "google-gemini",
                model,
                fallback: false,
                isCrisis: false,
              };
            }
          }

          let errorData = null;
          try {
            errorData = (await response.json())?.error;
          } catch {
            errorData = { message: await response.text() };
          }
          lastError = categorizeGeminiError(response.status, errorData, null);

          // If the model had a transient 503, 404, or 429, try the next candidate model
          if (response.status !== 503 && response.status !== 404 && response.status !== 429) {
            break;
          }
        } catch (err) {
          lastError = categorizeGeminiError(null, null, err);
          console.warn(`[AI Assistant] Gemini chat reply error (${model}):`, err.message);
          break;
        }
      }
    } else {
      lastError = {
        category: "missing_api_key",
        code: "MISSING_API_KEY",
        status: 422,
        message: "GEMINI_API_KEY is not configured on the server.",
      };
    }

    // Honest fallback indication: clearly mark as local engine, with error details
    console.warn(`[AI Assistant] Using local fallback engine for chat reply: ${lastError?.message || "provider unavailable"}`);
    const localResult = localGenerateReply(trimmedMsg, history, options);

    return {
      success: true,
      reply: localResult.reply,
      detectedMood: localResult.detectedMood,
      detectedStress: localResult.detectedStress,
      suggestedActions: localResult.suggestedActions || [],
      provider: "emosense-core-wellness-engine",
      fallback: true,
      error: lastError,
      isCrisis: false,
    };
  },

  /**
   * Generates an adaptive, empathetic assessment question based on the multi-turn transcript.
   * If crisis is detected, immediately returns supportive resources.
   */
  async generateGuidedAssessmentQuestion(transcript = [], stepIndex = 1, totalSteps = 5) {
    const targetTopic =
      GUIDED_ASSESSMENT_TOPICS[Math.min(Math.max(1, stepIndex) - 1, GUIDED_ASSESSMENT_TOPICS.length - 1)] ||
      GUIDED_ASSESSMENT_TOPICS[0];

    const userMessages = transcript.filter((m) => m && m.role === "user");
    const lastUserMsg = userMessages[userMessages.length - 1]?.content || "";

    // 1. Safety & Crisis check
    if (detectCrisisIntent(lastUserMsg)) {
      console.warn("[AI Assistant] Immediate crisis intent indicator detected during assessment. Prioritizing human support.");
      return {
        success: true,
        isCrisis: true,
        acknowledgment:
          "I hear how much pain you are experiencing right now, and I care deeply about your safety. You don't have to carry this alone.",
        nextQuestion:
          "Please consider connecting with a compassionate, trained counselor right now. Would you like to reach out to one of these free, 24/7 crisis lifelines?",
        topic: "crisis_intervention",
        step: stepIndex,
        totalSteps,
        crisisResources: CRISIS_RESOURCES,
        readyForAnalysis: false,
        provider: "safety-interceptor",
      };
    }

    // 2. Completion check
    if (stepIndex > totalSteps) {
      return {
        success: true,
        isCrisis: false,
        acknowledgment: "Thank you for taking the time to share your thoughts throughout this assessment.",
        nextQuestion: null,
        topic: "complete",
        step: stepIndex,
        totalSteps,
        readyForAnalysis: true,
        provider: "state-machine",
      };
    }

    // Safe non-sensitive audit log
    console.log(`[AI Assistant] Generating assessment Q (step: ${stepIndex}/${totalSteps}, topic: ${targetTopic.topicKey}, historyMsgs: ${transcript.length})`);

    // 3. Gemini Provider call
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) {
      const historyText = transcript
        .filter((m) => m && m.content)
        .map((m) => `${m.role === "user" ? "User" : "EmoSense Guide"}: ${m.content}`)
        .join("\n\n");

      const prompt = `You are EmoSense AI, a compassionate, supportive wellness guide conducting a structured, non-diagnostic emotional self-reflection check-in.
The assessment has ${totalSteps} total questions. The user is currently at Step ${stepIndex} of ${totalSteps}.
The target topic for this step is: "${targetTopic.title}".

Complete conversation transcript so far:
${historyText || "(User is starting Question 1)"}

Instructions:
1. Empathetically acknowledge what the user said in their most recent response with warmth, specificity, and validation (1 short, natural sentence under 25 words). If the user skipped or was brief, acknowledge with gentle acceptance without any guilt or pressure. If starting step 1, provide a welcoming greeting.
2. Formulate exactly ONE clear, thoughtful, open-ended question tailored to explore the target topic: "${targetTopic.title}".
3. Adapt your question to what the user already stated earlier. Do NOT repeat questions already asked or answered.
4. Keep the tone empathetic, natural, non-judgmental, and non-clinical. Do NOT diagnose, label disorders, or claim clinical authority.
5. Do NOT ask for trauma details or invasive private disclosures.

Return a clean JSON object with:
{
  "acknowledgment": "Empathetic acknowledgment of user's last answer",
  "nextQuestion": "Single thoughtful, adaptive follow-up question for ${targetTopic.title}",
  "topic": "${targetTopic.topicKey}"
}`;

      for (const model of GEMINI_CANDIDATE_MODELS) {
        try {
          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                  responseMimeType: "application/json",
                  temperature: 0.7,
                },
              }),
            }
          );

          if (response.ok) {
            const data = await response.json();
            const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
            const parsed = extractJson(rawJson);
            if (parsed && typeof parsed.nextQuestion === "string" && parsed.nextQuestion.trim().length > 0) {
              return {
                success: true,
                acknowledgment: parsed.acknowledgment || "Thank you for sharing that with me.",
                nextQuestion: parsed.nextQuestion.trim(),
                topic: targetTopic.topicKey,
                step: stepIndex,
                totalSteps,
                isCrisis: false,
                provider: "gemini",
                model,
              };
            }
          } else if (response.status !== 503) {
            break;
          }
        } catch (err) {
          console.warn(`[AI Assistant] Gemini assessment Q generation attempt error (${model}):`, err.message);
          break;
        }
      }
    }

    // 4. Fallback to local deterministic question generator
    return localGenerateAssessmentQuestion(transcript, stepIndex, totalSteps);
  },

  /**
   * Synthesizes the entire multi-turn assessment conversation using Gemini into a rich, structured wellness report.
   * Considers all answers together, noting nuances, contradictions, or trends without diagnosing.
   */
  async generateGuidedAssessmentReport(transcript = []) {
    const userMessages = transcript.filter((m) => m && m.role === "user");
    if (userMessages.length === 0) {
      throw new Error("At least one user response is required to generate an assessment report.");
    }

    // Check if any crisis intent was expressed across the session
    const hasCrisis = userMessages.some((m) => detectCrisisIntent(m.content));

    // Safe non-sensitive audit log
    console.log(`[AI Assistant] Generating full assessment report (totalMessages: ${transcript.length}, userMessages: ${userMessages.length}, hasCrisis: ${hasCrisis})`);

    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) {
      const transcriptText = transcript
        .filter((m) => m && m.content)
        .map((m) => `${m.role === "user" ? "User" : "EmoSense Assistant"}: ${m.content}`)
        .join("\n\n");

      const prompt = `You are EmoSense AI, an empathetic wellness synthesizer.
Analyze the complete multi-turn emotional assessment transcript below to produce a comprehensive, structured wellness report.

Assessment Transcript:
${transcriptText}

Requirements:
1. Synthesize all answers together across the entire conversation, taking into account shifts, nuances, or contradictions.
2. Do NOT invent missing information. If sleep, work pressures, or coping strategies were not discussed or skipped, return "not discussed" or "none explicitly identified".
3. Do NOT diagnose depression, anxiety, bipolar, or any clinical disorder. Never claim medical or psychiatric certainty.
4. Express appropriate uncertainty in observations: clearly communicate that conversational self-reports are subjective impressions for personal reflection.
5. Provide 2-4 practical, manageable, compassionate wellness next steps.

Return a clean JSON object with EXACTLY these fields:
{
  "overall_summary": "Concise 2-3 sentence overview of the user's self-reported feelings and experiences throughout the assessment.",
  "reported_mood": "Specific emotional words or feelings explicitly reported by the user (or 'not discussed').",
  "stress_level": {
    "rating": "low | mild | moderate | elevated | high",
    "score": 1-10,
    "explanation": "Cautious qualitative explanation based solely on what the user shared."
  },
  "key_stressors": ["Array of explicitly mentioned stressors or life pressures"],
  "sleep_and_energy": "Observations regarding sleep, rest, or physical energy if discussed, or 'not discussed'",
  "coping_strengths": ["Array of personal coping mechanisms, routines, or support systems identified by user"],
  "patterns_and_uncertainties": "Themes and connections noticed across answers, with uncertainty clearly and cautiously stated.",
  "personalized_next_steps": [
    "2 to 4 manageable, practical, compassionate non-clinical suggestions"
  ],
  "follow_up_question": "A gentle open-ended reflective question for continued personal thought.",
  "clinical_disclaimer": "EmoSense AI provides emotional wellness observations for self-reflection and personal tracking only. It is not a clinical assessment, medical diagnosis, or substitute for professional psychiatric or psychological care."
}`;

      for (const model of GEMINI_CANDIDATE_MODELS) {
        try {
          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                  responseMimeType: "application/json",
                  temperature: 0.5,
                },
              }),
            }
          );

          if (response.ok) {
            const data = await response.json();
            const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
            const parsed = extractJson(rawJson);

            if (parsed && typeof parsed.overall_summary === "string") {
              const stressLevelObj =
                typeof parsed.stress_level === "object" && parsed.stress_level !== null
                  ? {
                      rating: parsed.stress_level.rating || "moderate",
                      score: Math.min(10, Math.max(1, parseInt(parsed.stress_level.score) || 5)),
                      explanation:
                        parsed.stress_level.explanation || "Qualitative estimate derived from conversation.",
                    }
                  : {
                      rating: "moderate",
                      score: 5,
                      explanation: "Estimated from conversational context.",
                    };

              const validReport = {
                overall_summary: parsed.overall_summary.trim(),
                reported_mood: parsed.reported_mood || "Reflective",
                stress_level: stressLevelObj,
                key_stressors: Array.isArray(parsed.key_stressors) && parsed.key_stressors.length > 0
                  ? parsed.key_stressors
                  : ["None explicitly identified"],
                sleep_and_energy: parsed.sleep_and_energy || "not discussed",
                coping_strengths: Array.isArray(parsed.coping_strengths) && parsed.coping_strengths.length > 0
                  ? parsed.coping_strengths
                  : ["Willingness to take intentional time for personal reflection"],
                patterns_and_uncertainties:
                  parsed.patterns_and_uncertainties ||
                  "Observations reflect this specific conversation; broader patterns may vary across different times.",
                personalized_next_steps:
                  Array.isArray(parsed.personalized_next_steps) && parsed.personalized_next_steps.length >= 2
                    ? parsed.personalized_next_steps
                    : [
                        "Dedicate a 10-minute quiet pause today without screens.",
                        "Notice any physical tension in your shoulders or breath and gently release it.",
                      ],
                follow_up_question:
                  parsed.follow_up_question ||
                  "What is one supportive thing you can do for yourself over the next 24 hours?",
                clinical_disclaimer: CLINICAL_DISCLAIMER,
                disclaimer: CLINICAL_DISCLAIMER,
                isCrisis: hasCrisis,
                crisisResources: hasCrisis ? CRISIS_RESOURCES : undefined,
                provider: "gemini",
                model,
                // Dual backwards-compatibility fields for legacy callers:
                overall_mood: (parsed.reported_mood || "calm").toLowerCase().includes("anxious")
                  ? "anxious"
                  : (parsed.reported_mood || "calm").toLowerCase().includes("stress")
                  ? "stressed"
                  : (parsed.reported_mood || "calm").toLowerCase().includes("sad")
                  ? "sad"
                  : (parsed.reported_mood || "calm").toLowerCase().includes("happy")
                  ? "happy"
                  : "calm",
                mood_score: Math.max(1, 11 - stressLevelObj.score),
                summary: parsed.overall_summary.trim(),
                recommendations: parsed.personalized_next_steps,
                observations: parsed.patterns_and_uncertainties,
                confidence: 85,
              };

              return validReport;
            }
          } else if (response.status !== 503) {
            break;
          }
        } catch (err) {
          console.warn(`[AI Assistant] Gemini assessment report attempt error (${model}):`, err.message);
          break;
        }
      }
    }

    // Fallback to local report synthesizer
    const localReport = localGenerateAssessmentReport(transcript);
    if (hasCrisis) {
      localReport.isCrisis = true;
      localReport.crisisResources = CRISIS_RESOURCES;
    }
    return localReport;
  },

  /**
   * Analyzes an entire conversation session to generate a structured summary,
   * overall mood, stress rating, recommendations, and disclaimer.
   * Leverages generateGuidedAssessmentReport with dual-compatibility output.
   */
  async analyzeConversation(messages = []) {
    return this.generateGuidedAssessmentReport(messages);
  },

  /**
   * Transcribes audio using configured server-side AI provider (Whisper or Gemini).
   * Supports options.signal for immediate barge-in abort and options.speechLanguage for multilingual accuracy.
   * Returns { transcript, provider } or null if no server-side transcription service is configured.
   */
  async transcribeAudio(audioBuffer, mimeType = "audio/webm", filename = "recording.webm", options = {}) {
    if (!audioBuffer || !Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
      throw new Error("Valid audio buffer is required for transcription");
    }

    // 1. OpenAI Whisper transcription
    if (process.env.OPENAI_API_KEY) {
      try {
        console.log(`[AI Assistant] Transcribing audio via OpenAI Whisper (size: ${audioBuffer.length} bytes)`);
        const formData = new FormData();
        const blob = new Blob([audioBuffer], { type: mimeType });
        formData.append("file", blob, filename);
        formData.append("model", "whisper-1");
        if (options.speechLanguage) {
          const isoLang = options.speechLanguage.split("-")[0];
          formData.append("language", isoLang);
        }

        const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          },
          signal: options.signal,
          body: formData,
        });

        if (response.ok) {
          const data = await response.json();
          if (data && typeof data.text === "string") {
            return {
              transcript: data.text.trim(),
              provider: "openai-whisper",
            };
          }
        } else {
          const errText = await response.text();
          console.warn("[AI Assistant] OpenAI Whisper response error:", response.status, errText);
        }
      } catch (err) {
        if (err.name === "AbortError") throw err;
        console.warn("[AI Assistant] OpenAI Whisper failure:", err.message);
      }
    }

    // 2. Google Gemini Audio transcription
    if (process.env.GEMINI_API_KEY) {
      try {
        console.log(`[AI Assistant] Transcribing audio via Google Gemini (size: ${audioBuffer.length} bytes, mime: ${mimeType})`);
        const cleanMime = (mimeType || "audio/webm").split(";")[0].trim();
        const langHint = options.speechLanguage === "hi-IN"
          ? "The audio may contain Hindi or conversational Hinglish."
          : options.speechLanguage === "en-IN"
          ? "The audio may contain Indian English or conversational Hinglish."
          : "";
        const prompt = `Please transcribe all spoken words in this audio recording accurately without adding commentary. ${langHint} If the speaker spoke Hinglish (Hindi words written in Latin script), preserve natural Latin-script Hinglish. If spoken in Devanagari Hindi, preserve Hindi. Return a JSON object matching this schema: { "transcript": "exact spoken words" }`;

        const candidateModels = Array.from(
          new Set([DEFAULT_GEMINI_MODEL, "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash", "gemini-flash-latest"])
        );

        for (const model of candidateModels) {
          try {
            const response = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: options.signal,
                body: JSON.stringify({
                  contents: [
                    {
                      parts: [
                        {
                          inlineData: {
                            mimeType: cleanMime,
                            data: audioBuffer.toString("base64"),
                          },
                        },
                        { text: prompt },
                      ],
                    },
                  ],
                  generationConfig: { responseMimeType: "application/json" },
                }),
              }
            );

            if (response.ok) {
              const data = await response.json();
              const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
              if (rawText) {
                const parsed = extractJson(rawText);
                if (parsed && typeof parsed.transcript === "string") {
                  return {
                    transcript: parsed.transcript.trim(),
                    provider: `google-gemini (${model})`,
                  };
                }
              }
            } else {
              const errText = await response.text();
              console.warn(`[AI Assistant] Gemini audio transcription response error (${model}):`, response.status, errText);
            }
          } catch (modelErr) {
            if (modelErr.name === "AbortError") throw modelErr;
            console.warn(`[AI Assistant] Gemini audio transcription notice (${model}):`, modelErr.message);
          }
        }
      } catch (err) {
        if (err.name === "AbortError") throw err;
        console.warn("[AI Assistant] Gemini audio transcription failure:", err.message);
      }
    }

    // No server-side audio transcription provider configured
    return null;
  },

  /**
   * Analyzes visible facial expressions in a captured image using a vision-capable server AI provider.
   * Supports Google Gemini (gemini-3.5-flash) and OpenAI Vision (GPT-4o-mini).
   * Distinguishes failure cases: missing API key, invalid API key, quota/billing, unsupported model, malformed request, network error.
   * Returns non-clinical, cautious observations and emotion metrics.
   * Zero persistent image storage: image buffer is processed in RAM and never written to disk or database.
   */
  async analyzeFaceImage(imageBuffer, mimeType = "image/jpeg", filename = "face-capture.jpg") {
    if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
      throw new Error("Valid image buffer is required for facial analysis");
    }

    const cleanMime = (mimeType || "image/jpeg").toLowerCase().split(";")[0].trim();
    const prompt = `You are a supportive, cautious wellness assistant analyzing visible facial expressions in a captured image for personal reflection.
IMPORTANT SAFETY GUIDELINES:
- Provide non-diagnostic observations about visible facial expressions only (e.g. brow tension, smile, eye tension, jaw position).
- Do NOT make clinical psychiatric diagnoses or definitive claims about internal mental states.
- Be supportive, cautious, and empathetic.
Return a valid JSON object matching:
{
  "dominant_emotion": "happy" | "calm" | "neutral" | "anxious" | "sad" | "stressed" | "angry",
  "confidence": number (0-100),
  "stress_level": number (1-10),
  "mood_score": number (1-10),
  "observations": "detailed supportive observations about visible facial cues detected",
  "recommendations": ["recommendation 1", "recommendation 2", "recommendation 3"]
}`;

    // 1. Google Gemini Vision
    if (process.env.GEMINI_API_KEY) {
      let lastError = null;

      for (const model of GEMINI_CANDIDATE_MODELS) {
        try {
          // Safe diagnostic logging: records model and byte size (never logs key, image, or user data)
          console.log(`[AI Assistant] Analyzing face image via Google Gemini (model: ${model}, size: ${imageBuffer.length} bytes)`);

          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      {
                        inlineData: {
                          mimeType: cleanMime,
                          data: imageBuffer.toString("base64"),
                        },
                      },
                      { text: prompt },
                    ],
                  },
                ],
                generationConfig: { responseMimeType: "application/json" },
              }),
            }
          );

          if (response.ok) {
            const data = await response.json();
            const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
            const parsed = extractJson(rawJson);

            if (parsed && typeof parsed.dominant_emotion === "string") {
              const emotion = parsed.dominant_emotion.toLowerCase();
              const confidence = Math.min(100, Math.max(0, parseFloat(parsed.confidence) || 75));
              const stressLevel = Math.min(10, Math.max(1, parseFloat(parsed.stress_level) || 5));
              const moodScore = Math.min(10, Math.max(1, parseFloat(parsed.mood_score) || 5));
              const observations = parsed.observations || "Visible facial expressions observed.";
              const recommendations = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];

              // Safe success log
              console.log(`[AI Assistant] Gemini Vision success (model: ${model}, dominantEmotion: ${emotion}, confidence: ${confidence})`);

              return {
                success: true,
                dominant_emotion: emotion,
                confidence,
                stress_level: stressLevel,
                mood_score: moodScore,
                observations,
                recommendations,
                visionProvider: "google-gemini",
                disclaimer: CLINICAL_DISCLAIMER,
              };
            }
          }

          // Handle non-200 responses with safe sanitized categorization
          let errorData = null;
          try {
            errorData = (await response.json())?.error;
          } catch {
            errorData = { message: await response.text() };
          }

          const categorized = categorizeGeminiError(response.status, errorData, null);
          lastError = categorized;

          // Safe diagnostic logging: records HTTP status & sanitized error category
          // NEVER logs API keys, image content, or sensitive user info
          console.warn(
            `[AI Assistant] Gemini Vision error: status=${response.status}, model=${model}, category=${categorized.category}, code=${categorized.code}`
          );

          // If the model is temporarily unavailable (503), try candidate fallback model; otherwise break
          if (response.status !== 503) {
            break;
          }
        } catch (err) {
          const categorized = categorizeGeminiError(null, null, err);
          lastError = categorized;
          console.warn(`[AI Assistant] Gemini Vision network error: category=network_error, message="${err.message}"`);
          break;
        }
      }

      if (lastError) {
        return {
          success: false,
          error: lastError,
        };
      }
    }

    // 2. OpenAI Vision (GPT-4o / GPT-4o-mini)
    if (process.env.OPENAI_API_KEY) {
      try {
        console.log(`[AI Assistant] Analyzing face image via OpenAI Vision (size: ${imageBuffer.length} bytes)`);
        const response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: prompt },
                  {
                    type: "image_url",
                    image_url: {
                      url: `data:${cleanMime};base64,${imageBuffer.toString("base64")}`,
                    },
                  },
                ],
              },
            ],
            response_format: { type: "json_object" },
          }),
        });

        if (response.ok) {
          const data = await response.json();
          const content = data.choices?.[0]?.message?.content;
          const parsed = extractJson(content);
          if (parsed && typeof parsed.dominant_emotion === "string") {
            const emotion = parsed.dominant_emotion.toLowerCase();
            return {
              success: true,
              dominant_emotion: emotion,
              confidence: Math.min(100, Math.max(0, parseFloat(parsed.confidence) || 75)),
              stress_level: Math.min(10, Math.max(1, parseFloat(parsed.stress_level) || 5)),
              mood_score: Math.min(10, Math.max(1, parseFloat(parsed.mood_score) || 5)),
              observations: parsed.observations || "Visible facial expressions observed.",
              recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : [],
              visionProvider: "openai-vision",
              disclaimer: CLINICAL_DISCLAIMER,
            };
          }
        } else {
          const errText = await response.text();
          console.warn("[AI Assistant] OpenAI Vision response error:", response.status, errText);
        }
      } catch (err) {
        console.warn("[AI Assistant] OpenAI Vision failure:", err.message);
      }
    }

    // 3. No vision-capable provider configured
    return {
      success: false,
      error: {
        category: "missing_api_key",
        code: "MISSING_API_KEY",
        status: 422,
        message:
          "Facial expression image analysis is currently unavailable. Please configure GEMINI_API_KEY or OPENAI_API_KEY with vision capabilities on the server.",
      },
    };
  },

  /**
   * Generates natural speech audio for the AI companion using Google Gemini's audio models.
   * Cleans markdown formatting and falls back safely to null if provider is unavailable.
   */
  async generateSpeechAudio(text, options = {}) {
    if (!text || typeof text !== "string") return null;

    // Fast-path circuit breaker: if currently in 429 quota cooldown, immediately fallback to client speech
    if (Date.now() < ttsCooldownUntil) {
      lastTtsDiagnostics = {
        lastAttemptAt: Date.now(),
        lastSuccess: false,
        lastModel: null,
        lastVoice: options.voiceName || "Kore",
        lastFailureReason: "rate_limit_cooldown_429",
        cooldownActive: true,
      };
      return null;
    }

    const cleanText = text
      .replace(/[*_#`~•]/g, "")
      .replace(/\n+/g, " ")
      .trim();

    if (!cleanText) return null;

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      lastTtsDiagnostics = {
        lastAttemptAt: Date.now(),
        lastSuccess: false,
        lastModel: null,
        lastVoice: options.voiceName || "Kore",
        lastFailureReason: "missing_gemini_key",
        cooldownActive: false,
      };
      return null;
    }

    const candidateModels = [
      "gemini-3.8-flash-lite-tts",
      "gemini-3.8-flash-tts",
      "gemini-3.1-flash-tts-preview",
    ];

    const voiceName = options.voiceName || "Kore";
    // 4000ms live-call timeout avoids premature fallbacks under normal network jitter
    const timeoutMs = options.isLiveCall ? 4000 : 5000;

    for (const model of candidateModels) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        // Attempt streaming synthesis first for faster audio chunk availability
        const streamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${geminiKey}`;
        let response = null;
        let isStreamSuccess = false;
        let audioBase64 = null;
        let mimeType = "audio/wav";

        try {
          const streamRes = await fetch(streamUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ parts: [{ text: cleanText.substring(0, 500) }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName,
                    },
                  },
                },
              },
            }),
          });

          if (streamRes.ok) {
            let pcmBuffers = [];
            let streamMime = "";
            let buffer = "";

            for await (const rawChunk of streamRes.body) {
              buffer += Buffer.from(rawChunk).toString("utf-8");
              const lines = buffer.split("\n");
              buffer = lines.pop(); // Keep incomplete line in buffer

              for (const line of lines) {
                if (line.startsWith("data: ")) {
                  const jsonStr = line.substring(6).trim();
                  if (jsonStr) {
                    try {
                      const eventData = JSON.parse(jsonStr);
                      const part = eventData.candidates?.[0]?.content?.parts?.[0];
                      if (part?.inlineData?.data) {
                        const chunkData = part.inlineData.data;
                        streamMime = part.inlineData.mimeType || streamMime || "audio/wav";
                        pcmBuffers.push(Buffer.from(chunkData, "base64"));
                      }
                    } catch {
                      // ignore parse errors on individual stream chunks
                    }
                  }
                }
              }
            }

            if (pcmBuffers.length > 0) {
              const combinedPcm = Buffer.concat(pcmBuffers);
              if (streamMime.toLowerCase().includes("l16") || streamMime.toLowerCase().includes("pcm")) {
                const wavBuf = pcmToWav(combinedPcm, 24000, 1);
                audioBase64 = wavBuf.toString("base64");
                mimeType = "audio/wav";
              } else {
                audioBase64 = combinedPcm.toString("base64");
                mimeType = streamMime || "audio/wav";
              }
              isStreamSuccess = true;
            }
          } else if (streamRes.status === 429) {
            console.warn(`[AI Assistant] Gemini TTS rate limit (429) on ${model}. Enabling 20s cooldown.`);
            ttsCooldownUntil = Date.now() + 20000;
            lastTtsDiagnostics = {
              lastAttemptAt: Date.now(),
              lastSuccess: false,
              lastModel: model,
              lastVoice: voiceName,
              lastFailureReason: "rate_limit_429",
              cooldownActive: true,
            };
            clearTimeout(timeoutId);
            continue;
          }
        } catch (streamErr) {
          if (streamErr.name === "AbortError") {
            lastTtsDiagnostics.lastFailureReason = "timeout";
          }
          console.debug(`[AI Assistant] Stream TTS notice for ${model}:`, streamErr.message);
        }

        if (isStreamSuccess && audioBase64) {
          clearTimeout(timeoutId);
          lastTtsDiagnostics = {
            lastAttemptAt: Date.now(),
            lastSuccess: true,
            lastModel: model,
            lastVoice: voiceName,
            lastFailureReason: null,
            cooldownActive: false,
          };
          return {
            success: true,
            audioBase64,
            mimeType,
            model,
            provider: "google-gemini-tts",
            voiceName,
            isStreamed: true,
          };
        }

        // Fallback to standard generateContent if stream did not return audio
        const standardUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
        response = await fetch(standardUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: cleanText.substring(0, 500) }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
          }),
        });
        clearTimeout(timeoutId);

        if (response.ok) {
          const data = await response.json();
          const part = data.candidates?.[0]?.content?.parts?.[0];
          if (part?.inlineData?.data) {
            audioBase64 = part.inlineData.data;
            mimeType = part.inlineData.mimeType || "audio/wav";

            // If raw L16 PCM returned by Gemini, package into standard RIFF WAV container
            if (mimeType.toLowerCase().includes("l16") || mimeType.toLowerCase().includes("pcm")) {
              const rawPcm = Buffer.from(audioBase64, "base64");
              const wavBuf = pcmToWav(rawPcm, 24000, 1);
              audioBase64 = wavBuf.toString("base64");
              mimeType = "audio/wav";
            }

            lastTtsDiagnostics = {
              lastAttemptAt: Date.now(),
              lastSuccess: true,
              lastModel: model,
              lastVoice: voiceName,
              lastFailureReason: null,
              cooldownActive: false,
            };

            return {
              success: true,
              audioBase64,
              mimeType,
              model,
              provider: "google-gemini-tts",
              voiceName,
              isStreamed: false,
            };
          }
        } else if (response.status === 429) {
          console.warn(`[AI Assistant] Gemini TTS rate limit (429) on ${model}. Enabling 20s cooldown for instant fallback.`);
          ttsCooldownUntil = Date.now() + 20000;
          lastTtsDiagnostics = {
            lastAttemptAt: Date.now(),
            lastSuccess: false,
            lastModel: model,
            lastVoice: voiceName,
            lastFailureReason: "rate_limit_429",
            cooldownActive: true,
          };
          continue;
        }
      } catch (err) {
        if (err.name === "AbortError") {
          lastTtsDiagnostics.lastFailureReason = "timeout";
        } else if (!lastTtsDiagnostics.lastFailureReason) {
          lastTtsDiagnostics.lastFailureReason = "network_error";
        }
        console.warn(`[AI Assistant] Speech audio generation notice (${model}):`, err.message);
      }
    }

    if (!lastTtsDiagnostics.lastFailureReason) {
      lastTtsDiagnostics.lastFailureReason = "models_exhausted";
    }

    return null;
  },

  /**
   * Returns current privacy-safe TTS diagnostic metadata without leaking keys or conversation text.
   */
  getLastTtsDiagnostics() {
    return {
      ...lastTtsDiagnostics,
      cooldownActive: Date.now() < ttsCooldownUntil,
      cooldownRemainingMs: Math.max(0, ttsCooldownUntil - Date.now()),
    };
  },
};

export default aiService;
