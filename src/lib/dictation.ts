export type DictationState = "idle" | "starting" | "listening" | "stopping";
interface SpeechResult { readonly [index: number]: { transcript: string } }
interface SpeechResultEvent { results: ArrayLike<SpeechResult> }
export interface SpeechRecognizer {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type SpeechConstructor = new () => SpeechRecognizer;
export interface DictationController { start(): void; stop(): void; cancel(): void }
let active: DictationController | null = null;

export function speechConstructor(): SpeechConstructor | undefined {
  if (typeof window === "undefined" || !window.isSecureContext) return undefined;
  const browser = window as Window & {
    SpeechRecognition?: SpeechConstructor; webkitSpeechRecognition?: SpeechConstructor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function dictationError(code: string): string {
  if (code === "not-allowed" || code === "service-not-allowed")
    return "Microphone permission was denied. Allow it in Chrome’s site settings, then try again. You can still type.";
  if (code === "audio-capture") return "No microphone is available. Check your microphone and try again.";
  if (code === "no-speech") return "No speech was detected. Try dictating again, or type your message.";
  if (code === "network") return "Chrome’s speech service could not connect. Retry, or type your message.";
  return "Dictation could not start or was interrupted. Your text is preserved; you can retry or type.";
}

export function createDictation(Recognition: SpeechConstructor, options: {
  text: string;
  language: string;
  onText: (text: string) => void;
  onState: (state: DictationState) => void;
  onError: (message: string) => void;
  maxDurationMs?: number;
}): DictationController {
  const recognition = new Recognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = options.language;
  let ended = false;
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const prefix = options.text.trimEnd();

  function finish() {
    if (ended) return;
    ended = true;
    clearTimeout(timer); clearTimeout(stopTimer);
    recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
    try { recognition.abort(); } catch { /* The browser may already have ended capture. */ }
    if (active === controller) active = null;
    options.onState("idle");
  }

  const controller: DictationController = {
    start() {
      if (started || ended) return;
      started = true;
      active?.cancel();
      active = controller;
      options.onState("starting");
      recognition.onstart = () => { if (!ended) options.onState("listening"); };
      recognition.onresult = event => {
        if (ended) return;
        // Results contain the full current session, including revised interim speech.
        const speech = Array.from(event.results, result => result[0].transcript).join(" ").trim();
        const text = [prefix, speech].filter(Boolean).join(" ");
        options.onText(text.slice(0, 2000));
        if (text.length >= 2000) controller.stop();
      };
      recognition.onerror = event => {
        if (ended) return;
        if (event.error !== "aborted") options.onError(dictationError(event.error));
        finish();
      };
      recognition.onend = finish;
      timer = setTimeout(() => {
        options.onError("Dictation stopped after one minute. Review your text, or start another dictation.");
        finish();
      }, options.maxDurationMs ?? 60_000);
      try { recognition.start(); }
      catch { options.onError(dictationError("start-failed")); finish(); }
    },
    stop() {
      if (ended || !started || stopTimer) return;
      options.onState("stopping");
      stopTimer = setTimeout(finish, 1500);
      try { recognition.stop(); } catch { finish(); }
    },
    cancel: finish,
  };
  return controller;
}
