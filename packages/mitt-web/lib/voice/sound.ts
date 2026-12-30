// The microphone and the loudspeaker of a call. The work is done in the
// browser's audio thread (worklet.mjs); this opens both, hands pieces of sound
// to and fro, and lets go of everything when it is over.

export type MicrophoneTrouble = "refused" | "none" | "taken" | "insecure" | "broken";

/** Why there is no sound to talk with. */
export class SoundError extends Error {
  constructor(readonly trouble: MicrophoneTrouble) {
    super(trouble);
  }
}

/** What to do about it. */
export const TROUBLE: Readonly<Record<MicrophoneTrouble, string>> = {
  refused: "The browser keeps the microphone from this page. Allow it by the page's address, then call again.",
  none: "There is no microphone here. Connect one, then call again.",
  taken: "The microphone can't be opened. Another app may be using it: close that, then call again.",
  insecure: "The browser gives the microphone only to pages on this computer or over https.",
  broken: "The browser couldn't start the sound. Reload the page, then call again.",
};

export function troubleOf(cause: unknown): MicrophoneTrouble {
  const name = cause instanceof Error || cause instanceof DOMException ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "refused";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "none";
  if (name === "NotReadableError" || name === "AbortError") return "taken";
  return "broken";
}

export interface SoundEvents {
  /** A piece of what the microphone hears, ready for the line, and how loud it is. */
  heard(pcm: ArrayBuffer, level: number): void;
  /** What is being played: whether anything is, and how loud it is just now. */
  said(playing: boolean, level: number): void;
  /** The microphone was taken away: unplugged, or no longer allowed. */
  gone(): void;
}

/** Whether the browser gives the microphone to this page without asking again. */
export async function microphoneAllowed(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "microphone" as PermissionName })).state === "granted";
  } catch {
    return false;
  }
}

export class Sound {
  private stream: MediaStream | undefined;
  private hears: AudioWorkletNode | undefined;
  private says: AudioWorkletNode | undefined;
  private closed = false;

  /** Made while the person presses: a browser plays nothing for a page that nobody touched. */
  constructor(
    private readonly events: SoundEvents,
    private readonly context = new AudioContext({ latencyHint: "interactive" }),
  ) {}

  /** Opens both. With `ears: false` only the loudspeaker. */
  async open({ ears }: { ears: boolean }): Promise<void> {
    const { context } = this;
    if (!context.audioWorklet || (ears && !navigator.mediaDevices)) throw new SoundError("insecure");
    // The person may wait before they answer the browser: the rest is ready by then.
    const loaded = context.audioWorklet.addModule(new URL("./worklet.mjs", import.meta.url));
    loaded.catch(() => undefined);
    if (ears) {
      const stream = await navigator.mediaDevices
        .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
        .catch((cause: unknown) => Promise.reject(new SoundError(troubleOf(cause))));
      if (this.closed) return stream.getTracks().forEach((track) => track.stop());
      this.stream = stream;
    }
    await loaded.catch(() => Promise.reject(new SoundError("broken")));
    if (this.closed) return;
    this.says = new AudioWorkletNode(context, "mitt-says", { numberOfInputs: 0, outputChannelCount: [1] });
    this.says.port.onmessage = ({ data }: MessageEvent<{ going: boolean; level: number }>) => this.events.said(data.going, data.level);
    this.says.connect(context.destination);
    this.hears = new AudioWorkletNode(context, "mitt-hears", { channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1] });
    this.hears.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => this.events.heard(data.pcm, data.level);
    // It puts out silence. Browsers don't run what leads nowhere.
    this.hears.connect(context.destination);
    if (this.stream) {
      context.createMediaStreamSource(this.stream).connect(this.hears);
      for (const track of this.stream.getAudioTracks()) track.onended = () => this.events.gone();
    }
    this.wake();
  }

  get ears(): boolean {
    return this.stream !== undefined;
  }

  /** The browser may hold the sound back until the person touches the page. */
  get asleep(): boolean {
    return this.context.state !== "running";
  }

  wake(): void {
    if (!this.closed && this.asleep) void this.context.resume().catch(() => undefined);
  }

  /** Muted, it hears silence: the line goes on, and nothing of the room is in it. */
  mute(muted: boolean): void {
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  play(pcm: ArrayBuffer): void {
    this.says?.port.postMessage(pcm, [pcm]);
  }

  /** Quiet, at once. */
  clear(): void {
    this.says?.port.postMessage("clear");
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.hears?.port.postMessage("end");
    this.says?.port.postMessage("end");
    for (const track of this.stream?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    void this.context.close().catch(() => undefined);
  }
}
