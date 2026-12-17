/**
 * feed.js — Feed page controller: category tabs, video grid, progressive
 * rendering driven by a streaming Port to background.js (ARCHITECTURE.md §3,
 * INTERFACE_SPEC.md §2).
 */

// A video counts as "done" once real playback progress reaches this
// fraction — the progress bar caps out at full width here rather than
// requiring a literal 100.0%, since outros/credits/autoplay-next often mean
// a video never reports exactly 1.0 even when the viewer is functionally
// finished. Open assumption, flagged in DECISIONS.md.
const WATCH_COMPLETE_THRESHOLD = 0.9;

let state = {
  config: { categories: [], channels: [] },
  settings: {},
  activeCategoryId: "all",
  fetchInFlight: false,
};

// A single Port opened once at page load and held forever is fragile: MV3
// event pages in Firefox can be suspended after a period of inactivity,
// which invalidates any Ports it was holding. Reusing a stale port makes
// postMessage() throw (silently, since nothing awaits it), so the spinner
// never turns off and the grid hangs — matching a "loading forever" bug
// that only clears on a full page reload. Opening a fresh port per request
// instead means every request wakes a suspended background script cleanly
// via its own onConnect event.
let activePort = null;

function send(type, extra) {
  return browser.runtime.sendMessage({ type, ...extra });
}

function $(id) {
  return document.getElementById(id);
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  const [{ config }, { settings }] = await Promise.all([send("GET_CONFIG"), send("GET_SETTINGS")]);
  state.config = config;
  state.settings = settings;
  document.documentElement.style.setProperty("--max-columns", settings.maxVideosPerRow);

  const tabs = buildTabs();
  const restored = settings.lastViewedCategoryId;
  state.activeCategoryId = tabs.some((t) => t.id === restored) ? restored : "all";

  renderTabs(tabs);
  loadCategory(state.activeCategoryId, false);

  $("refresh-button").addEventListener("click", () => loadCategory(state.activeCategoryId, true));
  $("status-banner-dismiss").addEventListener("click", () => {
    // The retry pass keeps updating the banner while the Load finishes, so a
    // dismissal has to stick for the rest of this Load or it would spring back.
    bannerDismissed = true;
    hideBanner();
  });

  $("manage-link").addEventListener("click", focusManageOnPlainClick);
  setupQueueControls();
  followManageChanges();
}

// ---------------------------------------------------------------------------
// Keeping up with the Manage page
// ---------------------------------------------------------------------------

// The page reads the config once, when it opens, so a Channel added or a
// Category created, renamed or deleted in Manage left an already-open Feed tab
// showing the old tabs and videos until it was reloaded by hand (only Manage's
// "Open Feed" link reloads it). It now follows the stored config itself.
//
// storage.onChanged fires here for every write, including this page's own (the
// last viewed tab), the cache during a Load and watch progress while a video
// plays, so only the config and the settings that change what the page
// shows are acted on. An import writes the config several times in a row, so a
// burst of writes is handled once, after it settles.
const MANAGE_CHANGE_SETTLE_MS = 250;
const SETTINGS_SHOWN = ["maxVideosPerRow", "videosPerCategoryLimit", "showDurations"];
let manageChangeTimer = null;

function followManageChanges() {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const settingShown =
      changes.settings && SETTINGS_SHOWN.some((key) => changes.settings.oldValue?.[key] !== changes.settings.newValue?.[key]);
    if (!changes.config && !settingShown) return;
    clearTimeout(manageChangeTimer);
    manageChangeTimer = setTimeout(applyManageChanges, MANAGE_CHANGE_SETTLE_MS);
  });
}

// The Channels the open category shows, as far as its cards are concerned.
function shownChannelsKey() {
  return JSON.stringify(
    channelsForCategoryClient(state.activeCategoryId).map((c) => [c.channelId, c.name, c.avatarUrl])
  );
}

async function applyManageChanges() {
  const [{ config }, { settings }] = await Promise.all([send("GET_CONFIG"), send("GET_SETTINGS")]);
  const channelsBefore = shownChannelsKey();
  const limitBefore = state.settings.videosPerCategoryLimit;
  state.config = config;
  state.settings = settings;
  document.documentElement.style.setProperty("--max-columns", settings.maxVideosPerRow);
  renderDurations();
  showVideos(latestVideos); // turning durations off ends any waiting for them
  lookUpDurations();

  const tabs = buildTabs();
  if (!tabs.some((t) => t.id === state.activeCategoryId)) {
    // The Category on screen is gone (deleted, or Uncategorized emptied): show
    // All, as the page does when it opens on a Category that no longer exists.
    state.activeCategoryId = "all";
    renderTabs(tabs);
    loadCategory("all", false);
    return;
  }
  renderTabs(tabs);
  if (shownChannelsKey() !== channelsBefore || settings.videosPerCategoryLimit !== limitBefore) {
    // The cards already on screen stay while the Load runs, as on Refresh:
    // most of them are still right, and it reads from the cache, so it is
    // quick. Only the Channels that changed are fetched.
    loadCategory(state.activeCategoryId, false, { keepCards: true });
  }
}

// A real <a href> (see the video-card links below for the same reasoning)
// so middle-click/ctrl-click/right-click "Open in New Tab" still work as
// an explicit "yes, a second tab" escape hatch. A plain left click instead
// asks background.js to focus an already-open Manage tab rather than
// piling up duplicates.
function focusManageOnPlainClick(e) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  send("OPEN_OR_FOCUS_MANAGE");
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function channelsForCategoryClient(categoryId) {
  if (categoryId === "all") return state.config.channels;
  if (categoryId === "uncategorized") {
    return state.config.channels.filter((c) => !c.categoryIds || c.categoryIds.length === 0);
  }
  return state.config.channels.filter((c) => c.categoryIds && c.categoryIds.includes(categoryId));
}

function buildTabs() {
  const tabs = [{ id: "all", label: "All" }];
  const uncategorized = channelsForCategoryClient("uncategorized");
  if (uncategorized.length > 0) {
    tabs.push({ id: "uncategorized", label: "Uncategorized" });
  }
  const sorted = [...state.config.categories].sort((a, b) => a.order - b.order);
  for (const cat of sorted) {
    tabs.push({ id: cat.id, label: cat.name });
  }
  return tabs;
}

// What the tab bar was last drawn from, so an unchanged bar is left alone
// (redrawing it would scroll a long one back to its start). Which tab is active
// is not part of it: a click moves the highlight itself.
let renderedTabsKey = null;

function renderTabs(tabs) {
  const key = JSON.stringify(tabs);
  if (key === renderedTabsKey) return;
  renderedTabsKey = key;
  const nav = $("category-tabs");
  nav.replaceChildren();
  for (const tab of tabs) {
    const btn = document.createElement("button");
    btn.className = "category-tab" + (tab.id === state.activeCategoryId ? " active" : "");
    btn.textContent = tab.label;
    btn.addEventListener("click", () => {
      if (state.activeCategoryId === tab.id) return;
      state.activeCategoryId = tab.id;
      send("UPDATE_SETTINGS", { partial: { lastViewedCategoryId: tab.id } });
      [...nav.children].forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      loadCategory(tab.id, false);
    });
    nav.appendChild(btn);
  }
}

// ---------------------------------------------------------------------------
// Loading a category
// ---------------------------------------------------------------------------

function setRefreshSpinning(spinning) {
  state.fetchInFlight = spinning;
  $("refresh-button").querySelector(".refresh-icon").classList.toggle("spinning", spinning);
  $("refresh-button").disabled = spinning;
}

// `keepCards` leaves the cards on screen while the Load runs instead of
// showing the loading placeholders, for a Load that updates the category in
// place rather than opening it.
function loadCategory(categoryId, forceRefresh, { keepCards = false } = {}) {
  bannerDismissed = false;
  hideBanner();
  marksThisLoad.clear();
  resetDurationsForLoad();
  const channelCount = channelsForCategoryClient(categoryId).length;

  if (channelCount === 0) {
    clearGrid();
    const none = state.config.channels.length === 0;
    setEmptyState({
      message: none ? "No channels yet" : "No channels in this category yet",
      action: {
        type: "link",
        href: "../options/options.html",
        label: none ? "Add channels or a starter pack in Manage" : "Add channels in Manage",
      },
    });
    return;
  }

  clearEmptyState();
  setRefreshSpinning(true);

  if (!forceRefresh && !(keepCards && $("video-grid").querySelector(".video-card[data-video-id]"))) {
    renderSkeleton(Math.min(channelCount * 2, 12));
  }

  requestCategoryFeed(categoryId, forceRefresh);
}

function requestCategoryFeed(categoryId, forceRefresh) {
  // Cancel any still-open port from a previous request (e.g. rapid tab
  // switching) rather than leaving it dangling.
  if (activePort) {
    try {
      activePort.disconnect();
    } catch (e) {
      // Already disconnected — fine.
    }
  }

  const requestPort = browser.runtime.connect({ name: "feed" });
  activePort = requestPort;
  let settled = false;
  let firstPassDone = false;
  let firstMessage = true;

  requestPort.onMessage.addListener((msg) => {
    if (!msg || msg.categoryId !== state.activeCategoryId) return;
    durationsAvailable = Boolean(msg.durationsAvailable);

    if (msg.type === "CATEGORY_FEED_PARTIAL") {
      if (msg.firstPassDone) {
        // Every channel has been asked once. The rest of the Load is the retry
        // pass repairing what failed, which the user should not have to wait
        // through: stop the spinner, show what there is, and treat a later
        // disconnect as a normal ending rather than a failure.
        settled = true;
        firstPassDone = true;
        setRefreshSpinning(false);
      }
      // Once the page is showing results, each recovered channel updates the
      // banner too, so the failure count falls as the retry pass works.
      if (firstPassDone) finalizeCategory(msg, { logReport: false, lookUpNow: Boolean(msg.firstPassDone) });
      else if (msg.videos.length > 0) {
        showVideos(msg.videos);
        // The first message is the saved list, complete as it is: any durations
        // it lacks (saved before there were any) are worth asking for at once.
        if (firstMessage) lookUpDurations({ onlyHeldBack: true });
      }
      firstMessage = false;
    } else if (msg.type === "CATEGORY_FEED_DONE") {
      settled = true;
      setRefreshSpinning(false);
      finalizeCategory(msg);
      requestPort.disconnect();
    }
  });

  requestPort.onDisconnect.addListener(() => {
    if (activePort === requestPort) activePort = null;
    if (settled) return; // Normal disconnect after CATEGORY_FEED_DONE.
    // The background script died mid-request (suspended, crashed, or the
    // request was superseded) before ever replying. Don't leave the UI
    // spinning forever — surface it as a retryable failure instead.
    if (categoryId !== state.activeCategoryId) return;
    setRefreshSpinning(false);
    clearGrid();
    setEmptyState({
      message: "Couldn't load videos — check your connection",
      action: { type: "button", label: "Retry", onClick: () => loadCategory(categoryId, true) },
    });
  });

  requestPort.postMessage({ type: "GET_CATEGORY_FEED", categoryId, forceRefresh });
}

function finalizeCategory(msg, { logReport = true, lookUpNow = true } = {}) {
  const channelCount = channelsForCategoryClient(msg.categoryId).length;
  const errorCount = Object.keys(msg.errors || {}).length;

  // The banner can only say how many Channels failed. The console says which
  // ones and what YouTube answered, here rather than only in the background's
  // console, because this one opens with F12 on the page already in front of
  // the user. A Load in which nothing failed prints nothing, and the report is
  // printed once, when the Load is really over — not on every update the retry
  // pass sends while the page is already usable.
  if (logReport && msg.diagnostics) {
    for (const line of Diagnostics.formatLoadReport(msg.diagnostics)) console.warn(line);
  }

  if (msg.videos.length === 0) {
    // A Load the background could not run at all (its error is in the
    // background console) carries no per-channel errors, so it must be caught
    // here, or it reads as a category with nothing in it.
    if (msg.fatalError || (errorCount > 0 && errorCount === channelCount)) {
      clearGrid();
      setEmptyState({
        message: "Couldn't load videos — check your connection",
        action: { type: "button", label: "Retry", onClick: () => loadCategory(msg.categoryId, true) },
      });
      return;
    }
    clearGrid();
    setEmptyState({ message: "No videos found for this category" });
    return;
  }

  clearEmptyState();
  showVideos(msg.videos);
  if (lookUpNow) lookUpDurations();

  const bannerParts = [];
  if (errorCount > 0) {
    const failedWithCache = Object.keys(msg.errors).filter((channelId) =>
      msg.videos.some((v) => v.channelId === channelId)
    ).length;
    const base = `${errorCount} channel${errorCount > 1 ? "s" : ""} failed to update`;
    if (failedWithCache === 0) bannerParts.push(`${base} — no cached data`);
    else if (failedWithCache === errorCount) bannerParts.push(`${base} — showing older results`);
    else bannerParts.push(`${base} — showing older results where available`);
  }
  if (bannerParts.length > 0) {
    showBanner(bannerParts.join(" · "));
  } else {
    // The retry pass can repair every channel that failed, and the banner it
    // put up earlier in this Load must not outlive what it was reporting.
    hideBanner();
  }
}

// ---------------------------------------------------------------------------
// Rendering: grid, cards, skeleton, empty states, banner
// ---------------------------------------------------------------------------

function clearGrid() {
  latestVideos = []; // including any held back for their duration
  $("video-grid").replaceChildren();
}

/**
 * @param {{message: string, action?: {type: "link", href: string, label: string} | {type: "button", label: string, onClick: () => void}}} config
 */
function setEmptyState({ message, action }) {
  clearGrid();
  const el = $("empty-state");

  const p = document.createElement("p");
  p.textContent = message;

  const children = [p];
  if (action?.type === "link") {
    const a = document.createElement("a");
    a.href = action.href;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = action.label;
    a.addEventListener("click", focusManageOnPlainClick);
    children.push(a);
  } else if (action?.type === "button") {
    const btn = document.createElement("button");
    btn.textContent = action.label;
    btn.addEventListener("click", action.onClick);
    children.push(btn);
  }

  el.replaceChildren(...children);
  el.classList.remove("hidden");
}

function clearEmptyState() {
  $("empty-state").classList.add("hidden");
  $("empty-state").replaceChildren();
}

let bannerDismissed = false;

function showBanner(text) {
  if (!text || bannerDismissed) return;
  $("status-banner-text").textContent = text;
  $("status-banner").classList.remove("hidden");
}

function hideBanner() {
  $("status-banner").classList.add("hidden");
}

function renderSkeleton(count) {
  const grid = $("video-grid");
  grid.replaceChildren();
  for (let i = 0; i < count; i++) {
    const card = document.createElement("div");
    card.className = "video-card skeleton-card";

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "video-thumb-wrap";

    const line = document.createElement("div");
    line.className = "skeleton-line";

    const shortLine = document.createElement("div");
    shortLine.className = "skeleton-line short";

    card.append(thumbWrap, line, shortLine);
    grid.appendChild(card);
  }
}

function relativeTime(iso) {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

// A Load sends the whole list again every time a Channel answers — dozens of
// times in its first seconds, then once per Channel the retry pass recovers,
// while the page is already in use. Rebuilding every card on each of those
// destroyed the card under the pointer: its mark button, shown only while the
// card is hovered, blinked out and faded back in on every update, and a click
// could land on a card that no longer existed. So the grid is reconciled
// instead: a card is keyed by its video, kept for as long as the video stays
// in the list, and only what changed is written to it.
function renderVideoGrid(videos) {
  const grid = $("video-grid");
  const existing = new Map();
  for (const card of grid.children) {
    if (card.dataset.videoId) existing.set(card.dataset.videoId, card);
  }
  const wanted = videos.map((video) => {
    const card = existing.get(video.videoId);
    existing.delete(video.videoId);
    if (!card) return createVideoCard(video);
    updateVideoCard(card, video);
    return card;
  });

  // Skeleton cards and videos that left the list go first, so the cards that
  // stay are never moved just to get past them.
  const keep = new Set(wanted);
  for (const child of [...grid.children]) {
    if (!keep.has(child)) child.remove();
  }
  // Only a card out of place is moved; a newer video is inserted ahead of the
  // cards already shown rather than the list being laid down again.
  let next = grid.firstElementChild;
  for (const card of wanted) {
    if (card === next) next = next.nextElementSibling;
    else grid.insertBefore(card, next);
  }
}

const isComplete = (video) => (video.watchProgress || 0) >= WATCH_COMPLETE_THRESHOLD;

// The parts of each card that an update writes to, and the video it shows.
const cardParts = new WeakMap();

// Marks the user set or cleared during the current Load. Every update of a
// Load carries the watched state the background read when the Load began, so
// without this a card marked while the Load is still running would be
// unticked again by the next Channel that answers. The next Load reads the
// stored mark itself, so this starts empty with each one.
const marksThisLoad = new Map();

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function setAttr(el, name, value) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function createVideoCard(video) {
  const card = document.createElement("div");
  card.className = "video-card";
  card.dataset.videoId = video.videoId;

  // A real <a href> rather than a div+click-handler — that's what makes
  // native middle-click/right-click-menu/ctrl-or-cmd+click work at all;
  // window.open() only ever responds to a plain left click. The watched
  // toggle button below is a *sibling*, not nested inside this anchor
  // (nesting interactive elements inside <a> is invalid HTML and behaves
  // inconsistently), positioned over its corner via CSS instead.
  //
  // Opening a video no longer marks it watched by itself — that was the
  // whole problem being fixed (SPEC.md §3.5): a click is "I opened this
  // tab," not "I watched this." Real progress is now tracked by a content
  // script on the youtube.com/watch page itself and picked up here the
  // next time this category's feed is loaded.
  const link = document.createElement("a");
  link.className = "video-card-link";
  link.href = `https://www.youtube.com/watch?v=${video.videoId}`;
  link.target = "_blank";
  link.rel = "noopener";

  const thumbWrap = document.createElement("div");
  thumbWrap.className = "video-thumb-wrap";
  const thumb = document.createElement("img");
  thumb.alt = "";
  // Every image on the page is fetched up front, not when scrolled near: a
  // category is a page of recent videos people scroll through, and lazy
  // loading left thumbnails blank on a fast scroll. Up to 1.2.2 this happened
  // by accident (`src` was set before `loading="lazy"`, which then did
  // nothing); 1.2.3's card code made the lazy loading real, and with it the
  // blank thumbnails. "eager" is the default, written out so it stays a
  // decision rather than an omission.
  thumb.loading = "eager";
  // Lets the page read the thumbnail's pixels, for the hover box's colour.
  // YouTube's image servers allow that for everyone; should one ever not, the
  // thumbnail is loaded again the plain way and the box stays grey.
  thumb.crossOrigin = "anonymous";
  thumb.addEventListener("error", () => {
    thumb.crossOrigin = null; // the change itself makes the browser load it again
  });
  thumbWrap.appendChild(thumb);

  const progressBar = document.createElement("div");
  progressBar.className = "watch-progress-bar";
  thumbWrap.appendChild(progressBar);

  const duration = document.createElement("span");
  duration.className = "video-duration";
  thumbWrap.appendChild(duration);

  // Manual override, not the primary source of truth: "I watched this
  // elsewhere" (marks fully done) / "reset this" (clears tracked
  // progress) — actual progress otherwise comes from real playback.
  const watchedToggle = document.createElement("button");
  watchedToggle.type = "button";
  watchedToggle.className = "watched-toggle";
  watchedToggle.appendChild(createIcon("check"));
  watchedToggle.addEventListener("click", () => {
    const shown = cardParts.get(card).video;
    const next = !isComplete(shown);
    marksThisLoad.set(shown.videoId, next ? 1 : 0);
    updateVideoCard(card, shown);
    send("TOGGLE_WATCHED", { videoId: shown.videoId, watched: next });
  });

  // Puts the video in the Queue or takes it out. A queued card shows its
  // place in the Queue instead of the icon, and keeps showing it without
  // being hovered.
  const queueToggle = document.createElement("button");
  queueToggle.type = "button";
  queueToggle.className = "queue-toggle";
  const queuePosition = document.createElement("span");
  queuePosition.className = "queue-position";
  queueToggle.append(createIcon("list-plus"), queuePosition);
  queueToggle.addEventListener("click", () => toggleQueued(cardParts.get(card).video.videoId));

  const meta = document.createElement("div");
  meta.className = "video-meta";
  const avatar = document.createElement("img");
  avatar.className = "avatar";
  avatar.alt = "";
  avatar.loading = "eager";

  const text = document.createElement("div");
  text.className = "video-text";
  const title = document.createElement("div");
  title.className = "video-title";
  const channelLine = document.createElement("div");
  channelLine.className = "video-channel";
  text.append(title, channelLine);

  meta.append(avatar, text);
  link.append(thumbWrap, meta);
  card.append(link, watchedToggle, queueToggle);
  card.addEventListener("pointerenter", () => colorHoverBox(card));
  card.addEventListener("focusin", () => colorHoverBox(card));

  cardParts.set(card, {
    link,
    thumb,
    progressBar,
    duration,
    watchedToggle,
    queueToggle,
    queuePosition,
    avatar,
    title,
    channelLine,
    video,
  });
  updateVideoCard(card, video);
  return card;
}

// Gives the card's hover box its thumbnail's colour. Done when the card is
// first hovered or focused, not for every card up front: it takes a moment,
// and most cards are never pointed at.
function colorHoverBox(card) {
  const { thumb } = cardParts.get(card);
  if (card.dataset.boxColorOf === thumb.src) return;
  if (!thumb.complete) {
    thumb.addEventListener("load", () => colorHoverBox(card), { once: true });
    return;
  }
  card.dataset.boxColorOf = thumb.src;
  try {
    const { hue, saturation } = readThumbnailColor(thumb);
    card.style.setProperty("--box-hue", hue);
    card.style.setProperty("--box-saturation", saturation);
  } catch (e) {
    // No thumbnail, or its pixels can't be read: the box stays grey.
  }
}

function updateVideoCard(card, incoming) {
  const parts = cardParts.get(card);
  const video = marksThisLoad.has(incoming.videoId)
    ? { ...incoming, watchProgress: marksThisLoad.get(incoming.videoId) }
    : incoming;
  parts.video = video;

  const complete = isComplete(video);
  card.classList.toggle("completed", complete);
  const displayProgress = complete ? 1 : Math.max(0, Math.min(1, video.watchProgress || 0));
  const width = `${displayProgress * 100}%`;
  if (parts.progressBar.style.width !== width) parts.progressBar.style.width = width;
  const toggleLabel = complete ? "Reset watch progress" : "Mark as watched";
  setAttr(parts.watchedToggle, "title", toggleLabel);
  setAttr(parts.watchedToggle, "aria-label", toggleLabel);

  setAttr(parts.link, "title", video.title);
  // Compared before writing: assigning an image its own address again can
  // make the browser fetch and repaint it.
  setAttr(parts.thumb, "src", video.thumbnailUrl);
  setAttr(parts.avatar, "src", video.channelAvatarUrl || "");
  setText(parts.title, video.title);
  setText(parts.channelLine, `${video.channelName} · ${relativeTime(video.publishedAt)}`);
  renderDuration(parts);
  renderQueueToggle(parts);
}

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

// YouTube's feeds do not say how long a video is, so a new video arrives
// without a duration, and the page asks for the missing ones. A duration that
// popped up on a card already being looked at was distracting, so a new video
// is held back until its duration is known and the two appear together. A
// lookup takes about a second (measured 2026-12-08), and each video needs one
// only once. Cards already on screen are never taken away again.
const DURATIONS_PER_LOOKUP = 50; // what one request to YouTube can answer
// The longest videos are held back, however slow the lookup or the Load is.
const HOLD_LIMIT_MS = 5000;
// One lookup when every Channel has answered is enough for most Loads. A Load
// still running this long after it began holding videos back gets one on the
// way, and each further one waits twice as long as the last: YouTube blocks a
// connection that asks too often (Storage.claimDurationRequest).
const FIRST_LOOKUP_DELAY_MS = 2000;

// The open category's videos as last sent, including those held back.
let latestVideos = [];
// Seconds, or null for a video that has none. Kept here as well as on the
// videos: every update of a Load carries the durations stored when it began,
// so one found since would vanish again.
const durationsKnown = new Map();
// Each video is asked about at most once per Load, and a failed lookup ends
// them for that Load.
const durationsAsked = new Set();
let durationLookupFailed = false;
// False while the background is not asking YouTube (its hourly limit, or the
// pause after a failure): waiting would be for nothing.
let durationsAvailable = false;
// Videos no longer held back this Load, with or without a duration.
const videosReleased = new Set();
let holdTimer = null;
let lookupTimer = null;
let lookupDelay = FIRST_LOOKUP_DELAY_MS;
let durationLookups = Promise.resolve(); // one at a time

function resetDurationsForLoad() {
  latestVideos = [];
  durationsAsked.clear();
  durationLookupFailed = false;
  durationsAvailable = false;
  videosReleased.clear();
  stopHoldTimer();
  clearTimeout(lookupTimer);
  lookupTimer = null;
  lookupDelay = FIRST_LOOKUP_DELAY_MS;
}

function stopHoldTimer() {
  clearTimeout(holdTimer);
  holdTimer = null;
}

function waitsForDuration({ videoId }) {
  return (
    state.settings.showDurations &&
    durationsAvailable &&
    !durationLookupFailed &&
    !durationsKnown.has(videoId) &&
    !videosReleased.has(videoId)
  );
}

// Shows the videos that are ready, and sees to it that the others will be.
function showVideos(videos) {
  latestVideos = videos;
  for (const { videoId, durationSeconds } of videos) {
    if (durationSeconds) durationsKnown.set(videoId, durationSeconds);
    else if (durationSeconds === null && !durationsKnown.has(videoId)) durationsKnown.set(videoId, null);
  }
  const onScreen = new Set(shownCardParts().map((parts) => parts.video.videoId));
  const ready = videos.filter((video) => onScreen.has(video.videoId) || !waitsForDuration(video));
  // With nothing ready, the loading placeholders stay.
  if (ready.length > 0) renderVideoGrid(ready);
  if (ready.length === videos.length) {
    stopHoldTimer();
    return;
  }
  holdTimer ??= setTimeout(() => {
    for (const video of latestVideos) videosReleased.add(video.videoId);
    showVideos(latestVideos);
  }, HOLD_LIMIT_MS);
  if (!lookupTimer) {
    lookupTimer = setTimeout(() => {
      lookupTimer = null;
      lookUpDurations({ onlyHeldBack: true });
    }, lookupDelay);
    lookupDelay *= 2;
  }
}

function formatDuration(totalSeconds) {
  const two = (n) => String(n).padStart(2, "0");
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = two(totalSeconds % 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

function shownCardParts() {
  return [...$("video-grid").children].map((card) => cardParts.get(card)).filter(Boolean);
}

function renderDuration(parts) {
  const known = state.settings.showDurations && durationsKnown.get(parts.video.videoId);
  const text = known ? formatDuration(known) : "";
  if (parts.duration.textContent !== text) {
    // One that still comes late (the videos stopped waiting, or the setting was
    // just turned on) fades in. A card being built gets its duration at once.
    parts.duration.classList.toggle("late", parts.duration.isConnected);
    parts.duration.textContent = text;
  }
  // The label replaces the card's own text for a screen reader.
  setAttr(parts.link, "aria-label", `Open ${parts.video.title}${text && ` (${text})`}`);
}

function renderDurations() {
  shownCardParts().forEach(renderDuration);
}

// Asks about every video of the open category that has no duration yet, or,
// for `onlyHeldBack`, makes one request for the videos being held back.
function lookUpDurations({ onlyHeldBack = false } = {}) {
  durationLookups = durationLookups.then(() => runDurationLookups(onlyHeldBack));
}

async function runDurationLookups(onlyHeldBack) {
  try {
    do {
      if (!state.settings.showDurations || durationLookupFailed) return;
      const videoIds = latestVideos
        .filter((video) => !onlyHeldBack || waitsForDuration(video))
        .map((video) => video.videoId)
        .filter((id) => !durationsKnown.get(id) && !durationsAsked.has(id))
        .slice(0, DURATIONS_PER_LOOKUP);
      if (videoIds.length === 0) return;
      for (const id of videoIds) durationsAsked.add(id);
      const { durations, error } = await send("GET_DURATIONS", { videoIds });
      for (const [id, seconds] of Object.entries(durations)) durationsKnown.set(id, seconds);
      if (error) throw new Error(error);
      for (const id of videoIds) videosReleased.add(id);
      // Videos that arrived during this lookup get the full time for theirs.
      stopHoldTimer();
      renderDurations();
      showVideos(latestVideos);
    } while (!onlyHeldBack);
  } catch (e) {
    // The videos themselves are fine, so this is a line in the console and not
    // a banner. The next Load asks again.
    durationLookupFailed = true;
    console.warn(`${Diagnostics.LOG_PREFIX} Couldn't look up video durations: ${e.message}`);
    renderDurations();
    showVideos(latestVideos);
  }
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

// YouTube's own queue lives inside one open YouTube tab, and every video
// opened from here starts a new tab with an empty one, so it cannot be filled
// from this page. The Queue is kept here instead and handed to YouTube in one
// go: /watch_videos?video_ids=… is YouTube's link that turns a list of videos
// into a temporary playlist, opened at the first one and played in order, and
// `title` names that playlist (without it YouTube shows "Untitled List"). It
// is not a documented API, but it has worked for years. Measured 2026-12-02:
// one link carries at most 50 videos and silently drops the rest; once open,
// YouTube's own "Add to queue" still adds to it.
const QUEUE_LINK_LIMIT = 50;
const QUEUE_PLAYLIST_TITLE = "Queue";
const QUEUE_STORAGE_KEY = "queue";
const VIDEO_ID_RE = /^[\w-]{11}$/;

// The Queue belongs to this Feed tab, as YouTube's belongs to its own tab: it
// survives switching categories and reloading the page, and ends with the tab.
let queue = readStoredQueue();

function readStoredQueue() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(QUEUE_STORAGE_KEY));
    if (Array.isArray(stored)) {
      return [...new Set(stored.filter((id) => typeof id === "string" && VIDEO_ID_RE.test(id)))];
    }
  } catch (e) {
    // Storage blocked or the entry unreadable: start with an empty Queue.
  }
  return [];
}

function setQueue(next) {
  queue = next;
  try {
    sessionStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
  } catch (e) {
    // Not kept across a reload, but the Queue still works while the page is open.
  }
  renderQueue();
}

function toggleQueued(videoId) {
  setQueue(queue.includes(videoId) ? queue.filter((id) => id !== videoId) : [...queue, videoId]);
}

function setupQueueControls() {
  // Videos handed to YouTube leave the Queue, so the next Play starts with
  // whatever was queued after them. The browser reads the link's address only
  // after this listener returns, so trimming the Queue (which rewrites that
  // address) waits a moment. A middle click opens the link too.
  const played = (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    const sent = new Set(queue.slice(0, QUEUE_LINK_LIMIT));
    setTimeout(() => setQueue(queue.filter((id) => !sent.has(id))), 0);
  };
  $("play-queue").addEventListener("click", played);
  $("play-queue").addEventListener("auxclick", played);
  $("clear-queue").addEventListener("click", () => setQueue([]));
  renderQueue();
}

// The Play button floats in the bottom-right corner while the Queue has
// anything in it, with the Queue's length on a badge.
function renderQueue() {
  const empty = queue.length === 0;
  $("queue-controls").classList.toggle("hidden", empty);
  // Room under the last row of cards, so the button never sits on top of it.
  document.body.classList.toggle("queue-open", !empty);
  const batch = queue.slice(0, QUEUE_LINK_LIMIT);
  if (batch.length > 0) {
    const ids = batch.join(",");
    const title = encodeURIComponent(QUEUE_PLAYLIST_TITLE);
    setAttr($("play-queue"), "href", `https://www.youtube.com/watch_videos?video_ids=${ids}&title=${title}`);
  }
  const label =
    queue.length > QUEUE_LINK_LIMIT ? `Play the next ${QUEUE_LINK_LIMIT} of ${queue.length} in the queue` : `Play queue (${queue.length})`;
  setAttr($("play-queue"), "title", label);
  setAttr($("play-queue"), "aria-label", label);
  setText($("queue-count"), queue.length > 99 ? "99+" : String(queue.length));
  shownCardParts().forEach(renderQueueToggle);
}

function renderQueueToggle(parts) {
  const position = queue.indexOf(parts.video.videoId) + 1;
  parts.queueToggle.classList.toggle("queued", position > 0);
  const label = position > 0 ? `Remove from queue (number ${position})` : "Add to queue";
  setAttr(parts.queueToggle, "title", label);
  setAttr(parts.queueToggle, "aria-label", label);
  setText(parts.queuePosition, position > 0 ? String(position) : "");
}

init();
