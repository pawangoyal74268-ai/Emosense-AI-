import { memo } from "react";
import { motion } from "framer-motion";
import { Sparkles, Radio } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Animated AI Avatar for EmoSense Live Companion Call
 * Renders an expressive, friendly companion avatar with reactive aura rings,
 * animated facial features (eyes, mouth), and state indicators for:
 * connecting, listening, thinking, speaking, and ended.
 *
 * @param {{
 *   state: "idle" | "connecting" | "listening" | "thinking" | "speaking" | "reconnecting" | "ended" | "error";
 *   isMuted?: boolean;
 *   audioLevel?: number; // 0 to 1
 *   className?: string;
 * }} props
 */
function AIAvatar({
  state = "listening",
  isMuted = false,
  audioLevel = 0.5,
  className,
}) {
  const isSpeaking = state === "speaking";
  const isListening = state === "listening";
  const isThinking = state === "thinking";
  const isConnecting = state === "connecting" || state === "reconnecting";
  const isIdle = state === "idle";
  const isEnded = state === "ended";

  return (
    <div className={cn("relative flex flex-col items-center justify-center select-none", className)}>
      {/* Outer Radiating Soundwave / Aura Rings */}
      <div className="relative w-48 h-48 sm:w-56 sm:h-56 flex items-center justify-center">
        {/* Ring 1 - Deep outer pulse */}
        <motion.div
          animate={
            isSpeaking
              ? { scale: [1, 1.35, 1], opacity: [0.15, 0.45, 0.15] }
              : isListening
              ? { scale: [1, 1.15, 1], opacity: [0.1, 0.25, 0.1] }
              : isThinking
              ? { rotate: 360, opacity: [0.2, 0.5, 0.2] }
              : isIdle
              ? { scale: [1, 1.05, 1], opacity: [0.08, 0.18, 0.08] }
              : { scale: 1, opacity: 0.08 }
          }
          transition={{
            duration: isSpeaking ? 1.4 : isThinking ? 4 : isIdle ? 3 : 2.5,
            repeat: Infinity,
            ease: "easeInOut",
          }}
          className={cn(
            "absolute inset-0 rounded-full border-2",
            isSpeaking
              ? "border-emerald-500/40 bg-emerald-500/10 dark:bg-emerald-400/10"
              : isListening
              ? "border-[#245746]/30 bg-[#245746]/5 dark:border-emerald-400/20"
              : isThinking
              ? "border-amber-400/40 border-dashed bg-amber-400/5"
              : isIdle
              ? "border-emerald-500/20 bg-emerald-500/5 dark:border-emerald-400/10"
              : isEnded
              ? "border-slate-300 dark:border-white/10"
              : "border-emerald-400/20"
          )}
        />

        {/* Ring 2 - Mid reactive glow */}
        <motion.div
          animate={
            isSpeaking
              ? { scale: [1, 1.2, 1], opacity: [0.25, 0.6, 0.25] }
              : isListening
              ? { scale: [1, 1.08, 1], opacity: [0.15, 0.35, 0.15] }
              : isThinking
              ? { scale: [1, 1.1, 1], opacity: [0.3, 0.6, 0.3] }
              : { scale: 1, opacity: 0.1 }
          }
          transition={{
            duration: isSpeaking ? 1.0 : 2.0,
            repeat: Infinity,
            ease: "easeInOut",
            delay: 0.2,
          }}
          className={cn(
            "absolute inset-3 sm:inset-4 rounded-full border",
            isSpeaking
              ? "border-emerald-400/60 shadow-[0_0_30px_rgba(16,185,129,0.25)]"
              : isListening
              ? "border-[#245746]/40 shadow-[0_0_20px_rgba(36,87,70,0.15)]"
              : isThinking
              ? "border-amber-300/60 shadow-[0_0_25px_rgba(251,191,36,0.2)]"
              : "border-slate-200 dark:border-white/10"
          )}
        />

        {/* Main Avatar Body Orb */}
        <motion.div
          animate={
            isSpeaking
              ? { y: [0, -4, 0], scale: [1, 1.02, 1] }
              : isListening
              ? { y: [0, -2, 0] }
              : isThinking
              ? { rotate: [0, 2, -2, 0] }
              : { y: 0 }
          }
          transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
          className={cn(
            "relative w-36 h-36 sm:w-44 sm:h-44 rounded-full flex flex-col items-center justify-center shadow-xl transition-all duration-300",
            isSpeaking
              ? "bg-gradient-to-br from-[#245746] via-[#2f6e59] to-[#1d4839] text-white shadow-emerald-900/20"
              : isListening || isIdle
              ? "bg-gradient-to-br from-[#245746] to-[#182B2A] text-white shadow-emerald-950/25"
              : isThinking
              ? "bg-gradient-to-br from-[#2d5045] via-[#3a6857] to-[#1f3a31] text-white shadow-teal-900/20"
              : isConnecting
              ? "bg-gradient-to-br from-[#3b594f] to-[#1e332c] text-white/90"
              : "bg-gradient-to-br from-slate-600 to-slate-800 text-white/80"
          )}
        >
          {/* Subtle Inner Gradient Highlight */}
          <div className="absolute inset-1.5 rounded-full bg-gradient-to-t from-black/20 via-transparent to-white/20 pointer-events-none" />

          {/* Top Companion Sparkle Crest */}
          <div className="absolute top-4 sm:top-5 flex items-center gap-1 opacity-80">
            <Sparkles className="w-3.5 h-3.5 text-[#DDE8DF] animate-pulse" />
          </div>

          {/* Expressive Face Elements */}
          <div className="flex flex-col items-center justify-center space-y-3.5 sm:space-y-4 pt-2">
            {/* Eyes Row */}
            <div className="flex items-center gap-7 sm:gap-9">
              {/* Left Eye */}
              <motion.div
                animate={
                  isThinking
                    ? { y: [0, -2, 0] }
                    : isSpeaking
                    ? { scaleY: [1, 1.1, 1] }
                    : { scaleY: [1, 1, 0.1, 1] }
                }
                transition={
                  isSpeaking
                    ? { duration: 0.8, repeat: Infinity }
                    : { duration: 3.8, repeat: Infinity, times: [0, 0.9, 0.95, 1] }
                }
                className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-white shadow-xs flex items-center justify-center"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-[#182B2A]" />
              </motion.div>

              {/* Right Eye */}
              <motion.div
                animate={
                  isThinking
                    ? { y: [0, -2, 0] }
                    : isSpeaking
                    ? { scaleY: [1, 1.1, 1] }
                    : { scaleY: [1, 1, 0.1, 1] }
                }
                transition={
                  isSpeaking
                    ? { duration: 0.8, repeat: Infinity }
                    : { duration: 3.8, repeat: Infinity, times: [0, 0.9, 0.95, 1] }
                }
                className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-white shadow-xs flex items-center justify-center"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-[#182B2A]" />
              </motion.div>
            </div>

            {/* Mouth Animation */}
            {isSpeaking ? (
              // Speaking mouth: oscillating friendly speech curve
              <motion.div
                animate={{
                  height: [6, 14, 8, 16, 6],
                  width: [18, 24, 20, 26, 18],
                }}
                transition={{ duration: 0.7, repeat: Infinity, ease: "easeInOut" }}
                className="rounded-full bg-white/95 shadow-inner"
              />
            ) : isThinking ? (
              // Thinking mouth: small round curious "o"
              <motion.div
                animate={{ scale: [1, 1.2, 1] }}
                transition={{ duration: 1.2, repeat: Infinity }}
                className="w-3 h-3 rounded-full border-2 border-white/80 bg-white/30"
              />
            ) : isEnded ? (
              // Ended mouth: peaceful calm line
              <div className="w-5 h-1 rounded-full bg-white/50" />
            ) : (
              // Listening / Idle mouth: warm friendly smile
              <motion.svg
                width="24"
                height="8"
                viewBox="0 0 24 8"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="text-white/90"
              >
                <path
                  d="M2 2C6 6 18 6 22 2"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </motion.svg>
            )}
          </div>

          {/* Active Audio Visualizer Mini Bars (Rendered when Speaking) */}
          {isSpeaking && (
            <div className="absolute -bottom-3 sm:-bottom-4 flex items-end gap-1 px-3 py-1 rounded-full bg-[#182B2A]/90 backdrop-blur-md border border-emerald-400/30 shadow-md">
              {[0.4, 0.8, 1, 0.6, 0.9, 0.5, 0.7].map((heightScale, i) => (
                <motion.div
                  key={i}
                  animate={{
                    height: [4, 16 * heightScale, 4],
                  }}
                  transition={{
                    duration: 0.45,
                    repeat: Infinity,
                    delay: i * 0.08,
                    ease: "easeInOut",
                  }}
                  className="w-1 rounded-full bg-emerald-400"
                />
              ))}
            </div>
          )}
        </motion.div>
      </div>

      {/* Status Label & State Badge */}
      <div className="mt-5 flex flex-col items-center gap-1.5">
        <div
          className={cn(
            "inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold tracking-wide shadow-xs transition-colors",
            isSpeaking
              ? "bg-emerald-100 text-emerald-900 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
              : isThinking
              ? "bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800"
              : isListening
              ? "bg-[#DDE8DF] text-[#245746] border border-[#245746]/20 dark:bg-white/10 dark:text-[#88c5ad] dark:border-white/10"
              : isIdle
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
              : isConnecting
              ? "bg-blue-100 text-blue-900 border border-blue-300 dark:bg-blue-950/60 dark:text-blue-300"
              : "bg-slate-100 text-slate-700 border border-slate-300 dark:bg-white/5 dark:text-white/60"
          )}
        >
          {isSpeaking ? (
            <>
              <Radio className="w-3.5 h-3.5 animate-pulse text-emerald-600 dark:text-emerald-400" />
              <span>Speaking</span>
            </>
          ) : isThinking ? (
            <>
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
                className="w-3.5 h-3.5 border-2 border-amber-600 border-t-transparent rounded-full"
              />
              <span>Thinking...</span>
            </>
          ) : isListening ? (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              <span>{isMuted ? "Mic Muted" : "Listening..."}</span>
            </>
          ) : isConnecting ? (
            <>
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
                className="w-3.5 h-3.5 border-2 border-blue-600 border-t-transparent rounded-full"
              />
              <span>{state === "reconnecting" ? "Reconnecting..." : "Connecting..."}</span>
            </>
          ) : isIdle ? (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>Ready to Connect</span>
            </>
          ) : (
            <>
              <span className="w-2 h-2 rounded-full bg-slate-400" />
              <span>Call Ended</span>
            </>
          )}
        </div>

        <p className="text-[11px] text-[#697681] dark:text-white/50 text-center font-medium max-w-xs">
          {isSpeaking
            ? "Tap speak or interrupt anytime to cut in"
            : isListening
            ? isMuted
              ? "Unmute your microphone to speak"
              : "Speak naturally — your companion is listening"
            : isThinking
            ? "Reflecting on what you said..."
            : isConnecting
            ? "Setting up private audio channel..."
            : isIdle
            ? "Ready to begin — click Start Call when ready"
            : "Conversation concluded"}
        </p>
      </div>
    </div>
  );
}

export default memo(AIAvatar);
