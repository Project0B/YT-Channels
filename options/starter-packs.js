/**
 * starter-packs.js — ready-made Categories for the Manage page's "Starter packs".
 * Each is added through the shared-category preview (options.js), which looks
 * every channel up on YouTube by its id; the names here are only for the list.
 *
 * Picked for being well known and still uploading. Checked on 2026-12-16 with
 * testing/verify-starter-packs.mjs: every id is the channel's own (from its
 * page's canonical link) and its newest upload was under 120 days old. Re-check
 * before each release that touches this file.
 */

const STARTER_PACKS = [
  {
    name: "Science",
    channels: [
      { id: "UCHnyfMqiRRG1u-2MsSQLbXA", name: "Veritasium" },
      { id: "UCsXVk37bltHxD1rDPwtNM8Q", name: "Kurzgesagt – In a Nutshell" },
      { id: "UC6107grRI4m0o2-emgoDnAA", name: "SmarterEveryDay" },
      { id: "UCEIwxahdLz7bap-VDs9h35A", name: "Steve Mould" },
      { id: "UCFhXFikryT4aFcLkLw2LBLA", name: "NileRed" },
      { id: "UC1VLQPn9cYSqx8plbk9RxxQ", name: "The Action Lab" },
      { id: "UCUHW94eEFW7hkUMVaZz4eDg", name: "minutephysics" },
      { id: "UCCWeRTgd79JL0ilH0ZywSJA", name: "AlphaPhoenix" },
    ],
  },
  {
    name: "Maths",
    channels: [
      { id: "UCYO_jab_esuFRV4b17AJtAw", name: "3Blue1Brown" },
      { id: "UCoxcjq-8xIDTYp3uz647V5A", name: "Numberphile" },
      { id: "UCSju5G2aFaWMqn-_0YBtq5A", name: "Stand-up Maths" },
      { id: "UConVfxXodg78Tzh5nNu85Ew", name: "Welch Labs" },
      { id: "UCHEnZhUKjZSLYs3jJ0raKZA", name: "Another Roof" },
    ],
  },
  {
    name: "Engineering & Making",
    channels: [
      { id: "UCY1kMZp36IQSyNx_9h4mpCg", name: "Mark Rober" },
      { id: "UCj1VqrHhDte54oLgPG4xpuQ", name: "Stuff Made Here" },
      { id: "UCMOqf8ab-42UUQIdVoKwjlQ", name: "Practical Engineering" },
      { id: "UCR1IuLEqb6UEA_zQ81kwXfg", name: "Real Engineering" },
      { id: "UC2avWDLN1EI3r1RZ_dlSxCw", name: "Integza" },
      { id: "UCUQo7nzH1sXVpzL92VesANw", name: "DIY Perks" },
      { id: "UCjgpFI5dU-D1-kh9H1muoxQ", name: "Hacksmith Industries" },
      { id: "UCg45A-ph7Eu8jQgfrwDkHLg", name: "Plasma Channel" },
    ],
  },
  {
    name: "Programming",
    channels: [
      { id: "UCsBjURrPoezykLs9EqgamOA", name: "Fireship" },
      { id: "UC9-y-6csu5WGm29I7JiwpnA", name: "Computerphile" },
      { id: "UCS0N5baNlQWJCUrhCEo8WlA", name: "Ben Eater" },
      { id: "UC8butISFwT-Wl7EV0hUK0BQ", name: "freeCodeCamp.org" },
      { id: "UC6biysICWOJ-C3P4Tyeggzg", name: "Low Level" },
      { id: "UCUyeluBRhGPCW4rPe_UvBZQ", name: "The PrimeTime" },
    ],
  },
  {
    name: "Game Development",
    channels: [
      { id: "UCmtyQOKKmrMVaKuRXz02jbQ", name: "Sebastian Lague" },
      { id: "UCQG40havu4kNpB4pxUDQhYQ", name: "Acerola" },
      { id: "UCqJ-Xo29CKyLTjn6z2XwYAw", name: "Game Maker's Toolkit" },
      { id: "UCUkRj4qoT1bsWpE_C8lZYoQ", name: "ThinMatrix" },
      { id: "UC0e3QhIYukixgh5VVpKHH9Q", name: "Code Bullet" },
      { id: "UCYbK_tjZ2OrIZFBvU6CCMiA", name: "Brackeys" },
    ],
  },
  {
    name: "Tech",
    channels: [
      { id: "UCBJycsmduvYEL83R_U4JriQ", name: "Marques Brownlee" },
      { id: "UCXuqSBlHAE6Xw-yeJA0Tunw", name: "Linus Tech Tips" },
      { id: "UCy0tKL1T7wFoYcxCe0xjN6Q", name: "Technology Connections" },
      { id: "UChIs72whgZI9w6d6FhwGGHA", name: "Gamers Nexus" },
      { id: "UCWFKCr40YwOZQx8FHU_ZqqQ", name: "JerryRigEverything" },
      { id: "UCVYamHliCI9rw1tHR1xbkfw", name: "Dave2D" },
    ],
  },
  {
    name: "Space",
    channels: [
      { id: "UCxzC4EngIsMrPmbm6Nxvb-A", name: "Scott Manley" },
      { id: "UC6uKrU_WqJ1R2HMTY3LIx5Q", name: "Everyday Astronaut" },
      { id: "UC7_gcs09iThXybpVgjHZ_7g", name: "PBS Space Time" },
      { id: "UCLA_DiR1FfKNvjuUpBHmylQ", name: "NASA" },
      { id: "UCciQ8wFcVoIIMi-lfu8-cjQ", name: "Anton Petrov" },
    ],
  },
  {
    name: "History",
    channels: [
      { id: "UCMmaBzfCCwZ2KqaBJjkj0fw", name: "Kings and Generals" },
      { id: "UCCODtTcd5M1JavPCOr_Uydg", name: "Extra History" },
      { id: "UCT6Y5JJPKe_JDMivpKgVXew", name: "Fall of Civilizations" },
      { id: "UCeUJFQ0D9qs6aVNyUt9fkeQ", name: "The Armchair Historian" },
      { id: "UC510QYlOlKNyhy_zdQxnGYw", name: "Simple History" },
    ],
  },
  {
    name: "Cooking",
    channels: [
      { id: "UChBEbMKI1eCcejTtmI32UEw", name: "Joshua Weissman" },
      { id: "UC9_p50tH3WmMslWRWKnM7dQ", name: "Adam Ragusea" },
      { id: "UCqqJQ_cXSat0KIAVfIfKkVA", name: "J. Kenji López-Alt" },
      { id: "UCDq5v10l4wkV5-ZBIJJFbzQ", name: "Ethan Chlebowski" },
      { id: "UC54SLBnD5k5U3Q6N__UjbAw", name: "Chinese Cooking Demystified" },
      { id: "UCJHA_jMfCvEnv-3kRjTCQXw", name: "Binging with Babish" },
    ],
  },
  {
    name: "Music",
    channels: [
      { id: "UCJquYOG5EL82sKTfH9aMA9Q", name: "Rick Beato" },
      { id: "UCnkp4xDOwqqJD7sSM3xdUiQ", name: "Adam Neely" },
      { id: "UC4eYXhJI4-7wSWc8UNRwD4A", name: "NPR Music" },
      { id: "UCz2iUx-Imr6HgDC3zAFpjOw", name: "David Bennett" },
      { id: "UCTUtqcDkzw7bisadh6AOx5w", name: "12tone" },
      { id: "UCXkNod_JcH7PleOjwK_8rYQ", name: "Polyphonic" },
    ],
  },
  {
    name: "Sustainability & Nature",
    channels: [
      { id: "UCuVLG9pThvBABcYCm7pkNkA", name: "Climate Town" },
      { id: "UC0intLFzLaudFG-xAvUEO-A", name: "Not Just Bikes" },
      { id: "UC1OLx7nzJgIqwpDzFFrTuLA", name: "Mossy Earth" },
      { id: "UC6QFT2c2MJxID-vxHDeX9XQ", name: "Planet Wild" },
      { id: "UCgb_TbreMgfDdLKkr4yYJHw", name: "Andrew Millison" },
    ],
  },
  {
    name: "Documentaries & Explainers",
    channels: [
      { id: "UC9RM-iSvTu1uPJb8X5yp3EQ", name: "Wendover Productions" },
      { id: "UCuCkxoKLYO_EQ2GeFtbM_bw", name: "Half as Interesting" },
      { id: "UCmGSJVG3mCRXVOP4yZrU1Dw", name: "Johnny Harris" },
      { id: "UCP5tjEmvPItGyLhmjdwP7Ww", name: "RealLifeLore" },
      { id: "UCLXo7UDZvByw2ixzpQCufnA", name: "Vox" },
      { id: "UC6n8I1UDTKP1IWjQMg6_TwA", name: "The B1M" },
    ],
  },
];
