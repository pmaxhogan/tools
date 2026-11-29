/**
 * A small, made up HAR capture for the "Load sample" button, so the waterfall
 * can be seen without exporting a capture from a browser first. Pure: the
 * start time is passed in, so the same call always returns the same text.
 *
 * It is shaped like a real page load on purpose: a document, a stylesheet and
 * a script that block on it, an image, a slow API call, a redirect, a 404,
 * and a request that carries a cookie and an authorization header (so the
 * sanitizer has something to remove). Every host is example.com.
 */

interface SampleRequest {
  method: string;
  path: string;
  status: number;
  statusText: string;
  mime: string;
  size: number;
  /** Milliseconds after the page started. */
  at: number;
  wait: number;
  receive: number;
  secret?: boolean;
  redirect?: string;
}

const REQUESTS: SampleRequest[] = [
  {
    method: "GET",
    path: "/",
    status: 200,
    statusText: "OK",
    mime: "text/html",
    size: 18432,
    at: 0,
    wait: 180,
    receive: 24,
  },
  {
    method: "GET",
    path: "/assets/site.css",
    status: 200,
    statusText: "OK",
    mime: "text/css",
    size: 9216,
    at: 230,
    wait: 42,
    receive: 8,
  },
  {
    method: "GET",
    path: "/assets/app.js",
    status: 200,
    statusText: "OK",
    mime: "application/javascript",
    size: 148480,
    at: 236,
    wait: 61,
    receive: 96,
  },
  {
    method: "GET",
    path: "/images/hero.webp",
    status: 200,
    statusText: "OK",
    mime: "image/webp",
    size: 312320,
    at: 410,
    wait: 35,
    receive: 240,
  },
  {
    method: "GET",
    path: "/old-pricing",
    status: 301,
    statusText: "Moved Permanently",
    mime: "text/html",
    size: 0,
    at: 520,
    wait: 28,
    receive: 0,
    redirect: "https://www.example.com/pricing",
  },
  {
    method: "GET",
    path: "/api/session",
    status: 200,
    statusText: "OK",
    mime: "application/json",
    size: 412,
    at: 640,
    wait: 95,
    receive: 3,
    secret: true,
  },
  {
    method: "POST",
    path: "/api/search",
    status: 200,
    statusText: "OK",
    mime: "application/json",
    size: 6144,
    at: 780,
    wait: 1240,
    receive: 12,
    secret: true,
  },
  {
    method: "GET",
    path: "/favicon.ico",
    status: 404,
    statusText: "Not Found",
    mime: "text/html",
    size: 512,
    at: 820,
    wait: 22,
    receive: 2,
  },
];

/** The sample capture as HAR 1.2 JSON text. */
export function sampleHar(startedAt: Date = new Date(Date.UTC(2026, 0, 15, 14, 30, 0))): string {
  const start = startedAt.getTime();
  const entries = REQUESTS.map((r) => {
    const requestHeaders = [
      { name: "Host", value: "www.example.com" },
      { name: "Accept", value: "*/*" },
      { name: "User-Agent", value: "Mozilla/5.0 (sample capture)" },
    ];
    if (r.secret) {
      requestHeaders.push(
        { name: "Authorization", value: "Bearer sample-token-not-a-real-secret" },
        { name: "Cookie", value: "session=sample-session-id; theme=dark" },
      );
    }
    const responseHeaders = [
      { name: "Content-Type", value: r.mime },
      { name: "Content-Length", value: String(r.size) },
    ];
    if (r.redirect) responseHeaders.push({ name: "Location", value: r.redirect });
    const timings = {
      blocked: 2,
      dns: r.at === 0 ? 18 : -1,
      connect: r.at === 0 ? 44 : -1,
      ssl: r.at === 0 ? 30 : -1,
      send: 1,
      wait: r.wait,
      receive: r.receive,
    };
    const time =
      Object.values(timings).reduce((sum, v) => sum + (v > 0 ? v : 0), 0) -
      30 * (r.at === 0 ? 1 : 0);
    return {
      startedDateTime: new Date(start + r.at).toISOString(),
      time,
      request: {
        method: r.method,
        url: `https://www.example.com${r.path}`,
        httpVersion: "HTTP/2",
        headers: requestHeaders,
        queryString: [],
        cookies: r.secret ? [{ name: "session", value: "sample-session-id" }] : [],
        headersSize: -1,
        bodySize: r.method === "POST" ? 27 : 0,
        ...(r.method === "POST"
          ? { postData: { mimeType: "application/json", text: '{"query":"sample search"}' } }
          : {}),
      },
      response: {
        status: r.status,
        statusText: r.statusText,
        httpVersion: "HTTP/2",
        headers: responseHeaders,
        cookies: [],
        content: { size: r.size, mimeType: r.mime },
        redirectURL: r.redirect ?? "",
        headersSize: -1,
        bodySize: r.size,
      },
      cache: {},
      timings,
      serverIPAddress: "203.0.113.10",
      pageref: "page_1",
    };
  });

  return JSON.stringify(
    {
      log: {
        version: "1.2",
        creator: { name: "tools.maxhogan.dev sample", version: "1.0" },
        pages: [
          {
            startedDateTime: new Date(start).toISOString(),
            id: "page_1",
            title: "https://www.example.com/",
            pageTimings: { onContentLoaded: 540, onLoad: 2060 },
          },
        ],
        entries,
      },
    },
    null,
    2,
  );
}
