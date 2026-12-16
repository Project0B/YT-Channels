/**
 * thumbnail-color.js — finds the colour a thumbnail is mostly made of, for the
 * box that opens behind a hovered card (feed.css, "Hover box").
 *
 * The dominant hue, not the average of all pixels: an average of many colours
 * is a grey or a colour that is nowhere in the picture. Fitted to three of
 * YouTube's own hover boxes on 2026-12-08, hue and saturation both.
 */

const SAMPLE_WIDTH = 64;
const SAMPLE_HEIGHT = 36;
const HUE_BINS = 24;
// Darker pixels than this have a hue on paper (and in JPEG noise) only.
const NEAR_BLACK = 0.12;
// The saturation of YouTube's box for a thumbnail of one strong colour.
const MAX_SATURATION = 43;

let sampleContext = null;

// Degrees, for channels from 0 to 1 that are not all the same.
function hueOf([r, g, b], max, chroma) {
  if (max === r) return (((g - b) / chroma + 6) % 6) * 60;
  if (max === g) return ((b - r) / chroma + 2) * 60;
  return ((r - g) / chroma + 4) * 60;
}

/**
 * @param {HTMLImageElement} img - Loaded, and with CORS (`crossOrigin`).
 * @returns {{hue: number, saturation: number}} Degrees and percent; a
 *   colourless thumbnail has a saturation near 0.
 * @throws if the browser does not let the page read the image's pixels.
 */
function readThumbnailColor(img) {
  if (!sampleContext) {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;
    sampleContext = canvas.getContext("2d", { willReadFrequently: true });
  }
  // The middle 16:9 of the image, as the card shows it: YouTube's 4:3
  // thumbnails have black bars above and below.
  const unit = Math.min(img.naturalWidth / 16, img.naturalHeight / 9);
  const width = unit * 16;
  const height = unit * 9;
  const left = (img.naturalWidth - width) / 2;
  const top = (img.naturalHeight - height) / 2;
  sampleContext.drawImage(img, left, top, width, height, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  const { data } = sampleContext.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);

  // Each pixel counts towards its hue as much as it is saturated.
  const bins = Array.from({ length: HUE_BINS }, () => ({ weight: 0, rgb: [0, 0, 0] }));
  for (let i = 0; i < data.length; i += 4) {
    const rgb = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
    const max = Math.max(...rgb);
    const chroma = max - Math.min(...rgb);
    if (chroma === 0 || max < NEAR_BLACK) continue;
    const bin = bins[Math.floor((hueOf(rgb, max, chroma) / 360) * HUE_BINS) % HUE_BINS];
    const weight = chroma / max;
    bin.weight += weight;
    for (let c = 0; c < 3; c++) bin.rgb[c] += rgb[c] * weight;
  }

  // A colour rarely fits one bin, so each is judged with its neighbours.
  const around = (i) => [bins[(i + HUE_BINS - 1) % HUE_BINS], bins[i], bins[(i + 1) % HUE_BINS]];
  const scores = bins.map((bin, i) => {
    const [before, , after] = around(i);
    return before.weight / 2 + bin.weight + after.weight / 2;
  });
  const bestScore = Math.max(...scores);
  const best = around(scores.indexOf(bestScore));
  const rgb = [0, 1, 2].map((c) => best.reduce((sum, bin) => sum + bin.rgb[c], 0));
  const max = Math.max(...rgb);
  const chroma = max - Math.min(...rgb);
  const strength = bestScore / (SAMPLE_WIDTH * SAMPLE_HEIGHT);
  return {
    hue: chroma === 0 ? 0 : Math.round(hueOf(rgb, max, chroma)),
    saturation: Math.round(MAX_SATURATION * (1 - Math.exp(-10 * strength))),
  };
}
