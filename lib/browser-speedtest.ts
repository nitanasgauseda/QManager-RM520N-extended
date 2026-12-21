// Speed measured by the phone or computer that has the page open. The modem only forwards this traffic, which
// takes its hardware path; a test running on the modem itself stops at what its single core can process.
// Endpoint: Cloudflare's public speed test, which allows calls from any page.
const DOWN = "https://speed.cloudflare.com/__down?bytes=";
const UP = "https://speed.cloudflare.com/__up";
const STREAMS = 6;
const CHUNK = 25_000_000;
const DOWN_MS = 8_000;
const UP_MS = 5_000;
/** Ramp-up left out of the average. */
const WARMUP_MS = 2_000;

export interface BrowserSpeed {
  dl_mbps: number;
  ul_mbps: number;
  ping_ms: number | null;
}

const mbps = (bytes: number, ms: number) => Math.round(((bytes * 8) / 1000 / ms) * 10) / 10;

async function ping(): Promise<number | null> {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    try {
      await (await fetch(`${DOWN}0&r=${Math.random()}`, { cache: "no-store" })).arrayBuffer();
      times.push(performance.now() - t);
    } catch {
      // One lost sample does not matter.
    }
  }
  return times.length ? Math.round(Math.min(...times) * 10) / 10 : null;
}

async function download(): Promise<number> {
  const stop = new AbortController();
  const start = performance.now();
  let bytes = 0;
  let failures = 0;
  const timer = setTimeout(() => stop.abort(), DOWN_MS);
  const stream = async () => {
    while (!stop.signal.aborted && failures < STREAMS * 2) {
      try {
        const res = await fetch(`${DOWN}${CHUNK}&r=${Math.random()}`, { cache: "no-store", signal: stop.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (performance.now() - start > WARMUP_MS) bytes += value.length;
        }
      } catch {
        if (!stop.signal.aborted) failures++;
      }
    }
  };
  await Promise.all(Array.from({ length: STREAMS }, stream));
  clearTimeout(timer);
  const ms = Math.min(performance.now() - start, DOWN_MS) - WARMUP_MS;
  if (bytes === 0 || ms < 1_000) throw new Error("download failed");
  return mbps(bytes, ms);
}

function upload(): Promise<number> {
  // XHR, because fetch reports no upload progress.
  return new Promise((resolve) => {
    const body = new Blob([new Uint8Array(CHUNK)]);
    const start = performance.now();
    const live = new Set<XMLHttpRequest>();
    let total = 0;
    let ended = false;
    let failures = 0;
    const send = () => {
      if (ended || failures > 5) return;
      const x = new XMLHttpRequest();
      let last = 0;
      x.upload.onprogress = (e) => {
        if (performance.now() - start > WARMUP_MS) total += e.loaded - last;
        last = e.loaded;
      };
      x.onloadend = () => {
        live.delete(x);
        if (x.status !== 200) failures++;
        send();
      };
      x.open("POST", UP);
      live.add(x);
      x.send(body);
    };
    for (let i = 0; i < 3; i++) send();
    setTimeout(() => {
      ended = true;
      live.forEach((x) => x.abort());
      resolve(mbps(total, UP_MS - WARMUP_MS));
    }, UP_MS);
  });
}

/** Throws when nothing could be downloaded. */
export async function measureBrowserSpeed(): Promise<BrowserSpeed> {
  const ping_ms = await ping();
  const dl_mbps = await download();
  const ul_mbps = await upload();
  return { dl_mbps, ul_mbps, ping_ms };
}
