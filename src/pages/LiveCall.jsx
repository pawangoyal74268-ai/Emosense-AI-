import { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link, useNavigate } from "react-router-dom";
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  FileText,
  ArrowLeft,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Lock,
  MessageCircle,
  RotateCcw,
  Activity,
  ChevronDown,
  ChevronUp,
  Radio,
  Volume2,
  Send,
  Zap,
  Clock,
  Timer,
  Square,
  Bluetooth,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/AuthContext";
import apiClient from "@/api/apiClient";
import { createPageUrl } from "@/utils";
import AIAvatar from "@/components/call/AIAvatar";
import { cn } from "@/lib/utils";
import {
  getDefaultSpeechLanguage,
  mergeSpeechTranscripts,
  hasContinuingThought,
  isEchoOfAiSpeech,
  getEffectiveSilenceDelay,
  SUPPORTED_SPEECH_LANGUAGES,
  isBluetoothDeviceLabel,
  detectTextLanguage,
  resolveTurnLanguage,
  splitSentencesForSpeech,
  selectBestBrowserVoice,
  findFallbackDevice,
  getSupportedAudioMimeType,
  validateAudioPayload,
  sanitizeSpeechText,
  calculateStageLatencies,
  cleanPronunciationForSpeech,
  DEFAULT_VOICE_SETTINGS,
  COMPANION_VOICE_CATALOG,
  detectVoiceGender,
} from "@/utils/transcriptHelper";

// Re-export core helpers to maintain complete backward-compatibility with tests & external consumers
export {
  getDefaultSpeechLanguage,
  mergeSpeechTranscripts,
  hasContinuingThought,
  isEchoOfAiSpeech,
  getEffectiveSilenceDelay,
  SUPPORTED_SPEECH_LANGUAGES,
  isBluetoothDeviceLabel,
  detectTextLanguage,
  resolveTurnLanguage,
  splitSentencesForSpeech,
  selectBestBrowserVoice,
  findFallbackDevice,
  sanitizeSpeechText,
  calculateStageLatencies,
  cleanPronunciationForSpeech,
  DEFAULT_VOICE_SETTINGS,
  COMPANION_VOICE_CATALOG,
  detectVoiceGender,
};

export default function LiveCall() {
  const { user, isAuthenticated, openAuthModal } = useAuth();
  const navigate = useNavigate();

  // Call Status: "idle" | "connecting" | "listening" | "thinking" | "speaking" | "reconnecting" | "ended" | "error"
  const [callState, setCallState] = useState(
    /** @type {"idle" | "connecting" | "listening" | "thinking" | "speaking" | "reconnecting" | "ended" | "error"} */("idle")
  );
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isTranscriptOpen, setIsTranscriptOpen] = useState(false);
  const [callDuration, setCallDuration] = useState(0);

  // Transcript entries & visible live speech state
  const [transcripts, setTranscripts] = useState([]);
  const [liveCaption, setLiveCaption] = useState("");
  const [liveSpeaker, setLiveSpeaker] = useState(null); // "user" | "companion"
  const [liveInterimText, setLiveInterimText] = useState("");
  const [recordingDurationSec, setRecordingDurationSec] = useState(0);
  const [lastUtteranceDurationSec, setLastUtteranceDurationSec] = useState(null);
  const [turnError, setTurnError] = useState(null); // { message, canRetry }
  const [isUserScrolledUp, setIsUserScrolledUp] = useState(false);

  // Summary state after call ends
  const [savedSessionId, setSavedSessionId] = useState(null);
  const [memoriesLoaded, setMemoriesLoaded] = useState(0);

  // Errors & Diagnostics
  const [micError, setMicError] = useState(null);
  const [cameraError, setCameraError] = useState(null);
  const [connectionError, setConnectionError] = useState(null);
  const [diagnosticStatus, setDiagnosticStatus] = useState("Idle");
  const [isHearingSpeech, setIsHearingSpeech] = useState(false);

  // Visible Microphone & Speech Lifecycle Diagnostic State
  const [micPermissionStatus, setMicPermissionStatus] = useState("checking");
  const [micAudioLevel, setMicAudioLevel] = useState(0); // 0 to 100%
  const [isSpeechRecognitionSupported, setIsSpeechRecognitionSupported] = useState(true);
  const [speechLifecycle, setSpeechLifecycle] = useState({
    initialized: false,
    started: false,
    audioStarted: false,
    soundDetected: false,
    speechDetected: false,
    speechEnded: false,
    audioEnded: false,
    sessionEnded: false,
    sessionCount: 0,
    lastEvent: "idle",
  });
  const [lastRecognitionError, setLastRecognitionError] = useState(null);
  const [interimTranscriptDebug, setInterimTranscriptDebug] = useState("");
  const [finalTranscriptDebug, setFinalTranscriptDebug] = useState("");
  const [lastCommittedTurn, setLastCommittedTurn] = useState(null);
  const [lastAiReply, setLastAiReply] = useState(null);
  const [audioPlaybackStatus, setAudioPlaybackStatus] = useState("Idle");
  const [isDiagnosticPanelOpen, setIsDiagnosticPanelOpen] = useState(false);
  const [speechLanguage, setSpeechLanguage] = useState(getDefaultSpeechLanguage());

  // Latency & Silence Optimization State (Snappy 900ms | Balanced 1500ms | Patient 2000ms)
  const [silenceThresholdMs, setSilenceThresholdMs] = useState(1500);
  const [latencyMetrics, setLatencyMetrics] = useState({
    recogToFirstInterimMs: null,
    lastSpeechToCommitMs: null,
    wsNetworkMs: null,
    aiGenMs: null,
    ttsGenMs: null,
    audioPlayDelayMs: null,
    totalTurnaroundMs: null,
    measuredAt: null,
    ttsProvider: null,
    isStreamed: false,
    stage1SpeechToTranscribedMs: null,
    stage2TranscribedToTextReceivedMs: null,
    stage3TextReceivedToTtsStartMs: null,
    stage4TtsStartToAudioPlayableMs: null,
    stage5AudioPlayableToPlayStartMs: null,
    engine: null,
    model: null,
    voiceIdentifier: null,
    languageSelection: null,
    fallbackReason: null,
  });

  // Audio Input Device & Voice State
  const [availableMics, setAvailableMics] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return localStorage.getItem("emosense_selected_mic_id") || "default";
      } catch {
        return "default";
      }
    }
    return "default";
  });
  const [selectedMicLabel, setSelectedMicLabel] = useState("Default Microphone");
  const [deviceFallbackNotice, setDeviceFallbackNotice] = useState(null);
  const [browserVoices, setBrowserVoices] = useState([]);
  const [recognitionMode, setRecognitionMode] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return localStorage.getItem("emosense_recognition_mode") || "selected-mic";
      } catch {
        return "selected-mic";
      }
    }
    return "selected-mic";
  });
  const [isRecordingUtterance, setIsRecordingUtterance] = useState(false);
  const [transcriptionStatus, setTranscriptionStatus] = useState("idle");

  // Selected device & hardware recorder refs
  const userVoiceSettingsRef = useRef({ ...DEFAULT_VOICE_SETTINGS });
  const selectedMicIdRef = useRef(selectedMicId);
  const selectedMicLabelRef = useRef(selectedMicLabel);
  const recognitionModeRef = useRef(recognitionMode);
  const isRecordingUtteranceRef = useRef(false);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const utteranceStartPerfRef = useRef(0);

  // Load user voice identity preference from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem("emosense_voice_settings");
      if (saved) {
        userVoiceSettingsRef.current = { ...DEFAULT_VOICE_SETTINGS, ...JSON.parse(saved) };
      }
    } catch { }
  }, []);
  const maxUtteranceTimerRef = useRef(null);
  const audioSilenceTimerRef = useRef(null);
  const activeTurnIdRef = useRef(null);
  const isTranscribingTurnRef = useRef(false);
  const recordingTimerRef = useRef(null);
  const transcriptContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const lastUserTurnIdRef = useRef(null);

  useEffect(() => {
    selectedMicIdRef.current = selectedMicId;
  }, [selectedMicId]);

  useEffect(() => {
    selectedMicLabelRef.current = selectedMicLabel;
  }, [selectedMicLabel]);

  useEffect(() => {
    recognitionModeRef.current = recognitionMode;
  }, [recognitionMode]);

  useEffect(() => {
    isRecordingUtteranceRef.current = isRecordingUtterance;
  }, [isRecordingUtterance]);

  // Stable Refs for media, timers, WebSocket, and state guards
  const wsRef = useRef(null);
  const audioRef = useRef(null);
  const recognitionRef = useRef(null);
  const cameraVideoRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const durationTimerRef = useRef(null);
  const speechCommitTimerRef = useRef(null);
  const restartTimeoutRef = useRef(null);
  const pendingTranscriptRef = useRef("");
  const persistedTurnPrefixRef = useRef("");
  const currentSessionFinalsRef = useRef("");
  const isSwitchingLanguageRef = useRef(false);
  const speechLangRef = useRef(getDefaultSpeechLanguage());
  // Latency & Timing Tracking Refs
  const silenceThresholdRef = useRef(1500);
  const recogStartTimeRef = useRef(null);
  const recogToFirstInterimMsRef = useRef(null);
  const hasReceivedInterimRef = useRef(false);
  const lastSpeechEndPerfRef = useRef(null);
  const lastSpeechToCommitMsRef = useRef(null);
  // Audio Context and Metering Refs
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const micStreamRef = useRef(null);
  const audioMeterAnimRef = useRef(null);
  const lastMeterUpdateRef = useRef(0);

  // Check Web Speech API and microphone permissions on mount
  useEffect(() => {
    const hasSR = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    setIsSpeechRecognitionSupported(hasSR);

    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: "microphone" }).then((status) => {
        setMicPermissionStatus(status.state);
        status.onchange = () => {
          setMicPermissionStatus(status.state);
        };
      }).catch(() => {
        setMicPermissionStatus("prompt");
      });
    } else {
      setMicPermissionStatus("prompt");
    }
  }, []);

  // State synchronization refs to prevent stale closure issues and unnecessary re-renders
  const isMountedRef = useRef(true);
  const hasFatalMicErrorRef = useRef(false);
  const isCallActiveRef = useRef(false);
  const isMutedRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isEndingRef = useRef(false);
  const lastSentTextRef = useRef("");
  const lastSentTimeRef = useRef(0);
  const lastAiReplyTextRef = useRef("");
  const lastAiSpeechEndTimeRef = useRef(0);

  // Keep isMutedRef in sync with state
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  // Pre-load user memories count on mount for the idle screen
  useEffect(() => {
    let isMounted = true;
    if (isAuthenticated) {
      apiClient.memory
        .list()
        .then((res) => {
          if (isMounted && res && Array.isArray(res.memories)) {
            setMemoriesLoaded(res.memories.length);
          }
        })
        .catch(() => {
          // Ignore prefetch error
        });
    }
    return () => {
      isMounted = false;
    };
  }, [isAuthenticated]);

  // Format call duration MM:SS
  const formatDuration = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Safe WebSocket sender
  const sendWsMessage = useCallback((msg) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify(msg));
      } catch (err) {
        console.warn("[LiveCall] Failed to send WS frame:", err.message);
      }
    }
  }, []);

  // Stop active companion audio playback
  const stopCompanionAudio = useCallback(() => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch (err) {
        console.debug("[LiveCall] Companion audio pause notice:", err?.message);
      }
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (err) {
        console.debug("[LiveCall] Speech synthesis cancel notice:", err?.message);
      }
    }
    isSpeakingRef.current = false;
  }, []);

  // Clean up Camera tracks
  const stopCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      try {
        cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch (err) {
        console.debug("[LiveCall] Camera track stop notice:", err?.message);
      }
      cameraStreamRef.current = null;
    }
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  }, []);

  // Safely stop utterance recording on selected hardware recorder
  const stopUtteranceRecording = useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (audioSilenceTimerRef.current) {
      clearTimeout(audioSilenceTimerRef.current);
      audioSilenceTimerRef.current = null;
    }
    if (maxUtteranceTimerRef.current) {
      clearTimeout(maxUtteranceTimerRef.current);
      maxUtteranceTimerRef.current = null;
    }
    if (isRecordingUtteranceRef.current) {
      isRecordingUtteranceRef.current = false;
      setIsRecordingUtterance(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        try {
          mediaRecorderRef.current.stop();
        } catch (err) {
          console.warn("[LiveCall:Mic] MediaRecorder stop notice:", err.message);
        }
      }
    }
  }, []);

  // Completes a recorded audio utterance from the selected microphone and submits it to backend
  const handleRecordedUtteranceComplete = useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const turnId = activeTurnIdRef.current;
    const chunks = [...recordedChunksRef.current];
    recordedChunksRef.current = [];

    if (!turnId || chunks.length === 0 || !isCallActiveRef.current || isEndingRef.current) {
      setIsHearingSpeech(false);
      setTranscriptionStatus("idle");
      return;
    }

    const mimeType = mediaRecorderRef.current?.mimeType || "audio/webm";
    const blob = new Blob(chunks, { type: mimeType });
    const utteranceDurationMs = utteranceStartPerfRef.current
      ? Math.round(performance.now() - utteranceStartPerfRef.current)
      : 0;
    const utteranceDurationSec = (utteranceDurationMs / 1000).toFixed(1);
    setLastUtteranceDurationSec(utteranceDurationSec);

    // Reject micro-clips, audio clicks, or accidental pops (< 1200 bytes or < 350ms)
    if (blob.size < 1200 || utteranceDurationMs < 350) {
      console.log(`[LiveCall:Mic] Utterance discarded as brief noise (size: ${blob.size}B, duration: ${utteranceDurationMs}ms)`);
      setIsHearingSpeech(false);
      setTranscriptionStatus("idle");
      setDiagnosticStatus(`Listening to ${selectedMicLabelRef.current}...`);
      return;
    }

    console.log(`[LiveCall:Mic] Utterance captured from selected microphone: ${blob.size} bytes (${mimeType}, duration: ${utteranceDurationMs}ms). Processing base64...`);
    setIsHearingSpeech(false);
    setTranscriptionStatus("transcribing");
    setCallState("thinking");
    isTranscribingTurnRef.current = true;
    setDiagnosticStatus(`Transcribing speech from ${selectedMicLabelRef.current} via Gemini (${utteranceDurationSec}s audio)...`);

    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result;
      if (typeof res !== "string") {
        setIsHearingSpeech(false);
        setTranscriptionStatus("idle");
        isTranscribingTurnRef.current = false;
        return;
      }
      const base64Data = res.split(",")[1];
      if (!base64Data || isEndingRef.current || !isCallActiveRef.current) {
        setTranscriptionStatus("idle");
        isTranscribingTurnRef.current = false;
        return;
      }

      const validation = validateAudioPayload(base64Data, mimeType, 5 * 1024 * 1024);
      if (!validation.isValid) {
        console.warn("[LiveCall:Mic] Audio payload validation failed:", validation.error);
        setTranscriptionStatus("idle");
        isTranscribingTurnRef.current = false;
        return;
      }

      sendWsMessage({
        type: "audio_turn",
        turnId,
        audioBase64: base64Data,
        mimeType,
        speechLanguage: speechLangRef.current || "en-US",
        voiceSettings: userVoiceSettingsRef.current,
        voiceName: userVoiceSettingsRef.current?.geminiVoice || "Kore",
        clientTurnSentAt: Date.now(),
        speechMetrics: {
          lastSpeechToCommitMs: silenceThresholdRef.current || 1500,
          recogToFirstInterimMs: utteranceDurationMs,
        },
      });
    };
    reader.onerror = (err) => {
      console.error("[LiveCall:Mic] FileReader error on audio blob:", err);
      setTranscriptionStatus("idle");
      isTranscribingTurnRef.current = false;
    };
    reader.readAsDataURL(blob);
  }, [sendWsMessage]);

  // Set up MediaRecorder on the active hardware stream
  const setupMediaRecorder = useCallback((stream) => {
    if (typeof window === "undefined" || typeof window.MediaRecorder === "undefined") {
      console.warn("[LiveCall:Mic] MediaRecorder is not supported in this browser; falling back to Web Speech.");
      setRecognitionMode("web-speech");
      recognitionModeRef.current = "web-speech";
      return;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch { }
    }
    mediaRecorderRef.current = null;

    try {
      const isTypeSupported = (mime) => window.MediaRecorder.isTypeSupported(mime);
      const chosenMime = getSupportedAudioMimeType(isTypeSupported);
      const options = chosenMime ? { mimeType: chosenMime } : undefined;

      const recorder = new MediaRecorder(stream, options);
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };
      recorder.onstop = () => {
        handleRecordedUtteranceComplete();
      };
      recorder.onerror = (e) => {
        console.warn("[LiveCall:Mic] MediaRecorder runtime error:", e?.error || e);
        stopUtteranceRecording();
      };

      mediaRecorderRef.current = recorder;
      console.log(`[LiveCall:Mic] MediaRecorder initialized on selected stream using format: "${recorder.mimeType || chosenMime || "default"}"`);
    } catch (err) {
      console.warn("[LiveCall:Mic] Failed to instantiate MediaRecorder:", err.message);
    }
  }, [handleRecordedUtteranceComplete, stopUtteranceRecording]);

  // Begin capturing a speech utterance from the selected microphone
  const startUtteranceRecording = useCallback(() => {
    if (recognitionModeRef.current !== "selected-mic") return;
    if (!isCallActiveRef.current || isEndingRef.current || isMutedRef.current || isSpeakingRef.current) return;
    if (isRecordingUtteranceRef.current || isTranscribingTurnRef.current) return;

    if (audioSilenceTimerRef.current) {
      clearTimeout(audioSilenceTimerRef.current);
      audioSilenceTimerRef.current = null;
    }

    const turnId = `turn-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    activeTurnIdRef.current = turnId;
    recordedChunksRef.current = [];
    utteranceStartPerfRef.current = performance.now();
    lastSpeechEndPerfRef.current = performance.now();

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "inactive") {
      try {
        mediaRecorderRef.current.start(100);
        isRecordingUtteranceRef.current = true;
        setIsRecordingUtterance(true);
        setIsHearingSpeech(true);
        setTranscriptionStatus("recording");
        setDiagnosticStatus(`Recording speech from ${selectedMicLabelRef.current}...`);

        setRecordingDurationSec(0);
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = setInterval(() => {
          if (utteranceStartPerfRef.current) {
            const elapsed = ((performance.now() - utteranceStartPerfRef.current) / 1000).toFixed(1);
            setRecordingDurationSec(Number(elapsed));
          }
        }, 200);

        // Ceiling guard: max utterance duration 20s
        if (maxUtteranceTimerRef.current) clearTimeout(maxUtteranceTimerRef.current);
        maxUtteranceTimerRef.current = setTimeout(() => {
          console.log("[LiveCall:Mic] Max utterance duration (20s) reached; finalizing audio turn.");
          stopUtteranceRecording();
        }, 20000);
      } catch (err) {
        console.warn("[LiveCall:Mic] MediaRecorder.start() exception:", err.message);
      }
    }
  }, [stopUtteranceRecording]);

  // Interrupt Companion (Barge-in / Stop Speaking)
  const handleInterrupt = useCallback(() => {
    stopCompanionAudio();
    stopUtteranceRecording();
    if (speechCommitTimerRef.current) {
      clearTimeout(speechCommitTimerRef.current);
      speechCommitTimerRef.current = null;
    }
    recordedChunksRef.current = [];
    activeTurnIdRef.current = null;
    isTranscribingTurnRef.current = false;
    isSpeakingRef.current = false;
    lastAiSpeechEndTimeRef.current = Date.now();
    setTranscriptionStatus("idle");
    setLiveInterimText("");
    if (isCallActiveRef.current) {
      setCallState("listening");
      setDiagnosticStatus(
        recognitionModeRef.current === "selected-mic"
          ? `Listening to ${selectedMicLabelRef.current}...`
          : "Listening via Web Speech API..."
      );
    }
    sendWsMessage({ type: "interrupt" });
  }, [sendWsMessage, stopCompanionAudio, stopUtteranceRecording]);

  // Starts hardware microphone audio level analyser for live decibel verification with deviceId support
  const startAudioMeter = useCallback(async (forcedDeviceId) => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMicPermissionStatus("unsupported");
        return;
      }

      // Stop any existing mic tracks first to cleanly switch hardware
      if (micStreamRef.current) {
        try {
          micStreamRef.current.getTracks().forEach((track) => track.stop());
        } catch (e) {
          console.debug("[LiveCall:Mic] Mic track stop notice:", e?.message);
        }
        micStreamRef.current = null;
      }

      const targetId = forcedDeviceId !== undefined ? forcedDeviceId : selectedMicIdRef.current;
      console.log(`[LiveCall:Mic] Requesting microphone hardware stream for deviceId: "${targetId}"...`);

      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };

      if (targetId && targetId !== "default") {
        audioConstraints.deviceId = { exact: targetId };
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      } catch (err) {
        if (err.name === "OverconstrainedError" || err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
          console.warn(`[LiveCall:Mic] Target device "${targetId}" unavailable. Reverting safely to default microphone.`, err.message);
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          const notice = "Selected microphone became unavailable. Safely fell back to default microphone.";
          setDeviceFallbackNotice(notice);
          setSelectedMicId("default");
          selectedMicIdRef.current = "default";
        } else {
          throw err;
        }
      }

      micStreamRef.current = stream;
      setMicPermissionStatus("granted");

      // Extract device label if available from stream
      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack && audioTrack.label) {
        setSelectedMicLabel(audioTrack.label);
        selectedMicLabelRef.current = audioTrack.label;
      }

      console.log("[LiveCall:Mic] Hardware microphone stream active:", audioTrack?.label || "Granted");

      // Stop and clean up any prior MediaRecorder on old stream
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch { }
      }
      mediaRecorderRef.current = null;
      recordedChunksRef.current = [];

      setupMediaRecorder(stream);

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        try {
          audioContextRef.current.close();
        } catch { }
      }

      const audioCtx = new AudioCtx();
      audioContextRef.current = audioCtx;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;

      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);

      const buffer = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        if (!analyserRef.current || !isCallActiveRef.current) return;
        analyserRef.current.getByteFrequencyData(buffer);

        const now = performance.now();
        // Throttle UI updates to approximately 100ms to eliminate unnecessary 60fps React re-renders
        if (now - lastMeterUpdateRef.current >= 100) {
          lastMeterUpdateRef.current = now;

          // Focus on vocal energy band: bins 1 to 32 (~150 Hz to 4500 Hz)
          const voiceBins = Math.min(buffer.length, 32);
          let sum = 0;
          let peak = 0;
          for (let i = 1; i < voiceBins; i++) {
            const val = buffer[i];
            sum += val;
            if (val > peak) peak = val;
          }
          const avg = sum / (voiceBins - 1);
          // Combine vocal band average and peak for responsive level metering
          const energy = (avg * 0.6) + (peak * 0.4);

          let normalized = 0;
          if (energy <= 4) {
            normalized = Math.round((energy / 4) * 2);
          } else if (energy <= 12) {
            normalized = 2 + Math.round(((energy - 4) / 8) * 6);
          } else if (energy <= 32) {
            normalized = 8 + Math.round(((energy - 12) / 20) * 12);
          } else {
            normalized = Math.min(100, 20 + Math.round(((energy - 32) / 48) * 80));
          }

          setMicAudioLevel(normalized);

          // If in selected-mic recognition mode, trigger utterance capture and silence finalization
          if (recognitionModeRef.current === "selected-mic") {
            if (isCallActiveRef.current && !isEndingRef.current && !isMutedRef.current && !isSpeakingRef.current) {
              if (normalized >= 10) {
                // Vocal energy detected from selected microphone
                if (audioSilenceTimerRef.current) {
                  clearTimeout(audioSilenceTimerRef.current);
                  audioSilenceTimerRef.current = null;
                }
                if (!isRecordingUtteranceRef.current && !isTranscribingTurnRef.current) {
                  startUtteranceRecording();
                } else if (isRecordingUtteranceRef.current) {
                  lastSpeechEndPerfRef.current = performance.now();
                }
              } else {
                // Below speech threshold
                if (isRecordingUtteranceRef.current && !audioSilenceTimerRef.current) {
                  const silenceDelay = silenceThresholdRef.current || 1500;
                  audioSilenceTimerRef.current = setTimeout(() => {
                    audioSilenceTimerRef.current = null;
                    stopUtteranceRecording();
                  }, silenceDelay);
                }
              }
            }
          }
        }

        audioMeterAnimRef.current = requestAnimationFrame(updateMeter);
      };
      updateMeter();
    } catch (err) {
      console.error("[LiveCall:Mic] Hardware mic access error:", err.name, err.message);
      if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        setMicPermissionStatus("denied");
        setMicError("Microphone permission was denied. Please allow microphone access in your browser address bar.");
      } else {
        setLastRecognitionError({
          code: err.name,
          message: err.message,
          time: new Date().toLocaleTimeString(),
        });
      }
    }
  }, [setupMediaRecorder, startUtteranceRecording, stopUtteranceRecording]);

  // Enumerate available microphone devices and detect Bluetooth hardware
  const enumerateMics = useCallback(async (forceRequestPermission = false) => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    try {
      let devices = await navigator.mediaDevices.enumerateDevices();
      let audioInputs = devices.filter((d) => d.kind === "audioinput");

      // If device labels are blank, request permission briefly to unlock hardware labels
      const hasBlankLabels = audioInputs.some((d) => !d.label);
      if ((hasBlankLabels || forceRequestPermission) && navigator.mediaDevices.getUserMedia) {
        try {
          const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          tempStream.getTracks().forEach((track) => track.stop());
          devices = await navigator.mediaDevices.enumerateDevices();
          audioInputs = devices.filter((d) => d.kind === "audioinput");
          setMicPermissionStatus("granted");
        } catch (permErr) {
          console.debug("[LiveCall:Mic] Device label unlock notice:", permErr.message);
        }
      }

      const formatted = audioInputs.map((d, index) => {
        const label = d.label || (d.deviceId === "default" ? "Default System Microphone" : `Microphone ${index + 1}`);
        return {
          deviceId: d.deviceId,
          label,
          groupId: d.groupId,
          isBluetooth: isBluetoothDeviceLabel(label),
        };
      });

      setAvailableMics(formatted);

      // Validate selected device against current hardware list
      const currentTarget = selectedMicIdRef.current;
      const { device: resolvedDevice, isFallback } = findFallbackDevice(formatted, currentTarget);
      if (resolvedDevice) {
        if (isFallback) {
          const notice = `Selected microphone disconnected. Switched safely to: ${resolvedDevice.label}`;
          setDeviceFallbackNotice(notice);
          toast.warning(notice);
          stopUtteranceRecording();
          recordedChunksRef.current = [];
          activeTurnIdRef.current = null;
          isTranscribingTurnRef.current = false;
          setTranscriptionStatus("idle");
          setSelectedMicId(resolvedDevice.deviceId);
          setSelectedMicLabel(resolvedDevice.label);
          selectedMicIdRef.current = resolvedDevice.deviceId;
          selectedMicLabelRef.current = resolvedDevice.label;
          try {
            localStorage.setItem("emosense_selected_mic_id", resolvedDevice.deviceId);
          } catch { }
          if (isCallActiveRef.current) {
            startAudioMeter(resolvedDevice.deviceId);
          }
        } else {
          setSelectedMicLabel(resolvedDevice.label);
          selectedMicLabelRef.current = resolvedDevice.label;
        }
      }
    } catch (err) {
      console.warn("[LiveCall:Mic] Error enumerating microphones:", err.message);
    }
  }, [startAudioMeter, stopUtteranceRecording]);

  // Handle user switching microphone device explicitly
  const handleSelectMicDevice = useCallback((newDeviceId) => {
    const found = availableMics.find((d) => d.deviceId === newDeviceId);
    if (!found) return;

    stopUtteranceRecording();
    recordedChunksRef.current = [];
    activeTurnIdRef.current = null;
    isTranscribingTurnRef.current = false;
    setTranscriptionStatus("idle");

    setSelectedMicId(newDeviceId);
    setSelectedMicLabel(found.label);
    selectedMicIdRef.current = newDeviceId;
    selectedMicLabelRef.current = found.label;
    setDeviceFallbackNotice(null);

    try {
      localStorage.setItem("emosense_selected_mic_id", newDeviceId);
    } catch { }

    toast.success(`Microphone selected: ${found.label}`);

    if (isCallActiveRef.current) {
      startAudioMeter(newDeviceId);
    }
  }, [availableMics, startAudioMeter, stopUtteranceRecording]);

  // Listen for audio hardware connect/disconnect (e.g., Bluetooth power on/off)
  useEffect(() => {
    enumerateMics(false);
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
      const onDeviceChange = () => {
        console.log("[LiveCall:Mic] Audio device change detected (connected/disconnected). Refreshing list...");
        enumerateMics(false);
      };
      navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
      return () => {
        navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
      };
    }
  }, [enumerateMics]);

  // Load and cache browser speech synthesis voices for multilingual fallback
  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const updateVoices = () => {
        const v = window.speechSynthesis.getVoices();
        if (Array.isArray(v) && v.length > 0) {
          setBrowserVoices(v);
        }
      };
      updateVoices();
      window.speechSynthesis.onvoiceschanged = updateVoices;
      return () => {
        if (window.speechSynthesis) {
          window.speechSynthesis.onvoiceschanged = null;
        }
      };
    }
  }, []);

  // Commits recognized speech and sends user_turn over WebSocket
  const commitUserTurn = useCallback((text) => {
    if (speechCommitTimerRef.current) {
      clearTimeout(speechCommitTimerRef.current);
      speechCommitTimerRef.current = null;
    }

    const cleaned = (text || "").trim();
    if (!cleaned || cleaned.length < 2) return;

    const now = Date.now();
    // Deduplicate identical turn sent within 1200ms
    if (cleaned === lastSentTextRef.current && now - lastSentTimeRef.current < 1200) {
      return;
    }

    lastSentTextRef.current = cleaned;
    lastSentTimeRef.current = now;
    pendingTranscriptRef.current = "";
    persistedTurnPrefixRef.current = "";
    currentSessionFinalsRef.current = "";
    setLiveInterimText("");
    setIsHearingSpeech(false);
    setTurnError(null);

    const turnId = `turn-${now}-${Math.random().toString(36).substring(2, 7)}`;
    activeTurnIdRef.current = turnId;
    lastUserTurnIdRef.current = turnId;

    // Measure latency from last speech activity to committed user turn
    const lastSpeechToCommit = lastSpeechEndPerfRef.current
      ? Math.round(performance.now() - lastSpeechEndPerfRef.current)
      : 0;
    lastSpeechToCommitMsRef.current = lastSpeechToCommit;

    console.log(`[LiveCall:Speech] Committing speech turn [${turnId}]: "${cleaned}" (silenceCommitDelay: ${lastSpeechToCommit}ms)`);
    setLiveCaption(cleaned);
    setLiveSpeaker("user");
    setDiagnosticStatus("Thinking...");
    setCallState("thinking");

    // Immediately commit to visible transcripts list
    setTranscripts((prev) => {
      if (prev.some((t) => t.turnId === turnId)) return prev;
      return [
        ...prev,
        {
          id: turnId,
          turnId,
          role: "user",
          text: cleaned,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ];
    });

    setLastCommittedTurn({
      text: cleaned,
      timestamp: new Date().toLocaleTimeString(),
    });

    sendWsMessage({
      type: "user_turn",
      turnId,
      text: cleaned,
      timestamp: now,
      clientTurnSentAt: now,
      voiceSettings: userVoiceSettingsRef.current,
      voiceName: userVoiceSettingsRef.current?.geminiVoice || "Kore",
      speechMetrics: {
        lastSpeechToCommitMs: lastSpeechToCommit,
        recogToFirstInterimMs: recogToFirstInterimMsRef.current || 0,
      },
    });
  }, [sendWsMessage]);

  // Retries the last committed turn in case of network/transcription/generation failure
  const handleRetryLastTurn = useCallback(() => {
    if (!lastSentTextRef.current || !isCallActiveRef.current) return;
    setTurnError(null);
    setDiagnosticStatus("Retrying response from companion...");
    setCallState("thinking");
    const now = Date.now();
    const retryTurnId = `retry-${now}-${Math.random().toString(36).substring(2, 7)}`;
    activeTurnIdRef.current = retryTurnId;
    sendWsMessage({
      type: "user_turn",
      turnId: retryTurnId,
      text: lastSentTextRef.current,
      timestamp: now,
      clientTurnSentAt: now,
    });
  }, [sendWsMessage]);

  // Sends a manual test voice turn through the pipeline for instant diagnostics
  const handleSendTestTurn = useCallback(() => {
    const testText = "Hello companion, can you hear me clearly?";
    lastSpeechEndPerfRef.current = performance.now();
    console.log("[LiveCall:Diagnostic] Sending manual test voice turn:", testText);
    commitUserTurn(testText);
  }, [commitUserTurn]);

  // Stop Speech Recognition and pending timers
  const stopSpeechRecognition = useCallback(() => {
    if (speechCommitTimerRef.current) {
      clearTimeout(speechCommitTimerRef.current);
      speechCommitTimerRef.current = null;
    }
    if (restartTimeoutRef.current) {
      clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onstart = null;
        recognitionRef.current.onaudiostart = null;
        recognitionRef.current.onsoundstart = null;
        recognitionRef.current.onspeechstart = null;
        recognitionRef.current.onspeechend = null;
        recognitionRef.current.onaudioend = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.stop();
      } catch (err) {
        console.warn("[LiveCall:Speech] Recognition stop notice:", err.message);
      }
      recognitionRef.current = null;
    }
    setIsHearingSpeech(false);
  }, []);

  // Clean up all resources
  const cleanupAllResources = useCallback(() => {
    isEndingRef.current = true;
    isCallActiveRef.current = false;

    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }

    if (audioMeterAnimRef.current) {
      cancelAnimationFrame(audioMeterAnimRef.current);
      audioMeterAnimRef.current = null;
    }

    if (micStreamRef.current) {
      try {
        micStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch (e) {
        console.warn("[LiveCall:Mic] Mic stream stop notice:", e.message);
      }
      micStreamRef.current = null;
    }

    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch (e) {
        console.warn("[LiveCall:Mic] AudioContext close notice:", e.message);
      }
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    setMicAudioLevel(0);

    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setLiveInterimText("");
    stopSpeechRecognition();
    stopUtteranceRecording();
    recordedChunksRef.current = [];
    activeTurnIdRef.current = null;
    isTranscribingTurnRef.current = false;
    setTranscriptionStatus("idle");
    stopCompanionAudio();
    stopCamera();

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING) {
          wsRef.current.close(1000, "Clean termination");
        }
      } catch (err) {
        console.warn("[LiveCall:WS] Close notice:", err.message);
      }
      wsRef.current = null;
    }
    setDiagnosticStatus("Call ended");
  }, [stopCamera, stopCompanionAudio, stopSpeechRecognition, stopUtteranceRecording]);

  // Component unmount cleanup guard
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cleanupAllResources();
    };
  }, [cleanupAllResources]);

  // Initialize and start Speech Recognition with full lifecycle event tracking
  const startSpeechRecognition = useCallback(() => {
    // Only run Web Speech API if explicitly chosen as the recognition mode
    if (recognitionModeRef.current !== "web-speech") {
      return null;
    }

    const SpeechRecognition =
      window.SpeechRecognition || (typeof window !== "undefined" && window.webkitSpeechRecognition);

    if (!SpeechRecognition) {
      setIsSpeechRecognitionSupported(false);
      setMicError("Speech recognition is not supported in this browser. Please use Google Chrome, Microsoft Edge, or Safari.");
      setDiagnosticStatus("Speech recognition unsupported");
      return null;
    }

    setIsSpeechRecognitionSupported(true);

    // Stop any existing instance first
    stopSpeechRecognition();

    try {
      /** @type {any} */
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = speechLangRef.current || navigator.language || "en-US";
      recognition.maxAlternatives = 1;

      setSpeechLifecycle((prev) => ({
        ...prev,
        initialized: true,
        lastEvent: "initialized",
      }));

      recognition.onstart = () => {
        console.log("[LiveCall:Speech] onstart: Microphone listening session started.");
        recogStartTimeRef.current = performance.now();
        hasReceivedInterimRef.current = false;
        setSpeechLifecycle((prev) => ({
          ...prev,
          started: true,
          sessionEnded: false,
          sessionCount: prev.sessionCount + 1,
          lastEvent: "onstart",
        }));
        setDiagnosticStatus("Listening to your microphone...");
        setMicError(null);
      };

      recognition.onaudiostart = () => {
        console.log("[LiveCall:Speech] onaudiostart: Audio hardware capture active.");
        setSpeechLifecycle((prev) => ({
          ...prev,
          audioStarted: true,
          audioEnded: false,
          lastEvent: "onaudiostart",
        }));
      };

      recognition.onsoundstart = () => {
        console.log("[LiveCall:Speech] onsoundstart: Sound energy detected.");
        setSpeechLifecycle((prev) => ({
          ...prev,
          soundDetected: true,
          lastEvent: "onsoundstart",
        }));
      };

      recognition.onspeechstart = () => {
        console.log("[LiveCall:Speech] onspeechstart: Speech activity recognized.");
        lastSpeechEndPerfRef.current = performance.now();
        setSpeechLifecycle((prev) => ({
          ...prev,
          speechDetected: true,
          speechEnded: false,
          lastEvent: "onspeechstart",
        }));
        setIsHearingSpeech(true);
      };

      recognition.onspeechend = () => {
        console.log("[LiveCall:Speech] onspeechend: Speech segment ended.");
        setSpeechLifecycle((prev) => ({
          ...prev,
          speechEnded: true,
          lastEvent: "onspeechend",
        }));
      };

      recognition.onaudioend = () => {
        console.log("[LiveCall:Speech] onaudioend: Audio hardware capture ended.");
        setSpeechLifecycle((prev) => ({
          ...prev,
          audioEnded: true,
          lastEvent: "onaudioend",
        }));
      };

      recognition.onresult = (event) => {
        if (!isCallActiveRef.current || isMutedRef.current) return;

        lastSpeechEndPerfRef.current = performance.now();

        let sessionFinal = "";
        let sessionInterim = "";

        for (let i = 0; i < event.results.length; ++i) {
          const res = event.results[i];
          const text = res[0]?.transcript || "";
          if (res.isFinal) {
            sessionFinal += text + " ";
          } else {
            sessionInterim += text + " ";
          }
        }

        currentSessionFinalsRef.current = sessionFinal.trim();

        // Measure recognition start to first interim transcript
        if (!hasReceivedInterimRef.current && (sessionInterim.trim() || sessionFinal.trim())) {
          hasReceivedInterimRef.current = true;
          if (recogStartTimeRef.current) {
            recogToFirstInterimMsRef.current = Math.round(performance.now() - recogStartTimeRef.current);
          }
        }

        const mergedText = mergeSpeechTranscripts(
          persistedTurnPrefixRef.current,
          currentSessionFinalsRef.current,
          sessionInterim.trim()
        );

        setInterimTranscriptDebug(sessionInterim.trim());
        setLiveInterimText(sessionInterim.trim() || mergedText);
        setFinalTranscriptDebug(
          mergeSpeechTranscripts(persistedTurnPrefixRef.current, currentSessionFinalsRef.current, "")
        );

        setSpeechLifecycle((prev) => ({
          ...prev,
          lastEvent: `onresult (finals: "${currentSessionFinalsRef.current}", interim: "${sessionInterim.trim()}")`,
        }));

        if (!mergedText) return;

        // Barge-in & acoustic echo guard:
        if (isSpeakingRef.current) {
          const activeAiUtterance = lastAiReply?.text || liveCaption || "";
          if (isEchoOfAiSpeech(mergedText, activeAiUtterance)) {
            console.log("[LiveCall:Speech] Acoustic echo from companion audio ignored:", mergedText);
            return;
          }
          // Genuine user barge-in!
          if (mergedText.length >= 3) {
            console.log("[LiveCall:Speech] User voice barge-in recognized:", mergedText);
            handleInterrupt();
          } else {
            return;
          }
        }

        console.log(`[LiveCall:Speech] onresult: "${mergedText}" (final: ${Boolean(sessionFinal.trim())})`);
        setIsHearingSpeech(true);
        setDiagnosticStatus(`Heard: "${mergedText.substring(0, 32)}${mergedText.length > 32 ? "..." : ""}"`);

        pendingTranscriptRef.current = mergedText;
        setLiveCaption(mergedText);
        setLiveSpeaker("user");

        // Silence commit timer:
        if (speechCommitTimerRef.current) {
          clearTimeout(speechCommitTimerRef.current);
        }

        // Calculate adaptive silence commit delay taking into account incomplete thoughts and terminal punctuation
        const commitDelay = getEffectiveSilenceDelay(mergedText, silenceThresholdRef.current);

        speechCommitTimerRef.current = setTimeout(() => {
          if (isCallActiveRef.current && !isEndingRef.current && pendingTranscriptRef.current) {
            commitUserTurn(pendingTranscriptRef.current);
          }
        }, commitDelay);
      };

      recognition.onerror = (event) => {
        const errorKey = event.error || "unknown";
        console.warn(`[LiveCall:Speech] onerror: ${errorKey}`);

        let explanation = "";
        if (errorKey === "no-speech") {
          explanation = "No speech detected in silence window (normal when quiet; recognition will automatically resume).";
        } else if (errorKey === "not-allowed") {
          explanation = "Microphone access blocked. Click the lock/tune icon in your address bar (http://localhost:5173 / http://localhost:5174), set Microphone to Allow, then click Re-check Mic Permission.";
        } else if (errorKey === "service-not-allowed") {
          explanation = "Chrome cloud speech service not allowed. Verify your Chrome Privacy & Security settings.";
        } else if (errorKey === "network") {
          explanation = "Cloud speech connection dropped. Web Speech API requires internet connectivity to Google servers.";
        } else if (errorKey === "audio-capture") {
          explanation = "Microphone hardware capture failed. Check Windows default recording device or sound settings.";
        } else if (errorKey === "aborted") {
          explanation = "Speech recognition session was stopped or aborted.";
        } else {
          explanation = event.message || errorKey;
        }

        setLastRecognitionError({
          code: errorKey,
          message: explanation,
          time: new Date().toLocaleTimeString(),
        });
        setSpeechLifecycle((prev) => ({
          ...prev,
          lastEvent: `onerror (${errorKey})`,
        }));

        if (errorKey === "no-speech") {
          setIsHearingSpeech(false);
          setDiagnosticStatus("Listening for speech (silence window reset)...");
          return;
        }

        if (errorKey === "not-allowed" || errorKey === "service-not-allowed") {
          hasFatalMicErrorRef.current = true;
          setMicPermissionStatus("denied");
          setMicError(`Microphone access blocked (${errorKey}). Click the lock icon in the address bar to Allow microphone, then click "Re-check Mic Permission".`);
          setDiagnosticStatus(`Microphone error: ${errorKey}`);
          return;
        }

        if (errorKey === "audio-capture") {
          hasFatalMicErrorRef.current = true;
          setMicError("Microphone hardware busy or unavailable. Check Windows Sound settings and ensure your input device is unmuted.");
          setDiagnosticStatus("Audio capture failed");
          return;
        }

        if (errorKey === "network") {
          setDiagnosticStatus("Speech network notice: reconnecting cloud speech...");
        }
      };

      recognition.onend = () => {
        console.log("[LiveCall:Speech] onend: Recognition session ended.");
        setSpeechLifecycle((prev) => ({
          ...prev,
          started: false,
          sessionEnded: true,
          lastEvent: "onend",
        }));
        setIsHearingSpeech(false);

        // Preserve uncommitted speech across restarts without dropping words
        // If pendingTranscriptRef has accumulated words (including interim), preserve it so nothing is lost
        if (pendingTranscriptRef.current.trim()) {
          persistedTurnPrefixRef.current = pendingTranscriptRef.current.trim();
          currentSessionFinalsRef.current = "";
        } else if (currentSessionFinalsRef.current) {
          persistedTurnPrefixRef.current = mergeSpeechTranscripts(
            persistedTurnPrefixRef.current,
            currentSessionFinalsRef.current,
            ""
          );
          currentSessionFinalsRef.current = "";
        }

        // Restart a fresh recognition session if call is still active
        // DO NOT prematurely commit speech turn here; silence timer handles intentional turn completion
        if (
          recognitionModeRef.current === "web-speech" &&
          isCallActiveRef.current &&
          !isEndingRef.current &&
          !isMutedRef.current &&
          !hasFatalMicErrorRef.current
        ) {
          if (restartTimeoutRef.current) clearTimeout(restartTimeoutRef.current);
          restartTimeoutRef.current = setTimeout(() => {
            if (
              recognitionModeRef.current === "web-speech" &&
              isCallActiveRef.current &&
              !isEndingRef.current &&
              !isMutedRef.current &&
              !hasFatalMicErrorRef.current
            ) {
              startSpeechRecognition();
            }
          }, 150);
        }
      };

      recognition.start();
      recognitionRef.current = recognition;
      setMicError(null);
      return recognition;
    } catch (err) {
      console.error("[LiveCall:Speech] Recognition instantiation/start error:", err.message);
      setLastRecognitionError({
        code: err.name || "START_EXCEPTION",
        message: err.message,
        time: new Date().toLocaleTimeString(),
      });
      if (
        err.name === "InvalidStateError" &&
        recognitionModeRef.current === "web-speech" &&
        isCallActiveRef.current &&
        !isEndingRef.current &&
        !isSpeakingRef.current
      ) {
        setTimeout(() => {
          if (
            recognitionModeRef.current === "web-speech" &&
            isCallActiveRef.current &&
            !isEndingRef.current &&
            !isSpeakingRef.current
          ) {
            startSpeechRecognition();
          }
        }, 300);
      }
      return null;
    }
  }, [commitUserTurn, handleInterrupt, stopSpeechRecognition]);

  // Re-check / prompt microphone hardware and restart recognition if call is active
  const handleRecheckPermission = useCallback(async () => {
    try {
      hasFatalMicErrorRef.current = false;
      setMicError(null);
      await startAudioMeter();
      if (isCallActiveRef.current && !isSpeakingRef.current) {
        startSpeechRecognition();
      }
      toast.success("Microphone hardware access checked.");
    } catch (err) {
      console.warn("[LiveCall] Recheck permission notice:", err.message);
      toast.error("Could not obtain microphone permission: " + err.message);
    }
  }, [startAudioMeter, startSpeechRecognition]);

  // Switch recognition language safely without dropping buffered words
  const handleLanguageChange = useCallback((newLang) => {
    if (newLang === speechLangRef.current) return;

    // Preserve existing buffered turn into persistedTurnPrefixRef before switching language
    if (pendingTranscriptRef.current.trim()) {
      persistedTurnPrefixRef.current = pendingTranscriptRef.current.trim();
      currentSessionFinalsRef.current = "";
    } else if (currentSessionFinalsRef.current) {
      persistedTurnPrefixRef.current = mergeSpeechTranscripts(
        persistedTurnPrefixRef.current,
        currentSessionFinalsRef.current,
        ""
      );
      currentSessionFinalsRef.current = "";
    }

    isSwitchingLanguageRef.current = true;
    speechLangRef.current = newLang;
    setSpeechLanguage(newLang);
    if (isCallActiveRef.current && recognitionModeRef.current === "web-speech") {
      startSpeechRecognition();
    }
    isSwitchingLanguageRef.current = false;
    toast.info(`Speech recognition language set to ${newLang}`);
  }, [startSpeechRecognition]);

  // Explicitly switch between Selected Device Audio and Web Speech API modes
  const handleSwitchRecognitionMode = useCallback((newMode) => {
    if (newMode === recognitionModeRef.current) return;

    console.log(`[LiveCall] Explicitly switching recognition mode to: "${newMode}"`);
    // Clean up in-flight recording and recognition buffers
    stopUtteranceRecording();
    stopSpeechRecognition();

    recordedChunksRef.current = [];
    activeTurnIdRef.current = null;
    isTranscribingTurnRef.current = false;
    pendingTranscriptRef.current = "";
    persistedTurnPrefixRef.current = "";
    currentSessionFinalsRef.current = "";
    setIsHearingSpeech(false);
    setTranscriptionStatus("idle");

    setRecognitionMode(newMode);
    recognitionModeRef.current = newMode;
    try {
      localStorage.setItem("emosense_recognition_mode", newMode);
    } catch { }

    if (newMode === "selected-mic") {
      toast.success("Switched to Selected Device Mode (Hardware Mic -> Gemini)");
      if (isCallActiveRef.current) {
        setDiagnosticStatus(`Listening to ${selectedMicLabelRef.current}...`);
      }
    } else {
      toast.success("Switched to Web Speech API Mode (Browser Native)");
      if (isCallActiveRef.current && !isSpeakingRef.current) {
        startSpeechRecognition();
      }
    }
  }, [startSpeechRecognition, stopSpeechRecognition, stopUtteranceRecording]);

  // Start Call (User gesture required)
  const handleStartCall = async () => {
    if (isCallActiveRef.current) return;

    if (!isAuthenticated) {
      openAuthModal();
      toast.info("Please sign in to start a private companion call.");
      return;
    }

    // Reset error & session state
    hasFatalMicErrorRef.current = false;
    setConnectionError(null);
    setMicError(null);
    setTurnError(null);
    setLiveInterimText("");
    setRecordingDurationSec(0);
    setLastUtteranceDurationSec(null);
    setCallDuration(0);
    setTranscripts([]);
    setLiveCaption("");
    setSavedSessionId(null);
    isEndingRef.current = false;
    isCallActiveRef.current = true;
    setCallState("connecting");

    // Start hardware audio analyzer immediately in user gesture
    startAudioMeter();

    // Establish WebSocket Connection
    try {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host;
      const token =
        (typeof apiClient.getToken === "function" ? apiClient.getToken() : null) ||
        (apiClient.auth?.getToken?.()) ||
        "";
      const tokenParam = token ? `?token=${encodeURIComponent(token)}` : "";
      const wsUrl = `${protocol}//${host}/api/live-call${tokenParam}`;

      console.log(`[LiveCall] Connecting to real-time companion WebSocket...`);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log("[LiveCall] WebSocket connected successfully!");
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          const { type } = data;

          if (type === "call_ready") {
            setCallState("listening");
            setMemoriesLoaded(data.memoriesLoaded || 0);

            if (data.voiceSettings) {
              userVoiceSettingsRef.current = {
                ...userVoiceSettingsRef.current,
                ...data.voiceSettings,
              };
              try {
                localStorage.setItem(
                  "emosense_voice_settings",
                  JSON.stringify(userVoiceSettingsRef.current)
                );
              } catch { }
            }

            // Start duration timer
            if (!durationTimerRef.current) {
              durationTimerRef.current = setInterval(() => {
                setCallDuration((prev) => prev + 1);
              }, 1000);
            }

            // Start speech recognition based on selected mode
            if (recognitionModeRef.current === "web-speech") {
              setDiagnosticStatus("Connected. Listening via Browser Web Speech API...");
              startSpeechRecognition();
            } else {
              setDiagnosticStatus(`Connected. Listening to ${selectedMicLabelRef.current} (Selected Device Mode)...`);
            }
          }

          if (type === "avatar_state") {
            if (!isSpeakingRef.current && isCallActiveRef.current) {
              setCallState(data.state || "listening");
              if (data.state === "thinking") {
                setDiagnosticStatus("AI companion is thinking...");
              } else if (data.state === "listening") {
                setDiagnosticStatus(
                  recognitionModeRef.current === "selected-mic"
                    ? `Listening to ${selectedMicLabelRef.current}...`
                    : "Listening via Web Speech API..."
                );
              }
            }
          }

          if (type === "transcription_progress") {
            if (data.status === "transcribing") {
              setDiagnosticStatus(`Transcribing speech from ${selectedMicLabelRef.current} (Gemini)...`);
              setTranscriptionStatus("transcribing");
              setCallState("thinking");
            } else if (data.status === "completed") {
              setDiagnosticStatus("Transcription completed. Thinking...");
              setTranscriptionStatus("completed");
              isTranscribingTurnRef.current = false;
            }
          }

          if (type === "transcription_error") {
            setDiagnosticStatus("No clear speech detected in audio. Listening...");
            setTranscriptionStatus("idle");
            isTranscribingTurnRef.current = false;
            setIsHearingSpeech(false);
            setCallState("listening");
            setTurnError({
              message: data.message || "No clear speech detected in audio recording. Please speak again.",
              canRetry: false,
            });
          }

          if (type === "transcript") {
            if (data.role === "user") {
              setIsHearingSpeech(false);
              setTranscriptionStatus("idle");
              isTranscribingTurnRef.current = false;
              setLiveInterimText("");

              setTranscripts((prev) => {
                const existingIndex = prev.findIndex(
                  (t) => (data.turnId && t.turnId === data.turnId) || (t.role === "user" && t.text === data.text)
                );
                if (existingIndex !== -1) {
                  const updated = [...prev];
                  updated[existingIndex] = {
                    ...updated[existingIndex],
                    detectedMood: data.detectedMood || updated[existingIndex].detectedMood,
                    detectedStress: data.detectedStress || updated[existingIndex].detectedStress,
                  };
                  return updated;
                }
                return [
                  ...prev,
                  {
                    id: data.turnId || `t-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                    turnId: data.turnId,
                    role: "user",
                    text: data.text,
                    detectedMood: data.detectedMood,
                    detectedStress: data.detectedStress,
                    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                  },
                ];
              });

              setLiveCaption(data.text);
              setLiveSpeaker("user");
            }

            if (data.role === "assistant") {
              setTurnError(null);
              setDiagnosticStatus("Companion replied. Playing audio...");
              setLiveCaption(data.text);
              setLiveSpeaker("assistant");

              setTranscripts((prev) => [
                ...prev,
                {
                  id: data.turnId ? `asst-${data.turnId}` : `t-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                  turnId: data.turnId,
                  role: "assistant",
                  text: data.text,
                  detectedMood: data.detectedMood,
                  timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                },
              ]);

              setLastAiReply({
                role: "assistant",
                text: data.text,
                timestamp: new Date().toLocaleTimeString(),
              });
              if (data.timings) {
                setLatencyMetrics((prev) => ({
                  ...prev,
                  wsNetworkMs: data.timings.wsNetworkMs ?? prev.wsNetworkMs,
                  aiGenMs: data.timings.aiGenMs ?? prev.aiGenMs,
                  lastSpeechToCommitMs: data.timings.lastSpeechToCommitMs ?? prev.lastSpeechToCommitMs,
                  recogToFirstInterimMs: data.timings.recogToFirstInterimMs ?? prev.recogToFirstInterimMs,
                }));
              }
            }
          }

          if (type === "audio_playback") {
            // Guard against stale audio packets if turn was interrupted
            if (data.turnId && activeTurnIdRef.current && data.turnId !== activeTurnIdRef.current) {
              console.log("[LiveCall] Discarding stale audio_playback for turn", data.turnId);
              return;
            }

            lastAiReplyTextRef.current = data.text || lastAiReplyTextRef.current;
            const audioArrivalPerf = performance.now();
            stopCompanionAudio();
            isSpeakingRef.current = true;
            setCallState("speaking");
            setDiagnosticStatus("Companion speaking...");
            setAudioPlaybackStatus(`Audio received (${Math.round((data.audioBase64?.length || 0) / 1024)} KB) - Playing`);

            const audio = new Audio(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
            audioRef.current = audio;

            let hasRecordedPlayStart = false;
            const recordPlaybackStart = () => {
              if (hasRecordedPlayStart) return;
              hasRecordedPlayStart = true;
              const audioPlayDelay = Math.round(performance.now() - audioArrivalPerf);
              const totalTurnaround = lastSpeechEndPerfRef.current
                ? Math.round(performance.now() - lastSpeechEndPerfRef.current)
                : (data.timings?.serverTotalMs || null);

              const stageMetrics = calculateStageLatencies({
                tSpeechFinalized: data.timings?.tSpeechFinalized || lastSpeechEndPerfRef.current,
                tTranscriptionDone: data.timings?.tTranscriptionDone,
                tTextReceived: data.timings?.tTextReceived,
                tTtsStart: data.timings?.tTtsStart,
                tAudioPlayable: data.timings?.tAudioReady || audioArrivalPerf,
                tAudioPlayStart: performance.now(),
                wsNetworkMs: data.timings?.wsNetworkMs,
                aiGenMs: data.timings?.aiGenMs,
                ttsGenMs: data.timings?.ttsGenMs,
                audioPlayDelayMs: audioPlayDelay,
                totalTurnaroundMs: totalTurnaround,
              });

              setLatencyMetrics({
                ...stageMetrics,
                recogToFirstInterimMs: data.timings?.recogToFirstInterimMs ?? recogToFirstInterimMsRef.current,
                lastSpeechToCommitMs: data.timings?.lastSpeechToCommitMs ?? lastSpeechToCommitMsRef.current,
                wsNetworkMs: data.timings?.wsNetworkMs ?? null,
                aiGenMs: data.timings?.aiGenMs ?? null,
                ttsGenMs: data.timings?.ttsGenMs ?? null,
                audioPlayDelayMs: audioPlayDelay,
                totalTurnaroundMs: totalTurnaround,
                measuredAt: new Date().toLocaleTimeString(),
                ttsProvider: data.voice ? `${data.provider || "Gemini TTS"} (${data.voice})` : (data.provider || "Gemini TTS"),
                isStreamed: Boolean(data.timings?.isStreamed),
                engine: data.diagnostics?.engine || "gemini-tts",
                model: data.model || data.diagnostics?.model || "gemini-3.8-flash-lite-tts",
                voiceIdentifier: data.voice || "Kore",
                languageSelection: speechLangRef.current || "en-IN",
                fallbackReason: null,
              });
            };

            audio.onplay = recordPlaybackStart;

            audio.onended = () => {
              isSpeakingRef.current = false;
              lastAiSpeechEndTimeRef.current = Date.now();
              setAudioPlaybackStatus("Playback finished. Listening...");

              // Purge acoustic echo buffered during playback before silence timer can fire
              if (pendingTranscriptRef.current.trim()) {
                if (isEchoOfAiSpeech(pendingTranscriptRef.current, lastAiReplyTextRef.current)) {
                  console.log("[LiveCall:Speech] Purging acoustic echo buffered during audio playback:", pendingTranscriptRef.current);
                  pendingTranscriptRef.current = "";
                  persistedTurnPrefixRef.current = "";
                  currentSessionFinalsRef.current = "";
                  setLiveInterimText("");
                  if (speechCommitTimerRef.current) {
                    clearTimeout(speechCommitTimerRef.current);
                    speechCommitTimerRef.current = null;
                  }
                }
              }

              // Only clear transcript refs if user has NOT already started speaking
              if (!isHearingSpeech && !pendingTranscriptRef.current.trim()) {
                pendingTranscriptRef.current = "";
                persistedTurnPrefixRef.current = "";
                currentSessionFinalsRef.current = "";
              }
              if (isCallActiveRef.current) {
                setCallState("listening");
                setDiagnosticStatus(
                  recognitionModeRef.current === "selected-mic"
                    ? `Listening to ${selectedMicLabelRef.current}...`
                    : "Listening via Web Speech API..."
                );
                sendWsMessage({ type: "audio_playback_finished" });
                // Only start speech recognition if in web-speech mode and not already actively listening
                if (recognitionModeRef.current === "web-speech" && !recognitionRef.current) {
                  startSpeechRecognition();
                }
              }
            };

            audio.onerror = (e) => {
              console.warn("[LiveCall] Native audio playback warning:", e);
              isSpeakingRef.current = false;
              lastAiSpeechEndTimeRef.current = Date.now();

              if (pendingTranscriptRef.current.trim() && isEchoOfAiSpeech(pendingTranscriptRef.current, lastAiReplyTextRef.current)) {
                pendingTranscriptRef.current = "";
                persistedTurnPrefixRef.current = "";
                currentSessionFinalsRef.current = "";
                setLiveInterimText("");
                if (speechCommitTimerRef.current) {
                  clearTimeout(speechCommitTimerRef.current);
                  speechCommitTimerRef.current = null;
                }
              }

              if (!isHearingSpeech && !pendingTranscriptRef.current.trim()) {
                pendingTranscriptRef.current = "";
                persistedTurnPrefixRef.current = "";
                currentSessionFinalsRef.current = "";
              }
              if (isCallActiveRef.current) {
                setCallState("listening");
                setDiagnosticStatus(
                  recognitionModeRef.current === "selected-mic"
                    ? `Listening to ${selectedMicLabelRef.current}...`
                    : "Listening via Web Speech API..."
                );
                if (recognitionModeRef.current === "web-speech" && !recognitionRef.current) {
                  startSpeechRecognition();
                }
              }
            };

            audio.play().then(recordPlaybackStart).catch((playErr) => {
              console.warn("[LiveCall] Autoplay restriction fallback:", playErr.message);
              isSpeakingRef.current = false;
              if (!isHearingSpeech && !pendingTranscriptRef.current.trim()) {
                pendingTranscriptRef.current = "";
                persistedTurnPrefixRef.current = "";
                currentSessionFinalsRef.current = "";
              }
              if (isCallActiveRef.current) {
                setCallState("listening");
                setDiagnosticStatus(
                  recognitionModeRef.current === "selected-mic"
                    ? `Listening to ${selectedMicLabelRef.current}...`
                    : "Listening via Web Speech API..."
                );
                if (recognitionModeRef.current === "web-speech" && !recognitionRef.current) {
                  startSpeechRecognition();
                }
              }
            });
          }

          if (type === "audio_playback_fallback") {
            lastAiReplyTextRef.current = data.text || lastAiReplyTextRef.current;
            const audioArrivalPerf = performance.now();
            // Multilingual browser speech synthesis fallback (English, Hindi, Hinglish)
            if (typeof window !== "undefined" && "speechSynthesis" in window) {
              stopCompanionAudio();
              isSpeakingRef.current = true;
              setCallState("speaking");
              setDiagnosticStatus("Companion speaking (Browser Voice Fallback)...");

              const cleaned = sanitizeSpeechText(data.text || "");
              const activeVoiceSettings =
                data.voiceSettings ||
                userVoiceSettingsRef.current ||
                DEFAULT_VOICE_SETTINGS;

              const preferredLang = speechLanguage || activeVoiceSettings.preferredLang || "en-IN";
              const turnLanguage = resolveTurnLanguage(cleaned, preferredLang);
              const sentences = splitSentencesForSpeech(cleaned, turnLanguage);
              const availableVoices = window.speechSynthesis.getVoices();

              // Lock turn voice once per turn to prevent mid-turn accent/voice jumping
              const lockedTurnVoice = selectBestBrowserVoice(availableVoices, {
                targetLang: turnLanguage,
                gender: activeVoiceSettings.voiceGender,
                accent: activeVoiceSettings.englishAccent,
              });

              if (sentences.length === 0) {
                setCallState("listening");
                isSpeakingRef.current = false;
                return;
              }

              let currentSentenceIdx = 0;

              const speakNextSentence = () => {
                if (!isCallActiveRef.current || !isSpeakingRef.current) return;
                if (currentSentenceIdx >= sentences.length) {
                  isSpeakingRef.current = false;
                  lastAiSpeechEndTimeRef.current = Date.now();
                  setAudioPlaybackStatus("Browser voice finished. Listening...");

                  // Purge acoustic echo buffered during speech synthesis before silence timer can fire
                  if (pendingTranscriptRef.current.trim()) {
                    if (isEchoOfAiSpeech(pendingTranscriptRef.current, lastAiReplyTextRef.current)) {
                      console.log("[LiveCall:Speech] Purging acoustic echo buffered during browser voice playback:", pendingTranscriptRef.current);
                      pendingTranscriptRef.current = "";
                      persistedTurnPrefixRef.current = "";
                      currentSessionFinalsRef.current = "";
                      setLiveInterimText("");
                      if (speechCommitTimerRef.current) {
                        clearTimeout(speechCommitTimerRef.current);
                        speechCommitTimerRef.current = null;
                      }
                    }
                  }

                  if (!isHearingSpeech && !pendingTranscriptRef.current.trim()) {
                    pendingTranscriptRef.current = "";
                    persistedTurnPrefixRef.current = "";
                    currentSessionFinalsRef.current = "";
                  }
                  if (isCallActiveRef.current) {
                    setCallState("listening");
                    setDiagnosticStatus(
                      recognitionModeRef.current === "selected-mic"
                        ? `Listening to ${selectedMicLabelRef.current}...`
                        : "Listening via Web Speech API..."
                    );
                    sendWsMessage({ type: "audio_playback_finished" });
                    if (recognitionModeRef.current === "web-speech" && !recognitionRef.current) {
                      startSpeechRecognition();
                    }
                  }
                  return;
                }

                const item = sentences[currentSentenceIdx];
                const sentenceLang = item.lang || turnLanguage;
                const cleanText = cleanPronunciationForSpeech(item.text, sentenceLang);
                const utterance = new SpeechSynthesisUtterance(cleanText);

                // Apply locked turn voice consistently across all sentences of the turn
                if (lockedTurnVoice) {
                  utterance.voice = lockedTurnVoice;
                  utterance.lang = lockedTurnVoice.lang;
                } else {
                  utterance.lang = sentenceLang;
                }

                // Diction tuning: human-like pace and subtle natural pitch
                const speed = activeVoiceSettings.speechSpeed || 1.0;
                utterance.rate = (sentenceLang.startsWith("hi") ? 0.95 : 1.0) * speed;
                if (activeVoiceSettings.speakingStyle === "warm") {
                  utterance.pitch = 0.98;
                } else if (activeVoiceSettings.speakingStyle === "professional") {
                  utterance.pitch = 1.02;
                } else {
                  utterance.pitch = 1.0;
                }

                if (currentSentenceIdx === 0) {
                  utterance.onstart = () => {
                    const audioPlayDelay = Math.round(performance.now() - audioArrivalPerf);
                    const totalTurnaround = lastSpeechEndPerfRef.current
                      ? Math.round(performance.now() - lastSpeechEndPerfRef.current)
                      : (data.timings?.serverTotalMs || null);

                    const stageMetrics = calculateStageLatencies({
                      tSpeechFinalized: data.timings?.tSpeechFinalized || lastSpeechEndPerfRef.current,
                      tTranscriptionDone: data.timings?.tTranscriptionDone,
                      tTextReceived: data.timings?.tTextReceived,
                      tTtsStart: data.timings?.tTtsStart,
                      tAudioPlayable: audioArrivalPerf,
                      tAudioPlayStart: performance.now(),
                      wsNetworkMs: data.timings?.wsNetworkMs,
                      aiGenMs: data.timings?.aiGenMs,
                      ttsGenMs: 0,
                      audioPlayDelayMs: audioPlayDelay,
                      totalTurnaroundMs: totalTurnaround,
                    });

                    setLatencyMetrics({
                      ...stageMetrics,
                      recogToFirstInterimMs: data.timings?.recogToFirstInterimMs ?? recogToFirstInterimMsRef.current,
                      lastSpeechToCommitMs: data.timings?.lastSpeechToCommitMs ?? lastSpeechToCommitMsRef.current,
                      wsNetworkMs: data.timings?.wsNetworkMs ?? null,
                      aiGenMs: data.timings?.aiGenMs ?? null,
                      ttsGenMs: 0,
                      audioPlayDelayMs: audioPlayDelay,
                      totalTurnaroundMs: totalTurnaround,
                      measuredAt: new Date().toLocaleTimeString(),
                      ttsProvider: lockedTurnVoice
                        ? `Browser (${lockedTurnVoice.name}${data.fallbackReason ? ` · ${data.fallbackReason}` : ""})`
                        : `Browser Fallback (${data.fallbackReason || "Active"})`,
                      isStreamed: false,
                      engine: "browser-speech-synthesis",
                      model: "browser-sapi",
                      voiceIdentifier: lockedTurnVoice ? lockedTurnVoice.name : (data.voice || "System Voice"),
                      languageSelection: turnLanguage,
                      fallbackReason: data.fallbackReason || "rate_limit_429",
                    });
                  };
                }

                utterance.onend = () => {
                  currentSentenceIdx++;
                  speakNextSentence();
                };

                utterance.onerror = (synthErr) => {
                  console.warn("[LiveCall:TTS] Utterance playback notice:", synthErr?.error || synthErr);
                  currentSentenceIdx++;
                  speakNextSentence();
                };

                window.speechSynthesis.speak(utterance);
              };

              speakNextSentence();
            } else {
              setCallState("listening");
              if (recognitionModeRef.current === "web-speech" && !recognitionRef.current) {
                startSpeechRecognition();
              }
            }
          }

          if (type === "interrupted") {
            stopCompanionAudio();
            if (isCallActiveRef.current) {
              setCallState("listening");
              if (recognitionModeRef.current === "web-speech" && !recognitionRef.current) {
                startSpeechRecognition();
              }
            }
          }

          if (type === "call_ended") {
            setSavedSessionId(data.savedSessionId);
            setCallState("ended");
            cleanupAllResources();
          }

          if (type === "error") {
            toast.error(data.message || "A voice connection error occurred.");
            setDiagnosticStatus(data.message || "An error occurred");
            setCallState("listening");
            isTranscribingTurnRef.current = false;
            setTranscriptionStatus("idle");
            setTurnError({
              message: data.message || "Error generating response.",
              canRetry: Boolean(lastSentTextRef.current),
            });
          }
        } catch (err) {
          console.error("[LiveCall] Frame parse error:", err.message);
        }
      };

      ws.onerror = (err) => {
        console.warn("[LiveCall] WebSocket error:", err);
        if (isCallActiveRef.current) {
          setConnectionError("Voice connection error. Please verify your network and retry.");
          setCallState("error");
          cleanupAllResources();
        }
      };

      ws.onclose = (event) => {
        console.log(`[LiveCall] WebSocket closed: code=${event.code}`);
        if (isCallActiveRef.current && !isEndingRef.current) {
          setConnectionError("Call connection was disconnected unexpectedly.");
          setCallState("error");
          cleanupAllResources();
        }
      };
    } catch (err) {
      console.error("[LiveCall] Call initialization error:", err.message);
      setConnectionError(err.message || "Unable to start companion call.");
      setCallState("error");
      cleanupAllResources();
    }
  };

  // End Call & Clean up
  const handleEndCall = useCallback(() => {
    if (isEndingRef.current) return;
    isEndingRef.current = true;

    // Send end_call to server to persist transcript before tearing down socket
    sendWsMessage({ type: "end_call", saveTranscript: true });

    // Allow 200ms for socket write before closing
    setTimeout(() => {
      cleanupAllResources();
      if (isMountedRef.current) {
        setCallState("ended");
        setLiveCaption("");
        toast.success("Live Companion Call ended");
      }
    }, 200);
  }, [cleanupAllResources, sendWsMessage]);

  // Toggle Microphone Mute
  const handleToggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;

      // Enable/disable hardware audio track to prevent phantom volume levels while muted
      if (micStreamRef.current) {
        try {
          micStreamRef.current.getAudioTracks().forEach((track) => {
            track.enabled = !next;
          });
        } catch (e) {
          console.debug("[LiveCall:Mic] Mic track mute toggle notice:", e.message);
        }
      }

      if (next) {
        stopSpeechRecognition();
        setDiagnosticStatus("Microphone muted");
        toast.info("Microphone muted");
      } else {
        if (isCallActiveRef.current) {
          startSpeechRecognition();
        }
        setDiagnosticStatus("Listening to your microphone...");
        toast.success("Microphone unmuted");
      }
      return next;
    });
  };

  // Toggle Camera (Optional, disabled by default)
  const handleToggleCamera = async () => {
    if (isCameraActive) {
      stopCamera();
      toast.info("Camera turned off");
      return;
    }

    setCameraError(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Camera is not supported in this browser environment.");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      });

      cameraStreamRef.current = stream;
      if (cameraVideoRef.current) {
        cameraVideoRef.current.srcObject = stream;
      }
      setIsCameraActive(true);
      toast.success("Camera preview active (Private & Local)");
    } catch (err) {
      console.warn("[LiveCall] Camera permission notice:", err.message);
      const msg =
        err.name === "NotAllowedError" || err.name === "PermissionDeniedError"
          ? "Camera permission was denied. You can continue the voice call with camera off."
          : "Unable to access camera: " + err.message;
      setCameraError(msg);
      toast.error(msg);
    }
  };

  // Handle scrolling within visible in-call conversation window
  const handleTranscriptScroll = useCallback(() => {
    if (!transcriptContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = transcriptContainerRef.current;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 60;
    setIsUserScrolledUp(!isNearBottom);
  }, []);

  // Smart auto-scroll to newest message unless user scrolled up
  useEffect(() => {
    if (!isUserScrolledUp && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [transcripts, liveInterimText, transcriptionStatus, callState, isUserScrolledUp]);

  const scrollToBottom = useCallback(() => {
    setIsUserScrolledUp(false);
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, []);

  const isCallActive = ["connecting", "listening", "thinking", "speaking", "reconnecting"].includes(callState);

  return (
    <div className="relative min-h-[calc(100vh-140px)] flex flex-col justify-between max-w-4xl mx-auto px-4 sm:px-6 py-4 overflow-hidden">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between pb-3 border-b border-[#E9EAE7] dark:border-white/10">
        <div className="flex items-center gap-3">
          <Link
            to={createPageUrl("Chat")}
            onClick={() => {
              if (isCallActive) handleEndCall();
            }}
            className="w-9 h-9 rounded-2xl bg-white dark:bg-white/10 border border-[#E9EAE7] dark:border-white/10 flex items-center justify-center text-[#182B2A] dark:text-white hover:border-[#245746]/40 transition-colors shadow-xs active:scale-95"
            aria-label="Back to Chat"
            title="Return to Chat"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <div>
            <h1 className="font-heading font-bold text-sm sm:text-base text-[#182B2A] dark:text-white flex items-center gap-2">
              <span>Live Companion Call</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#DDE8DF] text-[#245746] dark:bg-white/10 dark:text-[#88c5ad] font-bold">
                Real-Time
              </span>
            </h1>
            <p className="text-[11px] text-[#697681] dark:text-white/50 flex items-center gap-1.5 font-medium">
              <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>Private & Scoped</span>
              {memoriesLoaded > 0 && (
                <>
                  <span>•</span>
                  <span>{memoriesLoaded} memories loaded</span>
                </>
              )}
            </p>
          </div>
        </div>

        {/* Call Timer & Transcript Toggle */}
        <div className="flex items-center gap-2">
          {isCallActive && (
            <div className="px-3 py-1 rounded-full bg-white dark:bg-white/10 border border-[#E9EAE7] dark:border-white/10 text-xs font-mono font-bold text-[#182B2A] dark:text-white shadow-2xs">
              {formatDuration(callDuration)}
            </div>
          )}

          {transcripts.length > 0 && (
            <button
              onClick={() => setIsTranscriptOpen((prev) => !prev)}
              className={cn(
                "h-8 px-3 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs active:scale-95",
                isTranscriptOpen
                  ? "bg-[#245746] text-white border-[#245746]"
                  : "bg-white dark:bg-white/10 text-[#182B2A] dark:text-white border-[#E9EAE7] dark:border-white/10 hover:bg-[#F7F5F0]"
              )}
              title="Toggle live call transcript"
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Transcript</span>
              <span className="w-4 h-4 rounded-full bg-emerald-500 text-white text-[10px] font-bold flex items-center justify-center">
                {transcripts.length}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Permission & Connection Warnings */}
      {micError && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="my-3 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start justify-between gap-3 shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Microphone Access Notice</p>
              <p className="text-[11px] leading-relaxed opacity-90">{micError}</p>
            </div>
          </div>
          <Button
            size="sm"
            onClick={handleRecheckPermission}
            className="h-7 text-xs rounded-xl bg-amber-600 hover:bg-amber-700 text-white flex-shrink-0"
          >
            <Mic className="w-3 h-3 mr-1" />
            Re-check Mic
          </Button>
        </motion.div>
      )}

      {connectionError && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="my-3 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 flex items-center justify-between gap-3 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <p className="text-[11px] font-medium">{connectionError}</p>
          </div>
          <Button
            size="sm"
            onClick={handleStartCall}
            className="h-7 text-xs rounded-xl bg-rose-600 hover:bg-rose-700 text-white"
          >
            <RotateCcw className="w-3 h-3 mr-1" />
            Retry
          </Button>
        </motion.div>
      )}

      {/* Main Center Stage: Human-Like Companion Avatar & Call Screen */}
      <div className="flex-1 flex flex-col items-center justify-start py-2 sm:py-4 relative w-full">
        {/* Animated AI Companion Avatar */}
        <div className="relative mb-2 flex items-center justify-center">
          <AIAvatar
            state={callState}
            isMuted={isMuted}
            className={cn("transition-all duration-300", isCallActive ? "scale-90 sm:scale-100" : "scale-100 my-auto")}
          />
        </div>

        {/* Clear Companion Status Pill */}
        <div className="mb-3 flex items-center justify-center gap-2 px-3 py-1 rounded-full bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10 text-xs text-[#697681] dark:text-white/70 backdrop-blur-xs">
          <span
            className={cn(
              "w-2 h-2 rounded-full transition-all",
              callState === "listening" && (isHearingSpeech || isRecordingUtterance)
                ? "bg-amber-500 scale-125 animate-ping"
                : callState === "listening"
                  ? "bg-emerald-500 animate-pulse"
                  : callState === "thinking"
                    ? "bg-amber-400 animate-spin"
                    : callState === "speaking"
                      ? "bg-teal-500 animate-bounce"
                      : "bg-gray-400"
            )}
          />
          <span className="font-semibold text-[11px] text-[#182B2A] dark:text-white">
            {callState === "connecting"
              ? "Connecting to companion..."
              : callState === "thinking"
                ? "Thinking..."
                : callState === "speaking"
                  ? "Speaking..."
                  : callState === "listening"
                    ? (isHearingSpeech || isRecordingUtterance ? "Listening to your voice..." : "Listening... speak whenever you're ready")
                    : "Ready for live call"}
          </span>
        </div>

        {/* Compact Voice & Hardware Settings Bar (Unified in one accessible place) */}
        <div className="w-full max-w-xl mx-auto mb-3 flex flex-wrap items-center justify-between gap-2 p-2 rounded-2xl bg-white/70 dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 text-xs shadow-2xs backdrop-blur-xs">
          {/* Microphone Selector */}
          <div className="flex items-center gap-1.5 flex-1 min-w-[170px]">
            {isBluetoothDeviceLabel(selectedMicLabel) ? (
              <Bluetooth className="w-3.5 h-3.5 text-blue-500 flex-shrink-0 animate-pulse" />
            ) : (
              <Mic className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            )}
            <select
              id="main-mic-selector"
              value={selectedMicId}
              onChange={(e) => handleSelectMicDevice(e.target.value)}
              className="w-full text-[11px] font-medium py-1 px-1.5 rounded-lg bg-transparent text-[#182B2A] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 truncate cursor-pointer"
              title="Select audio input microphone"
            >
              {availableMics.length === 0 ? (
                <option value="default">Default Microphone</option>
              ) : (
                availableMics.map((mic) => (
                  <option key={mic.deviceId} value={mic.deviceId} className="bg-white dark:bg-[#182B2A]">
                    {mic.isBluetooth ? "🎧 " : "🎙️ "}
                    {mic.label}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Speech Recognition Mode Toggle */}
          <div className="flex items-center gap-1 bg-[#F7F5F0] dark:bg-white/10 p-0.5 rounded-xl border border-[#E9EAE7] dark:border-white/10 text-[10px]">
            <button
              type="button"
              id="mode-selected-mic"
              onClick={() => handleSwitchRecognitionMode("selected-mic")}
              className={cn(
                "px-2 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1",
                recognitionMode === "selected-mic"
                  ? "bg-[#245746] text-white shadow-2xs"
                  : "text-[#697681] dark:text-white/60 hover:text-[#182B2A]"
              )}
              title="Selected Device Mode: Audio captured from exact selected device and transcribed via Gemini. Recommended for Bluetooth."
            >
              <span>🎧 Selected Mic</span>
            </button>
            <button
              type="button"
              id="mode-web-speech"
              onClick={() => handleSwitchRecognitionMode("web-speech")}
              className={cn(
                "px-2 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1",
                recognitionMode === "web-speech"
                  ? "bg-[#245746] text-white shadow-2xs"
                  : "text-[#697681] dark:text-white/60 hover:text-[#182B2A]"
              )}
              title="Web Speech Mode: Native continuous browser speech recognition."
            >
              <span>🌐 Web Speech</span>
            </button>
          </div>

          {/* Speech Language Selector */}
          <div className="flex items-center gap-1">
            <select
              id="main-lang-selector"
              value={speechLanguage}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="text-[11px] font-semibold py-1 px-2 rounded-xl bg-[#F7F5F0] dark:bg-white/10 border border-[#E9EAE7] dark:border-white/10 text-[#182B2A] dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
              title="Speech language model"
            >
              <option value="en-IN" className="bg-white dark:bg-[#182B2A]">English / Hinglish (en-IN)</option>
              <option value="hi-IN" className="bg-white dark:bg-[#182B2A]">Hindi (हिंदी, hi-IN)</option>
              <option value="en-US" className="bg-white dark:bg-[#182B2A]">English (US, en-US)</option>
              <option value="en-GB" className="bg-white dark:bg-[#182B2A]">English (UK, en-GB)</option>
            </select>
          </div>
        </div>

        {/* Visible In-Call Conversation Transcript Area */}
        <div className="w-full max-w-xl mx-auto rounded-3xl bg-white/95 dark:bg-[#14231f]/95 border border-[#E9EAE7] dark:border-white/10 shadow-md backdrop-blur-md overflow-hidden flex flex-col relative transition-all">
          {/* Conversation Header */}
          <div className="px-4 py-2 bg-[#F7F5F0] dark:bg-white/5 border-b border-[#E9EAE7] dark:border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="font-heading font-bold text-xs text-[#182B2A] dark:text-white">
                Conversation
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                {transcripts.length} {transcripts.length === 1 ? "turn" : "turns"}
              </span>
            </div>
            {isCallActive && callState === "speaking" && (
              <button
                type="button"
                onClick={handleInterrupt}
                className="px-2.5 py-1 rounded-full bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-all active:scale-95"
                title="Interrupt companion speech"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop Speaking</span>
              </button>
            )}
          </div>

          {/* Scrollable Messages Container */}
          <div
            ref={transcriptContainerRef}
            onScroll={handleTranscriptScroll}
            className="p-4 space-y-3 overflow-y-auto max-h-[280px] min-h-[160px] text-xs scroll-smooth"
          >
            {transcripts.length === 0 && !liveInterimText && !isRecordingUtterance && transcriptionStatus === "idle" && (
              <div className="py-8 text-center text-[#697681] dark:text-white/50 space-y-1.5 select-none">
                <Sparkles className="w-5 h-5 mx-auto text-emerald-500 opacity-80" />
                <p className="text-xs font-semibold text-[#182B2A] dark:text-white">
                  {isCallActive ? "Say hello to your companion to begin." : "Start a call to speak with your companion."}
                </p>
                <p className="text-[10.5px] opacity-75 max-w-xs mx-auto">
                  Speaks English, Hindi, and Hinglish. Your spoken words will transcribe and appear here in real time.
                </p>
              </div>
            )}

            {/* Committed Conversation Turns */}
            {transcripts.map((entry) => (
              <div
                key={entry.id}
                className={cn(
                  "flex flex-col max-w-[85%] transition-all",
                  entry.role === "user" ? "ml-auto items-end" : "mr-auto items-start"
                )}
              >
                <div className="flex items-center gap-1.5 text-[9.5px] font-semibold text-[#697681] dark:text-white/50 mb-1 px-1">
                  <span>{entry.role === "user" ? "You" : "EmoSense Companion"}</span>
                  {entry.timestamp && <span>• {entry.timestamp}</span>}
                  {entry.detectedMood && (
                    <span className="px-1.5 py-0.2 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-bold">
                      {entry.detectedMood}
                    </span>
                  )}
                </div>
                <div
                  className={cn(
                    "p-3 rounded-2xl text-xs sm:text-[13px] leading-relaxed shadow-2xs",
                    entry.role === "user"
                      ? "bg-[#245746] text-white rounded-tr-xs"
                      : "bg-white dark:bg-[#182B2A] text-[#182B2A] dark:text-white border border-[#E9EAE7] dark:border-white/10 rounded-tl-xs"
                  )}
                >
                  {entry.text}
                </div>
              </div>
            ))}

            {/* Provisional User Speech Bubble (Web Speech interim) */}
            {liveInterimText && (
              <div className="flex flex-col max-w-[85%] ml-auto items-end">
                <div className="flex items-center gap-1 text-[9.5px] font-bold text-emerald-600 dark:text-emerald-400 mb-1 px-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                  <span>You (Speaking...)</span>
                </div>
                <div className="p-3 rounded-2xl rounded-tr-xs text-xs sm:text-[13px] leading-relaxed border-2 border-dashed border-emerald-400 bg-emerald-50/80 dark:bg-emerald-950/40 text-[#182B2A] dark:text-white shadow-xs italic flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span>{liveInterimText}</span>
                    <span className="inline-block w-1.5 h-3 bg-emerald-500 animate-pulse" />
                  </div>
                  <div className="flex items-center justify-end gap-2 text-[10px] not-italic pt-1 border-t border-emerald-300/40">
                    <span className="text-[#697681] dark:text-white/60">Pause to send</span>
                    <button
                      type="button"
                      onClick={() => commitUserTurn(liveInterimText)}
                      className="px-2 py-0.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer transition-all active:scale-95"
                    >
                      Send now ⏎
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Provisional Utterance Recording Card (Selected Mic Mode) */}
            {isRecordingUtterance && recognitionMode === "selected-mic" && (
              <div className="flex flex-col max-w-[85%] ml-auto items-end">
                <div className="flex items-center gap-1 text-[9.5px] font-bold text-rose-600 dark:text-rose-400 mb-1 px-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
                  <span>Capturing Speech Audio ({recordingDurationSec}s)</span>
                </div>
                <div className="p-3 rounded-2xl rounded-tr-xs text-xs bg-rose-50/90 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-[#182B2A] dark:text-white shadow-xs space-y-2">
                  <div className="flex items-center gap-2">
                    <Mic className="w-4 h-4 text-rose-600 animate-pulse flex-shrink-0" />
                    <span className="font-medium text-[11px]">
                      Listening to {selectedMicLabel}...
                    </span>
                  </div>
                  <div className="w-40 h-2 bg-gray-200 dark:bg-white/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-500 transition-all duration-75 rounded-full"
                      style={{ width: `${Math.max(5, micAudioLevel)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[9.5px] text-[#697681] dark:text-white/60 pt-0.5">
                    <span>Pause when finished</span>
                    <button
                      type="button"
                      onClick={stopUtteranceRecording}
                      className="underline hover:text-rose-700 font-bold cursor-pointer"
                    >
                      Finish speech ⏎
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Provisional Transcribing Card (Selected Mic Mode) */}
            {transcriptionStatus === "transcribing" && (
              <div className="p-3 rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 shadow-xs flex items-center justify-between gap-3 animate-pulse">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-600 animate-spin" />
                  <div>
                    <p className="font-bold text-[11px]">Transcribing speech via Gemini...</p>
                    <p className="text-[10px] opacity-80">
                      {lastUtteranceDurationSec ? `${lastUtteranceDurationSec}s audio payload` : "Processing audio"}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Assistant Generating / Thinking Indicator */}
            {(callState === "thinking" || (transcriptionStatus === "completed" && transcripts[transcripts.length - 1]?.role === "user")) && (
              <div className="flex flex-col max-w-[85%] mr-auto items-start">
                <div className="flex items-center gap-1 text-[9.5px] font-bold text-emerald-600 dark:text-emerald-400 mb-1 px-1">
                  <Sparkles className="w-3 h-3 text-emerald-500 animate-spin" />
                  <span>EmoSense Companion</span>
                </div>
                <div className="p-3 rounded-2xl rounded-tl-xs bg-white dark:bg-[#182B2A] border border-[#E9EAE7] dark:border-white/10 text-xs shadow-2xs flex items-center gap-2 text-[#697681] dark:text-white/70">
                  <span>Thinking</span>
                  <span className="flex gap-1 items-center">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" style={{ animationDelay: "0ms" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" style={{ animationDelay: "150ms" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" style={{ animationDelay: "300ms" }} />
                  </span>
                </div>
              </div>
            )}

            {/* Recoverable Turn Error Card with Retry Button */}
            {turnError && (
              <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 shadow-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                  <p className="text-[11px] font-medium">{turnError.message}</p>
                </div>
                {turnError.canRetry && (
                  <button
                    type="button"
                    onClick={handleRetryLastTurn}
                    className="px-2.5 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 flex-shrink-0"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Scroll-to-bottom indicator when user scrolls up */}
          {isUserScrolledUp && (
            <button
              type="button"
              onClick={scrollToBottom}
              className="absolute bottom-3 right-4 px-2.5 py-1 rounded-full bg-[#245746] text-white text-[10px] font-bold shadow-md flex items-center gap-1 cursor-pointer hover:bg-[#1d4839] transition-all"
            >
              <ChevronDown className="w-3 h-3" />
              <span>Latest messages</span>
            </button>
          )}
        </div>

        {/* Start Call Action Button when Idle */}
        {!isCallActive && (
          <div className="mt-4 w-full max-w-xl mx-auto text-center">
            {!isAuthenticated ? (
              <Button
                onClick={openAuthModal}
                className="w-full h-12 rounded-2xl bg-[#245746] hover:bg-[#1d4839] text-white font-bold text-sm shadow-md transition-all active:scale-95 cursor-pointer"
              >
                <Lock className="w-4 h-4 mr-2" />
                Sign In to Start Call
              </Button>
            ) : (
              <Button
                id="start-call-button"
                onClick={handleStartCall}
                className="w-full h-12 rounded-2xl bg-[#245746] hover:bg-[#1d4839] text-white font-bold text-sm shadow-md shadow-[#245746]/20 transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Phone className="w-4 h-4 text-[#DDE8DF]" />
                <span>Start Live Companion Call</span>
              </Button>
            )}
          </div>
        )}

        {/* Collapsed Advanced Diagnostics Accordion (Closed by default) */}
        <div className="w-full max-w-xl mx-auto mt-4 rounded-2xl bg-white/70 dark:bg-white/5 border border-[#E9EAE7] dark:border-white/10 shadow-2xs backdrop-blur-md overflow-hidden text-left text-xs transition-all">
          <button
            type="button"
            id="toggle-advanced-diagnostics"
            onClick={() => setIsDiagnosticPanelOpen((prev) => !prev)}
            className="w-full px-4 py-2.5 bg-[#F7F5F0] dark:bg-white/5 flex items-center justify-between cursor-pointer select-none text-left"
          >
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="font-heading font-bold text-xs text-[#182B2A] dark:text-white">
                Advanced Diagnostics
              </span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-white/60">
                {isDiagnosticPanelOpen ? "Open" : "Collapsed"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-gray-500 dark:text-white/60 text-[11px]">
              <span>{isDiagnosticPanelOpen ? "Hide technical telemetry" : "Show technical telemetry"}</span>
              {isDiagnosticPanelOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </div>
          </button>

          {isDiagnosticPanelOpen && (
            <div className="p-4 space-y-3.5 border-t border-[#E9EAE7] dark:border-white/10">
              {/* Device Disconnect Notice if applicable */}
              {deviceFallbackNotice && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 mt-0.5" />
                    <span>{deviceFallbackNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeviceFallbackNotice(null)}
                    className="text-amber-700 dark:text-amber-400 hover:opacity-75 text-[10px] font-bold"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Hardware Mic Level Meter */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#182B2A] dark:text-white flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Hardware Mic Level:</span>
                  </span>
                  <span className="font-mono font-bold text-[#182B2A] dark:text-white">
                    {micAudioLevel}% {micAudioLevel > 20 ? "(Clear Voice)" : micAudioLevel > 5 ? "(Ambient)" : "(Silent)"}
                  </span>
                </div>
                <div className="w-full h-2.5 bg-gray-100 dark:bg-white/10 rounded-full overflow-hidden border border-[#E9EAE7] dark:border-white/10">
                  <div
                    className={cn(
                      "h-full transition-all duration-75 rounded-full",
                      micAudioLevel > 30 ? "bg-emerald-500" : micAudioLevel > 8 ? "bg-amber-400" : "bg-gray-400"
                    )}
                    style={{ width: `${Math.max(2, micAudioLevel)}%` }}
                  />
                </div>
              </div>

              {/* Technical Routing Guidance */}
              <div className="p-2.5 rounded-xl bg-[#F7F5F0] dark:bg-white/5 border border-[#E9EAE7] dark:border-white/5 text-[10px] text-[#697681] dark:text-white/60 space-y-1">
                <p>
                  <strong>Web Speech Routing:</strong> Chromium routes Web Speech recognition through the Windows Default Recording Device. For Bluetooth headset with Web Speech, set your headset as the <em>Default Device</em> in Windows Sound Settings.
                </p>
                <p>
                  <strong>Selected Mic Mode:</strong> Audio is captured directly from the exact hardware device chosen above (supports Bluetooth headsets directly) and transcribed via Gemini.
                </p>
              </div>

              {/* 6-Stage Latency Telemetry Grid */}
              <div className="p-3 rounded-2xl bg-gradient-to-br from-emerald-500/5 to-teal-500/10 dark:from-emerald-500/10 dark:to-teal-500/5 border border-emerald-500/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-bold text-xs text-[#182B2A] dark:text-white">
                    <Zap className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Stage-by-Stage Latency Telemetry</span>
                  </div>
                  {latencyMetrics.totalTurnaroundMs !== null ? (
                    <span
                      className="px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300 flex items-center gap-1"
                      title="Total speech-to-ear turnaround"
                    >
                      <Timer className="w-3 h-3" />
                      <span>Total: {(latencyMetrics.totalTurnaroundMs / 1000).toFixed(2)}s</span>
                    </span>
                  ) : (
                    <span className="text-[10px] text-gray-500 dark:text-white/40 italic">Awaiting voice turn...</span>
                  )}
                </div>

                {/* 6 Stage Breakdown Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[10px]">
                  <div className="p-2 rounded-xl bg-white/70 dark:bg-white/5 border border-emerald-500/15">
                    <span className="text-gray-500 dark:text-white/50 block">1. Speech Finalized</span>
                    <span className="font-mono font-bold text-[#182B2A] dark:text-white">
                      {latencyMetrics.stage1SpeechToTranscribedMs !== null ? `${latencyMetrics.stage1SpeechToTranscribedMs} ms` : (latencyMetrics.wsNetworkMs ? `${latencyMetrics.wsNetworkMs} ms` : "--")}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-white/70 dark:bg-white/5 border border-emerald-500/15">
                    <span className="text-gray-500 dark:text-white/50 block">2. Text Received</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {latencyMetrics.aiGenMs !== null ? `${latencyMetrics.aiGenMs} ms` : "--"}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-white/70 dark:bg-white/5 border border-emerald-500/15">
                    <span className="text-gray-500 dark:text-white/50 block">3. TTS Start</span>
                    <span className="font-mono font-bold text-[#182B2A] dark:text-white">
                      {latencyMetrics.stage3TextReceivedToTtsStartMs !== null ? `${latencyMetrics.stage3TextReceivedToTtsStartMs} ms` : "0 ms"}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-white/70 dark:bg-white/5 border border-emerald-500/15">
                    <span className="text-gray-500 dark:text-white/50 block">4. Audio Playable</span>
                    <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                      {latencyMetrics.ttsGenMs !== null ? `${latencyMetrics.ttsGenMs} ms` : "--"}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-white/70 dark:bg-white/5 border border-emerald-500/15">
                    <span className="text-gray-500 dark:text-white/50 block">5. Audio Playing</span>
                    <span className="font-mono font-bold text-[#182B2A] dark:text-white">
                      {latencyMetrics.audioPlayDelayMs !== null ? `${latencyMetrics.audioPlayDelayMs} ms` : "--"}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-white/70 dark:bg-white/5 border border-emerald-500/15">
                    <span className="text-gray-500 dark:text-white/50 block">Provider</span>
                    <span className="font-mono font-bold text-[#182B2A] dark:text-white truncate block">
                      {latencyMetrics.ttsProvider || "--"} {latencyMetrics.isStreamed ? "⚡ (Streamed)" : ""}
                    </span>
                  </div>
                </div>

                {/* Minimal, Privacy-Safe Voice Diagnostic Metadata */}
                {latencyMetrics.engine && (
                  <div className="pt-1.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-emerald-500/15 text-[10px]">
                    <div className="flex items-center gap-1.5 text-gray-600 dark:text-white/70">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">Voice Diagnostic:</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-mono font-bold">
                        {latencyMetrics.engine === "gemini-tts" ? "Gemini Neural" : "Browser Fallback"}
                      </span>
                      <span className="font-mono text-gray-500 dark:text-white/60">
                        {latencyMetrics.voiceIdentifier || "--"}
                      </span>
                      <span className="font-mono text-gray-400 dark:text-white/40">
                        ({latencyMetrics.languageSelection || "--"})
                      </span>
                    </div>
                    {latencyMetrics.fallbackReason && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-mono text-[9px] font-semibold">
                        Fallback: {latencyMetrics.fallbackReason}
                      </span>
                    )}
                  </div>
                )}

                {/* Silence Threshold Preset Controls */}
                <div className="pt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-emerald-500/15 text-[10px]">
                  <div className="flex items-center gap-1 text-gray-600 dark:text-white/70 font-medium">
                    <Clock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Silence Threshold Preset:</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[
                      { label: "Snappy (900ms)", val: 900 },
                      { label: "Balanced (1500ms)", val: 1500 },
                      { label: "Patient (2000ms)", val: 2000 },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => {
                          silenceThresholdRef.current = preset.val;
                          setSilenceThresholdMs(preset.val);
                        }}
                        className={cn(
                          "px-2 py-0.5 rounded-lg text-[9px] font-bold font-mono transition-all cursor-pointer",
                          silenceThresholdMs === preset.val
                            ? "bg-[#245746] text-white shadow-2xs"
                            : "bg-white/80 dark:bg-white/10 text-gray-700 dark:text-white/70 hover:bg-gray-100"
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Recognition Lifecycle Triggers & Raw Buffers */}
              <div className="space-y-2 text-[10px] text-[#697681] dark:text-white/60">
                <div className="flex flex-wrap gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 font-mono">
                    audioStarted: {speechLifecycle.audioStarted ? "YES" : "NO"}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 font-mono">
                    soundDetected: {speechLifecycle.soundDetected ? "YES" : "NO"}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 font-mono">
                    speechDetected: {speechLifecycle.speechDetected ? "YES" : "NO"}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 font-mono">
                    sessions: {speechLifecycle.sessionCount}
                  </span>
                </div>
                <div className="p-2 rounded-xl bg-gray-50 dark:bg-white/5 border border-[#E9EAE7] dark:border-white/5 font-mono break-words">
                  Raw Buffer: {finalTranscriptDebug || interimTranscriptDebug || "(Buffer empty)"}
                </div>
              </div>

              {/* Diagnostic Triggers */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#E9EAE7] dark:border-white/10">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[10px] rounded-xl border-[#E9EAE7] dark:border-white/10 cursor-pointer"
                  onClick={handleRecheckPermission}
                >
                  <Mic className="w-3 h-3 mr-1 text-emerald-600" />
                  Re-check Mic Permission
                </Button>

                {isCallActive && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[10px] rounded-xl border-[#E9EAE7] dark:border-white/10 cursor-pointer"
                      disabled={!interimTranscriptDebug && !finalTranscriptDebug}
                      onClick={() => commitUserTurn(finalTranscriptDebug || interimTranscriptDebug || pendingTranscriptRef.current)}
                    >
                      <Send className="w-3 h-3 mr-1" />
                      Force Commit Speech
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[10px] rounded-xl border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                      onClick={handleSendTestTurn}
                    >
                      <Radio className="w-3 h-3 mr-1" />
                      Send Diagnostic Turn
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Optional Camera PIP (Picture-in-Picture) Preview */}
      <AnimatePresence>
        {isCameraActive && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, y: 20 }}
            className="fixed bottom-24 right-4 sm:right-8 z-30 w-36 h-48 sm:w-44 sm:h-56 rounded-3xl overflow-hidden bg-black/90 border-2 border-[#245746] shadow-2xl flex flex-col justify-between p-2"
          >
            <video
              ref={cameraVideoRef}
              autoPlay
              muted
              playsInline
              className="absolute inset-0 w-full h-full object-cover -scale-x-100"
            />
            <div className="relative z-10 flex items-center justify-between text-[10px] font-bold text-white bg-black/50 backdrop-blur-md px-2 py-0.5 rounded-full">
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                <span>You</span>
              </span>
              <button onClick={stopCamera} className="hover:text-rose-400 p-0.5" title="Turn off camera">
                ✕
              </button>
            </div>
            <div className="relative z-10 text-[9px] font-semibold text-white/80 bg-black/50 backdrop-blur-md px-2 py-0.5 rounded-full text-center">
              Local preview only
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live Transcript Drawer Modal */}
      <AnimatePresence>
        {isTranscriptOpen && (
          <motion.div
            initial={{ opacity: 0, x: 300 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 300 }}
            className="fixed top-14 sm:top-16 right-0 bottom-0 z-40 w-full max-w-md bg-white dark:bg-[#121f1b] border-l border-[#E9EAE7] dark:border-white/10 shadow-2xl flex flex-col"
          >
            <div className="p-4 border-b border-[#E9EAE7] dark:border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#245746] dark:text-[#88c5ad]" />
                <h3 className="font-heading font-bold text-sm text-[#182B2A] dark:text-white">Full Transcript</h3>
              </div>
              <button
                onClick={() => setIsTranscriptOpen(false)}
                className="w-7 h-7 rounded-full bg-[#F7F5F0] dark:bg-white/10 text-[#697681] hover:text-[#182B2A] dark:text-white flex items-center justify-center text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {transcripts.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#697681] dark:text-white/50 space-y-1">
                  <p>Start speaking to generate a live transcript.</p>
                  <p className="text-[11px] opacity-75">All dialogue will appear here in real-time.</p>
                </div>
              ) : (
                transcripts.map((entry) => (
                  <div
                    key={entry.id}
                    className={cn(
                      "p-3 rounded-2xl text-xs space-y-1",
                      entry.role === "user"
                        ? "bg-[#DDE8DF]/50 text-[#182B2A] dark:bg-white/10 dark:text-white ml-6"
                        : "bg-white dark:bg-[#162723] text-[#182B2A] dark:text-white mr-6 border border-[#E9EAE7] dark:border-white/10 shadow-2xs"
                    )}
                  >
                    <div className="flex items-center justify-between text-[10px] font-bold opacity-60">
                      <span>{entry.role === "user" ? "You" : "Companion"}</span>
                      <span>{entry.timestamp}</span>
                    </div>
                    <p className="leading-relaxed">{entry.text}</p>
                  </div>
                ))
              )}
            </div>

            <div className="p-3 border-t border-[#E9EAE7] dark:border-white/10 bg-[#F7F5F0]/50 dark:bg-white/5 text-[11px] text-[#697681] dark:text-white/60 text-center">
              Transcript will automatically save to your Chat History upon call completion.
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Call Summary Modal when Call is Ended */}
      <AnimatePresence>
        {callState === "ended" && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          >
            <div className="w-full max-w-md p-6 rounded-3xl bg-white dark:bg-[#14231f] border border-[#E9EAE7] dark:border-white/10 shadow-2xl space-y-5 text-center">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#DDE8DF] text-[#245746] flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" />
              </div>

              <div className="space-y-1">
                <h3 className="font-heading font-extrabold text-lg text-[#182B2A] dark:text-white">Call Concluded</h3>
                <p className="text-xs text-[#697681] dark:text-white/60">
                  Total Call Duration:{" "}
                  <span className="font-bold text-[#182B2A] dark:text-white">{formatDuration(callDuration)}</span>
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F7F5F0] dark:bg-white/5 text-xs text-left space-y-1.5 border border-[#E9EAE7] dark:border-white/10">
                <div className="flex items-center justify-between font-semibold text-[#182B2A] dark:text-white">
                  <span>Conversation Turns</span>
                  <span className="font-bold">{transcripts.length}</span>
                </div>
                {savedSessionId && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1 font-medium">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Saved to your personal wellness history</span>
                  </p>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                <Button
                  className="flex-1 rounded-2xl h-11 bg-[#245746] hover:bg-[#1d4839] text-white text-xs font-semibold cursor-pointer"
                  onClick={() => navigate(createPageUrl("Chat"))}
                >
                  <MessageCircle className="w-4 h-4 mr-1.5" />
                  <span>Return to Chat</span>
                </Button>

                <Button
                  variant="outline"
                  className="flex-1 rounded-2xl h-11 border-[#E9EAE7] dark:border-white/10 text-xs font-semibold cursor-pointer"
                  onClick={() => {
                    setCallState("idle");
                    setTranscripts([]);
                    setCallDuration(0);
                    setSavedSessionId(null);
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                  <span>Start New Call</span>
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Sticky Control Bar (Visible when in-call) */}
      {isCallActive && (
        <div className="pt-3 pb-1 flex items-center justify-center gap-3 sm:gap-4">
          {/* Microphone Mute / Unmute */}
          <button
            id="toggle-mute-button"
            onClick={handleToggleMute}
            className={cn(
              "w-11 h-11 rounded-2xl flex items-center justify-center transition-all shadow-sm active:scale-95 cursor-pointer",
              isMuted
                ? "bg-rose-100 text-rose-700 border border-rose-300 dark:bg-rose-950/60 dark:text-rose-300"
                : "bg-white dark:bg-white/10 text-[#182B2A] dark:text-white border border-[#E9EAE7] dark:border-white/10 hover:border-[#245746]"
            )}
            title={isMuted ? "Unmute microphone" : "Mute microphone"}
            aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
          >
            {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          {/* Interrupt / Stop Speaking Button (Visible when companion is speaking or thinking) */}
          {(callState === "speaking" || callState === "thinking") && (
            <button
              id="interrupt-ai-button"
              onClick={handleInterrupt}
              className="h-11 px-4 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-amber-500/20 transition-all active:scale-95 cursor-pointer"
              title="Interrupt companion and speak"
              aria-label="Stop speaking"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop Speaking</span>
            </button>
          )}

          {/* Optional Camera Toggle */}
          <button
            id="toggle-camera-button"
            onClick={handleToggleCamera}
            className={cn(
              "w-11 h-11 rounded-2xl flex items-center justify-center transition-all shadow-sm active:scale-95 cursor-pointer",
              isCameraActive
                ? "bg-emerald-600 text-white shadow-emerald-600/30"
                : "bg-white dark:bg-white/10 text-[#182B2A] dark:text-white border border-[#E9EAE7] dark:border-white/10 hover:border-[#245746]"
            )}
            title={isCameraActive ? "Turn off camera preview" : "Enable camera preview"}
            aria-label={isCameraActive ? "Turn off camera" : "Enable camera preview"}
          >
            {isCameraActive ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          </button>

          {/* End Call Button */}
          <button
            id="end-call-button"
            onClick={handleEndCall}
            className="h-11 px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-2 shadow-md shadow-rose-600/30 transition-all active:scale-95 cursor-pointer"
            title="End Companion Call"
            aria-label="End call"
          >
            <PhoneOff className="w-4 h-4" />
            <span>End Call</span>
          </button>
        </div>
      )}
    </div>
  );
}
