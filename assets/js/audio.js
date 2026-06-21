export function supportsRecording() {
  return !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

export function bestAudioMime() {
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return types.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || "";
}

export class RecorderSession {
  constructor({ onState, onError, onTick } = {}) {
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.onTick = onTick || (() => {});
    this.chunks = [];
    this.state = "idle";
    this.startedAt = 0;
    this.elapsedBeforePause = 0;
    this.timer = 0;
  }

  async start() {
    if (!supportsRecording()) throw new Error("当前浏览器不支持直接录音，可以改用文字输入或上传已有音频。");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mimeType = bestAudioMime();
      this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
      this.chunks = [];
      this.recorder.ondataavailable = (event) => {
        if (event.data?.size) this.chunks.push(event.data);
      };
      this.recorder.onerror = () => this.onError(new Error("录音过程中出现问题，已尽量保留可用片段。"));
      this.recorder.onstop = () => this.stopTracks();
      this.recorder.start(750);
      this.startedAt = Date.now();
      this.elapsedBeforePause = 0;
      this.setState("recording");
      this.tick();
    } catch (error) {
      const message = error?.name === "NotAllowedError"
        ? "麦克风权限被拒绝。您可以在浏览器设置中开启，也可以先写几句话保存。"
        : "无法开始录音，请检查浏览器权限或改用文字输入。";
      throw new Error(message);
    }
  }

  pause() {
    if (this.recorder?.state === "recording") {
      this.recorder.pause();
      this.elapsedBeforePause += Date.now() - this.startedAt;
      this.setState("paused");
      this.clearTimer();
    }
  }

  resume() {
    if (this.recorder?.state === "paused") {
      this.recorder.resume();
      this.startedAt = Date.now();
      this.setState("recording");
      this.tick();
    }
  }

  async stop() {
    if (!this.recorder || this.recorder.state === "inactive") return null;
    if (this.recorder.state === "recording") this.elapsedBeforePause += Date.now() - this.startedAt;
    this.clearTimer();
    const mimeType = this.recorder.mimeType || bestAudioMime() || "audio/webm";
    const stopped = new Promise((resolve) => {
      this.recorder.onstop = () => {
        this.stopTracks();
        const blob = new Blob(this.chunks, { type: mimeType });
        const duration = Math.max(1, Math.round(this.elapsedBeforePause / 1000));
        this.setState("saved");
        resolve({ blob, duration, mimeType });
      };
    });
    this.recorder.stop();
    return stopped;
  }

  cancel() {
    this.clearTimer();
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    this.stopTracks();
    this.chunks = [];
    this.setState("idle");
  }

  getElapsedSeconds() {
    const current = this.state === "recording" ? Date.now() - this.startedAt : 0;
    return Math.round((this.elapsedBeforePause + current) / 1000);
  }

  tick() {
    this.clearTimer();
    this.onTick(this.getElapsedSeconds());
    this.timer = window.setInterval(() => this.onTick(this.getElapsedSeconds()), 500);
  }

  clearTimer() {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
  }

  stopTracks() {
    for (const track of this.stream?.getTracks?.() || []) track.stop();
  }

  setState(state) {
    this.state = state;
    this.onState(state);
  }
}

export function formatDuration(seconds = 0) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const rest = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${rest}`;
}
