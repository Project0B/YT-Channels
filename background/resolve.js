/**
 * resolve.js — given a pasted YouTube URL (channel URL, /@handle, /c/Name,
 * /channel/UC..., or a video URL), fetch the relevant youtube.com page(s)
 * and extract {channelId, name, avatarUrl} (SPEC.md §4).
 */

const CHANNEL_ID_RE = /UC[a-zA-Z0-9_-]{22}/;

function normalizeInputUrl(input) {
  let s = (input || "").trim();
  if (!s) {
    throw new Error("Paste a YouTube channel or video URL");
  }
  if (!/^https?:\/\//i.test(s)) {
    if (s.startsWith("@")) {
      s = `https://www.youtube.com/${s}`;
    } else if (/^(www\.)?(youtube\.com|youtu\.be)/i.test(s)) {
      s = `https://${s}`;
    } else {
      s = `https://www.youtube.com/${s.replace(/^\/+/, "")}`;
    }
  }
  let url;
  try {
    url = new URL(s);
  } catch (e) {
    throw new Error("That doesn't look like a valid URL");
  }
  if (!/(^|\.)youtube\.com$/i.test(url.hostname) && !/(^|\.)youtu\.be$/i.test(url.hostname)) {
    throw new Error("Only youtube.com URLs are supported");
  }
  return url.toString();
}

function decodeHtmlEntities(str) {
  if (!str) return str;
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&");
}

// A page that could not be read as the channel it should be (a variant that
// arrives without the channel's details, say). Marked so that a caller who
// resolves many channels can try it again on its own later.
function unreadablePageError(message) {
  const err = new Error(message);
  err.retryable = true;
  return err;
}

// Which strings on a page name its channel depends on what kind of page it is,
// and the wrong choice is silent: a channel page carries 15 to 30 other
// channel ids (recommendations, related channels), and both the first
// "channelId" in its data and the first UC… string anywhere belong to those
// neighbours, not to the owner. Only the canonical link, og:url and the single
// "externalId" name the owner, so a channel page is never read any other way;
// a page without them is unreadable and yields no channel rather than a wrong
// one. A video page is the reverse: its canonical link is the video's, and its
// first "channelId" is the uploader's.
function extractChannelId(html, { channelPage }) {
  const canonical = html.match(/<link rel="canonical" href="[^"]*\/channel\/(UC[a-zA-Z0-9_-]{22})"/);
  if (canonical) return canonical[1];

  const ogUrl = html.match(/<meta property="og:url" content="[^"]*\/channel\/(UC[a-zA-Z0-9_-]{22})"/);
  if (ogUrl) return ogUrl[1];

  const externalIdJson = html.match(/"externalId":"(UC[a-zA-Z0-9_-]{22})"/);
  if (externalIdJson) return externalIdJson[1];

  if (channelPage) return null;

  const channelIdJson = html.match(/"channelId":"(UC[a-zA-Z0-9_-]{22})"/);
  return channelIdJson ? channelIdJson[1] : null;
}

function extractMetaContent(html, property) {
  if (!html) return null;
  const re = new RegExp(`<meta property="${property}" content="([^"]*)"`, "i");
  const match = html.match(re);
  return match ? decodeHtmlEntities(match[1]) : null;
}

function isConsentWallPage(html) {
  return html.includes("consent.youtube.com") || html.includes("Before you continue to YouTube");
}

const PAGE_FETCH_TIMEOUT_MS = 15000;

// The page counterpart of fetchWithTimeout in rss.js. It has its own name
// because the background scripts share one global scope: a second function
// called fetchWithTimeout would silently replace the feed one and strip the
// error kinds it sets. Plain fetch() never times out on its own, so a stalled
// request would otherwise hang the Manage page's "Resolve" button (and its
// await chain) indefinitely. The timer is kept alive (via the returned
// clearTimer) until the caller finishes reading the response body, not just
// until fetch() resolves — otherwise a connection that sends headers promptly
// but stalls mid-body would hang response.text() with no timeout protection
// at all (see the matching note in rss.js).
async function fetchPageWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return { response, clearTimer: () => clearTimeout(timeoutId) };
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === "AbortError") {
      throw new Error("Request timed out");
    }
    throw e;
  }
}

const CONSENT_WALL_MESSAGE =
  "YouTube is asking for cookie consent before showing this page. Visit youtube.com in a regular tab, accept the cookie prompt, then try again.";

// A browser that has never accepted YouTube's cookie prompt is redirected to
// consent.youtube.com, which the extension has no access to, so fetch() only
// reports a bare network error ("Failed to fetch"). Asking again without
// following redirects tells that apart from being offline: a redirect comes
// back as an "opaqueredirect" response, while being offline fails again.
async function redirectsElsewhere(url) {
  try {
    const { response, clearTimer } = await fetchPageWithTimeout(
      url,
      { credentials: "include", redirect: "manual" },
      PAGE_FETCH_TIMEOUT_MS
    );
    clearTimer();
    return response.type === "opaqueredirect";
  } catch (e) {
    return false;
  }
}

async function fetchPage(url) {
  // credentials: "include" — without it, cross-origin fetches from the
  // background script never carry youtube.com's cookies, and YouTube's
  // channel pages (unlike video pages) reliably respond with a
  // cookie-consent interstitial instead of real content for cookie-less
  // requests. Including credentials lets the user's normal youtube.com
  // session (e.g. an already-accepted CONSENT cookie) through, which is
  // what makes channel-page resolution work at all.
  let fetched;
  try {
    fetched = await fetchPageWithTimeout(url, { credentials: "include" }, PAGE_FETCH_TIMEOUT_MS);
  } catch (e) {
    if (e.message !== "Request timed out" && (await redirectsElsewhere(url))) {
      throw new Error(CONSENT_WALL_MESSAGE);
    }
    throw e;
  }
  const { response, clearTimer } = fetched;
  try {
    if (!response.ok) {
      throw new Error("Couldn't find a channel at that URL");
    }
    const html = await response.text();
    if (isConsentWallPage(html)) {
      throw new Error(CONSENT_WALL_MESSAGE);
    }
    return html;
  } catch (e) {
    if (e.name === "AbortError") {
      throw new Error("Request timed out");
    }
    throw e;
  } finally {
    clearTimer();
  }
}

/**
 * @param {string} inputUrl
 * @returns {Promise<{channelId: string, name: string, avatarUrl: string, sourceUrl: string}>}
 */
// Matches /watch, youtu.be/, /shorts/ and /live/ links — all "video-shaped"
// pages whose og:title/og:image describe the video, not the channel (see the
// isChannelShapedPage comment below). Shorts URLs were originally missed
// here, which mislabeled a channel added via a Shorts link with that
// Short's own thumbnail/title. /live/<id> — what YouTube's Share button gives
// for a stream or premiere — was missed too, and since its page names the
// video in every place a channel page names its owner, such a link could not
// be resolved at all. Only a path that *starts* with /live/ is a video:
// /@handle/live is the channel's own Live tab.
const VIDEO_URL_RE = /\/watch\?|youtu\.be\/|\/shorts\/|^https?:\/\/[^/]+\/live\//i;

async function resolveChannelUrl(inputUrl) {
  const normalized = normalizeInputUrl(inputUrl);

  // The originally fetched page is only a valid source of *channel* name/
  // avatar metadata if it was itself a channel-shaped page. For a video
  // URL, its og:title/og:image are the video's, not the channel's — using
  // them as a fallback would silently mislabel the channel (this was the
  // actual bug: a video link would save the video's own thumbnail/title as
  // the channel's).
  const isChannelShapedPage = !VIDEO_URL_RE.test(normalized);

  let html;
  try {
    html = await fetchPage(normalized);
  } catch (e) {
    throw new Error(e.message || "Couldn't find a channel at that URL");
  }

  const channelId = extractChannelId(html, { channelPage: isChannelShapedPage });
  if (!channelId) {
    throw unreadablePageError("Couldn't determine the channel for that URL");
  }

  // Only fetch the canonical /channel/{id} page when the original page
  // *isn't* channel-shaped. A channel-shaped page's own og:title/og:image
  // already are the channel's — a second fetch there would just double
  // the latency of every channel add for no benefit.
  let metadataHtml = html;
  if (!isChannelShapedPage) {
    try {
      metadataHtml = await fetchPage(`https://www.youtube.com/channel/${channelId}`);
    } catch (e) {
      metadataHtml = null;
    }
  }

  // A channel is never saved without its name: an unnamed entry looks like a
  // success and is hard to tell from a real one. The caller reports it, or
  // tries it again.
  const name = extractMetaContent(metadataHtml, "og:title");
  if (!name) {
    throw unreadablePageError("YouTube returned that channel's page without its details — try again in a moment");
  }
  const avatarUrl = extractMetaContent(metadataHtml, "og:image") || "";

  return { channelId, name, avatarUrl, sourceUrl: normalized };
}

const Resolve = {
  normalizeInputUrl,
  resolveChannelUrl,
};
