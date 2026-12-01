// Scale connection using Chrome's Web Serial API (USB or RS-232 scales).
//
// UNTESTED ON REAL HARDWARE. Most butcher scales stream lines like
//   "ST,GS,+  1.234kg"   or   "  1.234 kg"   or   "W 01.234"
// This reader takes the first decimal number on each line as kg and treats
// a reading as stable when the scale says "ST", or when the same weight
// repeats 3 times. Check the scale's manual for its protocol and baud rate.
//
// Web Serial only works on a "secure" page. On the till PC either open the
// app as http://localhost:3000 (if the till is the server), or start Chrome with
//   --unsafely-treat-insecure-origin-as-secure=http://SERVER-IP:3000
// (see README).

const BAUD_KEY = 'tolo.scaleBaud';

export const scaleSupported = () => 'serial' in navigator;

export function parseScaleLine(line) {
  const m = line.match(/([-+]?\s*\d+(?:[.,]\d+)?)\s*(kg|g)?/i);
  if (!m) return null;
  let value = Number(m[1].replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  if (m[2] && m[2].toLowerCase() === 'g') value /= 1000;
  const flagStable = /\bST\b/i.test(line) ? true : /\bUS\b|unstable|motion/i.test(line) ? false : null;
  return { weight: Math.max(0, Math.round(value * 1000) / 1000), flagStable };
}

export class Scale {
  constructor(onReading, onStatus) {
    this.onReading = onReading;
    this.onStatus = onStatus;
    this.port = null;
    this.reader = null;
    this.last = [];
  }

  async connect({ ask = true } = {}) {
    if (!scaleSupported()) { this.onStatus('unsupported'); return false; }
    try {
      const known = await navigator.serial.getPorts();
      this.port = known[0] || (ask ? await navigator.serial.requestPort() : null);
      if (!this.port) { this.onStatus('disconnected'); return false; }
      const baudRate = Number(localStorage.getItem(BAUD_KEY) || 9600);
      await this.port.open({ baudRate });
      this.onStatus('connected');
      this.readLoop();
      return true;
    } catch (e) {
      this.onStatus('error', e.message);
      return false;
    }
  }

  async readLoop() {
    const decoder = new TextDecoderStream();
    this.port.readable.pipeTo(decoder.writable).catch(() => {});
    this.reader = decoder.readable.getReader();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split(/\r?\n|\r/);
        buffer = lines.pop();
        for (const line of lines) {
          const r = parseScaleLine(line);
          if (!r) continue;
          this.last = [...this.last.slice(-2), r.weight];
          const repeated = this.last.length === 3 && this.last.every((w) => w === r.weight);
          this.onReading({ weight: r.weight, stable: r.flagStable ?? repeated });
        }
      }
    } catch (e) {
      this.onStatus('error', e.message);
    } finally {
      this.onStatus('disconnected');
    }
  }

  async disconnect() {
    try { await this.reader?.cancel(); await this.port?.close(); } catch { /* already closed */ }
  }
}
