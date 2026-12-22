// Short timed downloads from the open page, for the throttling check. The modem only forwards this traffic,
// so its single core (about 150 Mbit/s) is not the limit. Cloudflare and Netflix's speed-test files both
// allow reads from any page and are https, so they work from an http and from an https QManager.
const NEUTRAL = "https://speed.cloudflare.com/__down?bytes=25000000";
const STREAMS = 4;
const RUN_MS = 4_500;
/** A run stops early here, which keeps the whole test near 450 MB on the fastest line. */
export const RUN_MAX_BYTES = 60_000_000;
/** Ramp-up left out of the figure: this long, or this much on a fast line. */
const WARM_MS = 1_200;
const WARM_BYTES = 20_000_000;
const LAN_MS = 1_500;

export interface TimedRun {
  mbps: number | null;
  bytes: number;
}

const bust = (url: string) => `${url}${url.includes("?") ? "&" : "?"}r=${Math.random()}`;
const VIDEO_HOST = /^https:\/\/[a-z0-9.-]+\.nflxvideo\.net\//i;
export const videoTargets = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((u): u is string => typeof u === "string" && VIDEO_HOST.test(u)) : [];

/** One run over `urls`, spread over its streams. `mbps` is null when the figure would not be honest. */
export async function timedDownload(urls: string[], signal: AbortSignal): Promise<TimedRun> {
  const stop = new AbortController();
  const end = () => stop.abort();
  signal.addEventListener("abort", end);
  if (signal.aborted) end();
  const start = performance.now();
  let bytes = 0;
  let failures = 0;
  let mark: { at: number; bytes: number } | null = null;
  let last = start;
  const timer = setTimeout(end, RUN_MS);

  const stream = async (i: number) => {
    while (!stop.signal.aborted && failures < STREAMS) {
      try {
        const res = await fetch(bust(urls[i % urls.length]), { cache: "no-store", credentials: "omit", signal: stop.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          last = performance.now();
          bytes += value.length;
          if (!mark && (last - start >= WARM_MS || bytes >= WARM_BYTES)) mark = { at: last, bytes };
          if (bytes >= RUN_MAX_BYTES) end();
        }
      } catch {
        if (!stop.signal.aborted) failures++;
      }
    }
  };
  await Promise.all(Array.from({ length: STREAMS }, (_, i) => stream(i)));
  clearTimeout(timer);
  signal.removeEventListener("abort", end);

  // A run that lost streams would read low, and that must never look like slowing.
  if (failures > 0 || !mark) return { mbps: null, bytes };
  const m = mark as { at: number; bytes: number };
  // On the clock, not the last chunk: a line that stalls is slow for the whole window.
  const ms = (bytes >= RUN_MAX_BYTES ? last : Math.min(performance.now(), start + RUN_MS)) - m.at;
  const got = bytes - m.bytes;
  if (ms < 100 || got <= 0) return { mbps: null, bytes };
  // Never 0: the modem refuses it and the whole test would be lost on a nearly dead line.
  return { mbps: Math.max(0.01, Math.round(((got * 8) / 1000 / ms) * 100) / 100), bytes };
}

export const neutralRun = (signal: AbortSignal) => timedDownload([NEUTRAL], signal);

/** Page to modem over Wi-Fi or cable, with a file the modem already serves; costs no mobile data. */
export async function lanSpeed(signal: AbortSignal): Promise<number | null> {
  const file = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter((r) => r.name.startsWith(`${location.origin}/_next/static/`))
    .sort((a, b) => b.encodedBodySize - a.encodedBodySize)[0]?.name;
  if (!file) return null;
  const start = performance.now();
  let bytes = 0;
  let failed = false;
  const loop = async () => {
    while (!failed && !signal.aborted && performance.now() - start < LAN_MS) {
      try {
        const res = await fetch(bust(file), { cache: "no-store", signal });
        if (!res.ok) throw new Error(String(res.status));
        const size = (await res.arrayBuffer()).byteLength;
        // The length on the wire; an unpacked size would overstate the link.
        const wire = Number(res.headers.get("content-length"));
        if (wire > 0) bytes += wire;
        else if (!res.headers.get("content-encoding")) bytes += size;
      } catch {
        failed = true;
      }
    }
  };
  await Promise.all(Array.from({ length: STREAMS }, loop));
  const ms = performance.now() - start;
  return failed || bytes === 0 ? null : Math.round(((bytes * 8) / 1000 / ms) * 100) / 100;
}
