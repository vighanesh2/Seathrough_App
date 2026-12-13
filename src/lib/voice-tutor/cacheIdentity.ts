import { createHash } from "node:crypto";
import { getLlmConfig } from "@/lib/env";
import { VOICE_PLAN_CACHE_VERSION } from "@/lib/voice-tutor/brain";
import type { VoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import {
  WHITEBOARD_CACHE_VERSION,
  whiteboardPromptText,
} from "@/lib/voice-tutor/whiteboard/generate";

/** Model identity without secrets; null if no model is configured. */
function modelIdentity(): Record<string, string> | null {
  try {
    const cfg = getLlmConfig();
    return { provider: cfg.provider, model: cfg.model };
  } catch {
    return null;
  }
}

/** Everything besides the question that shapes a Smart Tutor lesson plan. */
export function voicePlanGenerationIdentity(): Record<string, unknown> | null {
  const model = modelIdentity();
  if (!model) return null;
  return {
    ...model,
    planVersion: VOICE_PLAN_CACHE_VERSION,
    // Web research changes the grounding, so lessons with/without it differ.
    research: Boolean(process.env.TAVILY_API_KEY?.trim()),
  };
}

export function whiteboardGenerationIdentity(style: VoiceTutorStyle): Record<string, unknown> | null {
  const model = modelIdentity();
  if (!model) return null;
  return {
    ...model,
    boardVersion: WHITEBOARD_CACHE_VERSION,
    prompt: createHash("sha256").update(whiteboardPromptText(style)).digest("hex").slice(0, 16),
  };
}
