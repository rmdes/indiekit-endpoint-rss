import { publicUrl, stripHtml } from "./utils.js";

/**
 * Feeds are written by other people: only a web address may become a link, and
 * parsing it encodes any quote that could end an HTML attribute
 */
const webUrl = (url) =>
  /^https?:\/\//i.test(url ?? "") ? URL.parse(url)?.href : undefined;

const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' };

/** Text without markup. The sanitiser answers in HTML, so undo its escaping. */
const plainText = (html) =>
  stripHtml(html).replaceAll(/&(amp|lt|gt|quot);/g, (entity) => entities[entity]);

const escapeXml = (text) =>
  String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * Items as JSON Feed. Each has the summary, not the whole text: that is for
 * the site it links to.
 * @param {Array} items - Formatted items, with the siteUrl of their feed
 * @param {object} meta - Title, feedUrl and homePageUrl
 * @returns {object} JSON Feed
 * @see {@link https://jsonfeed.org/version/1.1}
 */
export const jsonFeed = (items, { title, feedUrl, homePageUrl }) => ({
  version: "https://jsonfeed.org/version/1.1",
  title,
  home_page_url: homePageUrl,
  feed_url: feedUrl,
  items: items.map((item) => ({
    id: item.id,
    url: webUrl(item.link),
    title: plainText(item.title),
    content_text: plainText(item.description) || plainText(item.title),
    image: webUrl(item.imageUrl),
    date_published: item.pubDate ?? undefined,
    // An aggregator such as FreshRSS names the site each item came from
    authors: [
      item.sourceTitle
        ? { name: item.sourceTitle, url: webUrl(item.sourceUrl) }
        : { name: item.feedTitle, url: webUrl(item.siteUrl) },
    ],
  })),
});

/**
 * Feeds as an OPML subscription list. A feed whose address holds a password is
 * left out: without it, the address is of no use to anyone else.
 * @param {Array} feeds - Feeds
 * @param {string} title - Title
 * @returns {string} OPML
 * @see {@link https://opml.org/spec2.opml}
 */
export const opml = (feeds, title) => `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${escapeXml(title)}</title>
  </head>
  <body>
${feeds
  .filter(({ url }) => publicUrl(url) === url)
  .map(
    ({ title, url, siteUrl }) =>
      `    <outline text="${escapeXml(title)}" type="rss" xmlUrl="${escapeXml(url)}" htmlUrl="${escapeXml(webUrl(siteUrl))}"/>\n`,
  )
  .join("")}  </body>
</opml>
`;
