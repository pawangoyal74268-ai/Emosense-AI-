import { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Moon,
  Sun,
  ShieldCheck,
  User,
  LogOut,
  LogIn,
  Heart,
  Brain,
  Trash2,
  Sparkles,
  RefreshCw,
  AlertCircle,
  Volume2,
  Play,
  Square,
  Check,
  Globe,
} from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { createPageUrl } from "@/utils";
import { useAuth } from "@/lib/AuthContext";
import apiClient from "@/api/apiClient";
import {
  COMPANION_VOICE_CATALOG,
  DEFAULT_VOICE_SETTINGS,
  selectBestBrowserVoice,
  cleanPronunciationForSpeech,
} from "@/utils/transcriptHelper";

export default function Settings() {
  const { user, isAuthenticated, logout, openAuthModal } = useAuth();
  const [darkMode, setDarkMode] = useState(() => {
    return localStorage.getItem("theme") === "dark";
  });

  // Long-Term AI Memory state
  const [memories, setMemories] = useState([]);
  const [isLoadingMemories, setIsLoadingMemories] = useState(false);
  const [memoryError, setMemoryError] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [isClearing, setIsClearing] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  // AI Voice Identity & Pronunciation state
  const [voiceSettings, setVoiceSettings] = useState(() => {
    try {
      const saved = localStorage.getItem("emosense_voice_settings");
      if (saved) return { ...DEFAULT_VOICE_SETTINGS, ...JSON.parse(saved) };
    } catch {}
    return { ...DEFAULT_VOICE_SETTINGS };
  });
  const [activeGenderTab, setActiveGenderTab] = useState(
    voiceSettings.voiceGender || "female"
  );
  const [previewingVoiceId, setPreviewingVoiceId] = useState(null);
  const [previewingMode, setPreviewingMode] = useState(null); // "neural" | "fallback"
  const [isSavingVoice, setIsSavingVoice] = useState(false);
  const audioPreviewRef = useRef(null);

  useEffect(() => {
    localStorage.setItem("theme", darkMode ? "dark" : "light");
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  const fetchMemories = useCallback(async () => {
    if (!isAuthenticated) {
      setMemories([]);
      return;
    }
    setIsLoadingMemories(true);
    setMemoryError(null);
    try {
      const res = await apiClient.memory.list();
      if (res && Array.isArray(res.memories)) {
        setMemories(res.memories);
      } else {
        setMemories([]);
      }
    } catch (err) {
      console.warn("[Settings] Failed to fetch memories:", err);
      setMemoryError("Could not load AI memories. Please try again.");
    } finally {
      setIsLoadingMemories(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    fetchMemories();
  }, [fetchMemories]);

  // Load user voice preferences from backend if authenticated
  useEffect(() => {
    let isMounted = true;
    const loadVoiceSettings = async () => {
      if (!isAuthenticated) return;
      try {
        const res = await apiClient.voice.getSettings();
        if (isMounted && res && res.settings) {
          setVoiceSettings((prev) => {
            const merged = { ...prev, ...res.settings };
            try {
              localStorage.setItem("emosense_voice_settings", JSON.stringify(merged));
            } catch {}
            return merged;
          });
          if (res.settings.voiceGender) {
            setActiveGenderTab(res.settings.voiceGender);
          }
        }
      } catch (err) {
        console.debug("[Settings] Voice settings load notice:", err.message);
      }
    };
    loadVoiceSettings();
    return () => {
      isMounted = false;
      if (audioPreviewRef.current) {
        audioPreviewRef.current.pause();
        audioPreviewRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [isAuthenticated]);

  const stopAllAudioPreviews = useCallback(() => {
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setPreviewingVoiceId(null);
    setPreviewingMode(null);
  }, []);

  const getMatchedFallbackVoice = useCallback(
    (persona) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
      const voices = window.speechSynthesis.getVoices();
      const targetLang =
        voiceSettings.englishAccent === "en-us"
          ? "en-US"
          : voiceSettings.englishAccent === "en-gb"
          ? "en-GB"
          : "en-IN";
      return selectBestBrowserVoice(voices, {
        targetLang,
        gender: persona.gender,
        accent: voiceSettings.englishAccent,
      });
    },
    [voiceSettings.englishAccent]
  );

  const fallbackBrowserPreview = useCallback(
    (persona, sampleText) => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const chosenVoice = getMatchedFallbackVoice(persona);
        const utterance = new SpeechSynthesisUtterance(sampleText);
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang;
        }
        utterance.rate = voiceSettings.speechSpeed || 1.0;
        utterance.onend = () => {
          setPreviewingVoiceId(null);
          setPreviewingMode(null);
        };
        utterance.onerror = () => {
          setPreviewingVoiceId(null);
          setPreviewingMode(null);
        };
        window.speechSynthesis.speak(utterance);
      } else {
        setPreviewingVoiceId(null);
        setPreviewingMode(null);
      }
    },
    [getMatchedFallbackVoice, voiceSettings.speechSpeed]
  );

  const handlePlayNeuralPreview = useCallback(
    async (persona) => {
      // Toggle off if currently previewing this voice in neural mode
      if (previewingVoiceId === persona.id && previewingMode === "neural") {
        stopAllAudioPreviews();
        return;
      }

      stopAllAudioPreviews();
      setPreviewingVoiceId(persona.id);
      setPreviewingMode("neural");
      const sampleText = cleanPronunciationForSpeech(persona.samplePhrase, "en-IN");

      try {
        const res = await apiClient.voice.getPreview({
          voiceName: persona.name,
          text: sampleText,
          speechLanguage: "en-IN",
        });

        if (res && res.audioBase64) {
          const audio = new Audio(`data:${res.mimeType || "audio/wav"};base64,${res.audioBase64}`);
          audioPreviewRef.current = audio;
          audio.onended = () => {
            setPreviewingVoiceId(null);
            setPreviewingMode(null);
            audioPreviewRef.current = null;
          };
          audio.onerror = () => {
            toast.info("Neural audio playback issue. Switching to browser fallback preview.");
            fallbackBrowserPreview(persona, sampleText);
          };
          await audio.play();
          return;
        } else if (res && res.fallback) {
          toast.info("Gemini TTS in rate-limit cooldown; previewing via local browser fallback voice.");
          fallbackBrowserPreview(persona, sampleText);
          return;
        }
      } catch (err) {
        console.warn("[Settings] Gemini voice preview notice:", err.message);
        toast.info("Gemini TTS unavailable; previewing via local browser fallback voice.");
      }

      fallbackBrowserPreview(persona, sampleText);
    },
    [previewingVoiceId, previewingMode, stopAllAudioPreviews, fallbackBrowserPreview]
  );

  const handlePlayFallbackPreview = useCallback(
    (persona) => {
      // Toggle off if currently previewing this voice in fallback mode
      if (previewingVoiceId === persona.id && previewingMode === "fallback") {
        stopAllAudioPreviews();
        return;
      }

      stopAllAudioPreviews();
      setPreviewingVoiceId(persona.id);
      setPreviewingMode("fallback");
      const sampleText = cleanPronunciationForSpeech(persona.samplePhrase, "en-IN");
      const matched = getMatchedFallbackVoice(persona);
      if (matched) {
        toast.info(`Playing browser fallback voice: ${matched.name}`);
      }
      fallbackBrowserPreview(persona, sampleText);
    },
    [previewingVoiceId, previewingMode, stopAllAudioPreviews, getMatchedFallbackVoice, fallbackBrowserPreview]
  );

  // Maintain alias for any legacy callers
  const handlePlayPreview = handlePlayNeuralPreview;

  const handleSelectVoice = (persona) => {
    setVoiceSettings((prev) => ({
      ...prev,
      geminiVoice: persona.id,
      voiceGender: persona.gender,
      speakingStyle: persona.style || prev.speakingStyle,
    }));
  };

  const handleSaveVoiceSettings = async () => {
    setIsSavingVoice(true);
    try {
      localStorage.setItem("emosense_voice_settings", JSON.stringify(voiceSettings));
      if (isAuthenticated) {
        await apiClient.voice.updateSettings(voiceSettings);
      }
      toast.success(
        `AI voice saved as ${voiceSettings.geminiVoice} (${voiceSettings.voiceGender === "female" ? "Female" : "Male"})`
      );
    } catch (err) {
      console.error("[Settings] Failed to save voice settings:", err);
      toast.error("Failed to sync voice settings to account. Stored locally.");
    } finally {
      setIsSavingVoice(false);
    }
  };

  const handleDeleteMemory = async (id) => {
    setDeletingId(id);
    try {
      await apiClient.memory.delete(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      console.error("[Settings] Failed to delete memory:", err);
      alert("Failed to delete memory. Please try again.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAllMemories = async () => {
    setIsClearing(true);
    try {
      await apiClient.memory.clearAll();
      setMemories([]);
      setShowClearConfirm(false);
    } catch (err) {
      console.error("[Settings] Failed to clear all memories:", err);
      alert("Failed to clear memories. Please try again.");
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-5">
      {/* Header */}
      <div className="flex items-center gap-3.5">
        <Link to={createPageUrl("Home")}>
          <button
            className="w-10 h-10 rounded-2xl bg-white dark:bg-white/10 border border-[#E9EAE7] dark:border-white/10 flex items-center justify-center text-[#182B2A] dark:text-white hover:border-[#245746]/40 transition-colors shadow-sm active:scale-95"
            aria-label="Back to Home"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        </Link>
        <div>
          <h1 className="text-2xl font-heading font-bold text-[#182B2A] dark:text-white">
            Profile & Settings
          </h1>
          <p className="text-xs sm:text-sm text-[#697681] dark:text-white/60">
            Account preferences, security, and application display
          </p>
        </div>
      </div>

      {/* Account Profile Card */}
      <div className="space-y-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[#697681] dark:text-white/50 px-1">
          Account Profile
        </span>
        <div className="card-wellness p-5 space-y-4">
          {isAuthenticated ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-[#245746] text-[#DDE8DF] flex items-center justify-center font-bold text-lg shadow-sm">
                  {(user?.name || user?.email || "U")[0].toUpperCase()}
                </div>
                <div>
                  <p className="font-heading font-bold text-sm text-[#182B2A] dark:text-white">
                    {user?.name || "EmoSense Member"}
                  </p>
                  <p className="text-xs text-[#697681] dark:text-white/60">{user?.email}</p>
                  <span className="inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#DDE8DF] text-[#245746] dark:bg-white/15 dark:text-[#88c5ad]">
                    HTTP-Only Session
                  </span>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={logout}
                className="rounded-2xl border-[#E9EAE7] dark:border-white/10 text-rose-600 hover:bg-rose-50 text-xs font-semibold h-10 px-3.5"
              >
                <LogOut className="w-3.5 h-3.5 mr-1.5" />
                Sign Out
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 flex items-center justify-center text-[#697681]">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-bold text-xs sm:text-sm text-[#182B2A] dark:text-white">Guest Visitor</p>
                  <p className="text-[11px] text-[#697681] dark:text-white/60">
                    Sign in to sync your mood check-ins & appointments.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                onClick={openAuthModal}
                className="rounded-2xl bg-[#245746] hover:bg-[#1d4839] text-white text-xs font-bold h-10 px-4"
              >
                <LogIn className="w-3.5 h-3.5 mr-1.5" />
                Sign In
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* AI Long-Term Memory Section */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#697681] dark:text-white/50">
            What EmoSense Remembers (AI Memory)
          </span>
          {isAuthenticated && memories.length > 0 && !showClearConfirm && (
            <button
              onClick={() => setShowClearConfirm(true)}
              className="text-[11px] font-bold text-rose-600 hover:text-rose-700 dark:text-rose-400 hover:underline flex items-center gap-1 transition-colors"
            >
              <Trash2 className="w-3 h-3" />
              Clear All
            </button>
          )}
        </div>

        <div className="card-wellness p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 flex items-center justify-center text-[#245746] dark:text-[#88c5ad] flex-shrink-0">
              <Brain className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-xs sm:text-sm text-[#182B2A] dark:text-white">
                Personalized Long-Term Memory
              </p>
              <p className="text-[11px] text-[#697681] dark:text-white/60 mt-0.5 leading-relaxed">
                EmoSense remembers non-sensitive personal context (such as your current projects, learning goals, and conversation preferences) to provide continuity across different chat sessions.
              </p>
            </div>
            {isAuthenticated && (
              <button
                onClick={fetchMemories}
                disabled={isLoadingMemories}
                title="Refresh memories"
                aria-label="Refresh memories"
                className="p-1.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-[#697681] dark:text-white/60 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMemories ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>

          {!isAuthenticated ? (
            <div className="p-3.5 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 text-center">
              <p className="text-xs text-[#697681] dark:text-white/60">
                Sign in to view and manage your personalized AI memories.
              </p>
            </div>
          ) : (
            <>
              {/* Clear confirmation alert banner */}
              {showClearConfirm && (
                <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 space-y-2">
                  <div className="flex items-start gap-2 text-rose-700 dark:text-rose-300">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <p className="text-xs font-semibold">
                      Are you sure you want to clear all remembered facts? This cannot be undone.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-1 justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowClearConfirm(false)}
                      className="text-xs h-8 px-3 text-[#697681] hover:text-[#182B2A]"
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      onClick={handleClearAllMemories}
                      disabled={isClearing}
                      className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold h-8 px-3 rounded-xl"
                    >
                      {isClearing ? "Clearing..." : "Yes, Clear All"}
                    </Button>
                  </div>
                </div>
              )}

              {/* Memory List or States */}
              {isLoadingMemories && memories.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#697681] dark:text-white/50 flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#245746] dark:text-[#88c5ad]" />
                  Loading your AI memories...
                </div>
              ) : memoryError ? (
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 text-xs">
                  {memoryError}
                </div>
              ) : memories.length === 0 ? (
                <div className="p-4 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 text-center space-y-1.5">
                  <Sparkles className="w-5 h-5 mx-auto text-[#245746] dark:text-[#88c5ad]" />
                  <p className="text-xs font-bold text-[#182B2A] dark:text-white">
                    No saved memories yet
                  </p>
                  <p className="text-[11px] text-[#697681] dark:text-white/50 max-w-xs mx-auto">
                    When you talk to EmoSense about ongoing projects, study goals, or preferences, important facts will appear here to personalize future conversations.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {memories.map((mem) => (
                    <div
                      key={mem.id}
                      className="p-3 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 flex items-start justify-between gap-3 group hover:border-[#245746]/30 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#DDE8DF] text-[#245746] dark:bg-white/15 dark:text-[#88c5ad]">
                            {mem.category || "fact"}
                          </span>
                          <span className="text-[10px] text-[#697681] dark:text-white/40">
                            {new Date(mem.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="text-xs text-[#182B2A] dark:text-white leading-relaxed break-words">
                          {mem.content}
                        </p>
                      </div>
                      <button
                        onClick={() => handleDeleteMemory(mem.id)}
                        disabled={deletingId === mem.id}
                        title="Delete this memory"
                        aria-label="Delete this memory"
                        className="p-1.5 rounded-xl text-[#697681] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 dark:text-white/50 transition-colors flex-shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Privacy safeguards note */}
              <div className="pt-2 border-t border-[#E9EAE7] dark:border-white/10 flex items-start gap-2 text-[10px] text-[#697681] dark:text-white/50">
                <ShieldCheck className="w-3.5 h-3.5 text-[#245746] dark:text-[#88c5ad] flex-shrink-0 mt-0.5" />
                <p>
                  <strong>Privacy Safeguards:</strong> Passwords, API keys, and sensitive health diagnoses are strictly excluded from persistent memory. You can ask EmoSense to &ldquo;forget that&rdquo; in chat at any time.
                </p>
              </div>
            </>
          )}
        </div>
      </div>

      {/* AI Voice Identity & Pronunciation Section */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#697681] dark:text-white/50">
            Voice Identity & Pronunciation
          </span>
          <span className="text-[10px] font-semibold text-[#245746] dark:text-[#88c5ad] bg-[#DDE8DF] dark:bg-white/10 px-2 py-0.5 rounded-full">
            Active: {voiceSettings.geminiVoice} ({voiceSettings.voiceGender === "female" ? "Female" : "Male"})
          </span>
        </div>

        <div className="card-wellness p-5 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 flex items-center justify-center text-[#245746] dark:text-[#88c5ad] flex-shrink-0">
              <Volume2 className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-xs sm:text-sm text-[#182B2A] dark:text-white">
                Companion Voice Identity
              </p>
              <p className="text-[11px] text-[#697681] dark:text-white/60">
                Choose a consistent voice persona, gender, and English accent. Persisted across calls and devices.
              </p>
            </div>
          </div>

          {/* Male / Female Gender Selection Tabs */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#182B2A] dark:text-white">
              Voice Gender
            </label>
            <div className="grid grid-cols-2 gap-2 bg-[#F7F5F0] dark:bg-white/5 p-1 rounded-2xl">
              <button
                type="button"
                onClick={() => {
                  setActiveGenderTab("female");
                  if (voiceSettings.voiceGender !== "female") {
                    setVoiceSettings((prev) => ({
                      ...prev,
                      voiceGender: "female",
                      geminiVoice: "Aoede",
                    }));
                  }
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                  activeGenderTab === "female"
                    ? "bg-white dark:bg-white/15 text-[#245746] dark:text-white shadow-sm"
                    : "text-[#697681] dark:text-white/60 hover:text-[#182B2A]"
                }`}
              >
                Female Voices
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveGenderTab("male");
                  if (voiceSettings.voiceGender !== "male") {
                    setVoiceSettings((prev) => ({
                      ...prev,
                      voiceGender: "male",
                      geminiVoice: "Puck",
                    }));
                  }
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                  activeGenderTab === "male"
                    ? "bg-white dark:bg-white/15 text-[#245746] dark:text-white shadow-sm"
                    : "text-[#697681] dark:text-white/60 hover:text-[#182B2A]"
                }`}
              >
                Male Voices
              </button>
            </div>
          </div>

          {/* Voice Personas Grid */}
          <div className="space-y-2.5">
            <label className="text-xs font-bold text-[#182B2A] dark:text-white">
              Available {activeGenderTab === "female" ? "Female" : "Male"} Voices
            </label>
            <div className="space-y-2">
              {COMPANION_VOICE_CATALOG.filter((v) => v.gender === activeGenderTab).map((persona) => {
                const isSelected = voiceSettings.geminiVoice === persona.id;
                const isNeuralPreviewing = previewingVoiceId === persona.id && previewingMode === "neural";
                const isFallbackPreviewing = previewingVoiceId === persona.id && previewingMode === "fallback";
                const fallbackVoice = getMatchedFallbackVoice(persona);

                return (
                  <div
                    key={persona.id}
                    onClick={() => handleSelectVoice(persona)}
                    className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isSelected
                        ? "border-[#245746] bg-[#DDE8DF]/30 dark:bg-[#245746]/20 dark:border-[#88c5ad]"
                        : "border-[#E9EAE7] dark:border-white/10 hover:border-[#245746]/40 bg-white dark:bg-white/5"
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center mt-0.5 border flex-shrink-0 transition-colors ${
                          isSelected
                            ? "border-[#245746] bg-[#245746] text-white dark:border-[#88c5ad] dark:bg-[#88c5ad] dark:text-[#182B2A]"
                            : "border-[#697681]/40"
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-xs sm:text-sm text-[#182B2A] dark:text-white">
                            {persona.title}
                          </p>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#F7F5F0] dark:bg-white/10 text-[#697681] dark:text-white/60">
                            {persona.style}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#697681] dark:text-white/60 mt-0.5 line-clamp-1">
                          {persona.description}
                        </p>
                        {fallbackVoice && (
                          <p className="text-[10px] text-gray-500 dark:text-white/50 mt-0.5 flex items-center gap-1 font-mono">
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                            Fallback Voice: {fallbackVoice.name}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0 self-end sm:self-auto">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePlayNeuralPreview(persona);
                        }}
                        className={`h-8 px-2.5 rounded-xl text-xs font-bold gap-1 transition-colors ${
                          isNeuralPreviewing
                            ? "bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/40 dark:border-rose-800"
                            : "border-[#E9EAE7] dark:border-white/10 text-[#245746] dark:text-[#88c5ad] hover:bg-[#DDE8DF]/40"
                        }`}
                        title="Preview Gemini neural voice"
                        aria-label={`Preview ${persona.name} neural voice`}
                      >
                        {isNeuralPreviewing ? (
                          <>
                            <Square className="w-3 h-3 fill-current" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3 fill-current" />
                            <span>Neural</span>
                          </>
                        )}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePlayFallbackPreview(persona);
                        }}
                        className={`h-8 px-2.5 rounded-xl text-xs font-semibold gap-1 transition-colors ${
                          isFallbackPreviewing
                            ? "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:border-amber-800"
                            : "border-[#E9EAE7] dark:border-white/10 text-gray-600 dark:text-white/70 hover:bg-gray-100 dark:hover:bg-white/10"
                        }`}
                        title="Preview local browser fallback voice"
                        aria-label={`Preview ${persona.name} browser fallback voice`}
                      >
                        {isFallbackPreviewing ? (
                          <>
                            <Square className="w-2.5 h-2.5 fill-current" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3" />
                            <span>Fallback</span>
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Accent & Language Preferences */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E9EAE7] dark:border-white/10">
            {/* English Accent Preference */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#182B2A] dark:text-white flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#245746] dark:text-[#88c5ad]" />
                English Accent Preference
              </label>
              <select
                value={voiceSettings.englishAccent || "auto"}
                onChange={(e) =>
                  setVoiceSettings((prev) => ({
                    ...prev,
                    englishAccent: e.target.value,
                  }))
                }
                className="w-full text-xs font-medium py-2 px-3 rounded-xl bg-white dark:bg-white/10 border border-[#E9EAE7] dark:border-white/10 text-[#182B2A] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#245746]"
              >
                <option value="auto">Auto (Language-Appropriate)</option>
                <option value="en-IN">Indian English (en-IN)</option>
                <option value="en-US">American English (en-US)</option>
                <option value="en-GB">British English (en-GB)</option>
              </select>
            </div>

            {/* Speaking Style */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#182B2A] dark:text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#245746] dark:text-[#88c5ad]" />
                Speaking Style Delivery
              </label>
              <select
                value={voiceSettings.speakingStyle || "natural"}
                onChange={(e) =>
                  setVoiceSettings((prev) => ({
                    ...prev,
                    speakingStyle: e.target.value,
                  }))
                }
                className="w-full text-xs font-medium py-2 px-3 rounded-xl bg-white dark:bg-white/10 border border-[#E9EAE7] dark:border-white/10 text-[#182B2A] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#245746]"
              >
                <option value="natural">Natural (Conversational)</option>
                <option value="warm">Warm (Empathetic & Soothing)</option>
                <option value="professional">Professional (Clear & Articulate)</option>
              </select>
            </div>
          </div>

          {/* Multilingual Pronunciation Notice */}
          <div className="p-3 rounded-xl bg-[#F7F5F0] dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 text-[11px] text-[#697681] dark:text-white/60 leading-relaxed">
            <p>
              <strong>Multilingual Delivery:</strong> For Hindi (Devanagari) and Hinglish code-switching, the companion uses native phoneme delivery without forcing an unnatural English accent.
            </p>
          </div>

          {/* Save Voice Settings Button */}
          <div className="flex justify-end pt-2">
            <Button
              onClick={handleSaveVoiceSettings}
              disabled={isSavingVoice}
              className="rounded-2xl bg-[#245746] hover:bg-[#1d4839] text-white text-xs font-bold h-10 px-5 gap-1.5 shadow-sm"
            >
              <Check className="w-4 h-4" />
              {isSavingVoice ? "Saving Preference..." : "Save Voice Identity"}
            </Button>
          </div>
        </div>
      </div>

      {/* Appearance & Theme */}
      <div className="space-y-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[#697681] dark:text-white/50 px-1">
          Appearance
        </span>
        <div className="card-wellness p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 flex items-center justify-center text-[#182B2A] dark:text-white">
                {darkMode ? <Moon className="w-5 h-5 text-indigo-400" /> : <Sun className="w-5 h-5 text-amber-500" />}
              </div>
              <div>
                <p className="font-bold text-xs sm:text-sm text-[#182B2A] dark:text-white">Theme Mode</p>
                <p className="text-[11px] text-[#697681] dark:text-white/60">
                  {darkMode ? "Dark forest theme active" : "Warm ivory theme active"}
                </p>
              </div>
            </div>
            <Switch checked={darkMode} onCheckedChange={setDarkMode} aria-label="Toggle dark mode" />
          </div>
        </div>
      </div>

      {/* Security & Clinical Privacy */}
      <div className="space-y-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[#697681] dark:text-white/50 px-1">
          Security & Privacy
        </span>
        <div className="card-wellness p-5 space-y-3.5 text-xs">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-[#245746] dark:text-[#88c5ad] flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-[#182B2A] dark:text-white">Per-User Data Isolation</p>
              <p className="text-[11px] text-[#697681] dark:text-white/60 mt-0.5">
                Every mood check-in, chat session, and personal AI memory is strictly scoped to your private account.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 pt-2 border-t border-[#E9EAE7] dark:border-white/10">
            <Heart className="w-4 h-4 text-[#245746] dark:text-[#88c5ad] flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-[#182B2A] dark:text-white">In-Memory Image & Voice Processing</p>
              <p className="text-[11px] text-[#697681] dark:text-white/60 mt-0.5">
                Camera captures and audio check-ins are evaluated in-memory and never written to permanent disk storage.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Clinical Disclaimer Box */}
      <div className="p-4 rounded-3xl bg-[#F7F5F0] dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 text-center space-y-1">
        <p className="text-xs font-bold text-[#182B2A] dark:text-white">Clinical Disclaimer</p>
        <p className="text-[11px] text-[#697681] dark:text-white/50 leading-relaxed">
          EmoSense AI provides supportive emotional insights for self-awareness. It does not offer clinical diagnoses or psychiatric evaluation. If you are in crisis, please seek immediate professional assistance or emergency health services.
        </p>
      </div>
    </div>
  );
}