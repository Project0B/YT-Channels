/**
 * durations.js — looks up how long videos are. YouTube's Uploads feeds do not
 * say, so the durations come from the one page that lists them for any set of
 * videos at once: the temporary playlist behind /watch_videos?video_ids=…, the
 * link the Feed page's Queue also uses. One request answers for 50 videos from
 * any mix of channels (about 175 KB compressed, measured 2026-12-08), where
 * the channels' own pages would cost one far larger request each.
 */

const DURATIONS_PER_REQUEST = 50;
const DURATIONS_TIMEOUT_MS = 15000;

/**
 * The seconds in a duration as YouTube writes it: "12:34", "1:02:03", "12.34"
 * in Finnish and Danish, "33,778:11:52" for a stream that ran for years. The
 * last two groups of digits are minutes and seconds, whatever separates them;
 * anything before that is the hours.
 * @returns {number|null}
 */
function parseDuration(text) {
  const groups = (text || "").match(/\d+/g) || [];
  if (groups.length < 2) return null;
  const seconds = Number(groups.pop());
  const minutes = Number(groups.pop());
  const hours = Number(groups.join(""));
  return hours * 3600 + minutes * 60 + seconds || null;
}

// The playlist's entries from the page's embedded data, or null if the page
// shows no playlist.
function playlistEntries(html) {
  const match = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!match) throw new Error("YouTube's answer was not a video page");
  const playlist = JSON.parse(match[1]).contents?.twoColumnWatchNextResults?.playlist?.playlist;
  const entries = (playlist?.contents || []).map((item) => item.playlistPanelVideoRenderer).filter(Boolean);
  return entries.length > 0 ? entries : null;
}

// The extension's own limit (Storage.claimDurationRequest), not a failure.
class LookupsOnHold extends Error {}

/**
 * Asks once. Returns a duration for every id — null for a video that has none
 * yet, such as a running live stream or a premiere that has not started — or
 * null if YouTube made no playlist of these videos.
 * @param {string[]} videoIds
 * @returns {Promise<Map<string, number|null>|null>}
 */
async function requestDurations(videoIds) {
  if (!(await Storage.claimDurationRequest())) throw new LookupsOnHold("not asking YouTube again for now");
  const { response, clearTimer } = await fetchWithTimeout(
    `https://www.youtube.com/watch_videos?video_ids=${videoIds.join(",")}`,
    // No cookies, like the feed requests: the answer is the same for everyone,
    // and nothing about it should touch the user's YouTube account.
    { credentials: "omit", cache: "no-store" },
    DURATIONS_TIMEOUT_MS
  );
  try {
    if (!response.ok) throw new Error(`YouTube answered with status ${response.status}`);
    const entries = playlistEntries(await response.text());
    if (!entries) return null;
    const found = new Map(entries.map((entry) => [entry.videoId, parseDuration(entry.lengthText?.simpleText)]));
    return new Map(videoIds.map((id) => [id, found.get(id) ?? null]));
  } finally {
    clearTimer();
  }
}

// A single removed or private video can leave YouTube with no playlist at all,
// whatever else was asked for. The half that still answers is kept and the
// other is halved again, until that video stands alone; it has no duration. If
// neither half answers, such a video is not the likely reason, and asking on
// would only send YouTube more of the same.
async function isolateUnavailable(videoIds) {
  if (videoIds.length === 1) return new Map([[videoIds[0], null]]);
  const middle = Math.ceil(videoIds.length / 2);
  const halves = [videoIds.slice(0, middle), videoIds.slice(middle)];
  const answers = [await requestDurations(halves[0]), await requestDurations(halves[1])];
  if (!answers[0] && !answers[1]) return new Map();
  const durations = new Map();
  for (const [index, half] of halves.entries()) {
    for (const [id, seconds] of answers[index] || (await isolateUnavailable(half))) durations.set(id, seconds);
  }
  return durations;
}

/**
 * Looks up at most DURATIONS_PER_REQUEST videos. Ids YouTube gave no answer
 * about are left out of the result; null means it has no duration to give.
 * @param {string[]} videoIds
 * @returns {Promise<Map<string, number|null>>}
 */
async function fetchDurations(videoIds) {
  try {
    const durations = (await requestDurations(videoIds)) || (await isolateUnavailable(videoIds));
    // Several videos without a single answer between them: the page no longer
    // reads the way this file expects.
    if (durations.size === 0) throw new Error("YouTube's answer listed no videos");
    return durations;
  } catch (e) {
    if (!(e instanceof LookupsOnHold)) await Storage.pauseDurationRequests();
    throw e;
  }
}

const Durations = {
  DURATIONS_PER_REQUEST,
  parseDuration,
  fetchDurations,
};
