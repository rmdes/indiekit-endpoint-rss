import sanitizeHtmlLib from "sanitize-html";

/**
 * Ensure a value is an ISO 8601 date string.
 * Handles both Date objects (old MongoDB data) and strings (new data).
 * @param {*} value - Date object, ISO string, or null
 * @returns {string|null} ISO string or null
 */
function toISO(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return null;
}

/**
 * Sanitize HTML content, keeping as much of it as is safe to keep.
 *
 * Feeds carry real formatting — headings, images, links, code — and dropping
 * it produces a flat paraphrase of the source. The job here is to remove what
 * is dangerous, not what is rich.
 * @param {string} html - Raw HTML
 * @param {object} [options] - Options
 * @param {string} [options.baseUrl] - Resolves relative hrefs and image srcs
 * @returns {string} Sanitized HTML
 */
export function sanitizeHtml(html, { baseUrl } = {}) {
  if (!html) return "";

  /**
   * Make a feed-relative URL absolute against its source.
   * @param {string} value - href or src
   * @returns {string} Absolute URL where possible
   */
  const absolute = (value) => {
    if (!value || !baseUrl) return value;
    try {
      return new URL(value, baseUrl).href;
    } catch {
      return value;
    }
  };

  const clean = sanitizeHtmlLib(html, {
    allowedTags: [
      "p",
      "br",
      "b",
      "i",
      "em",
      "strong",
      "a",
      "ul",
      "ol",
      "li",
      "blockquote",
      "code",
      "pre",
      "img",
      "figure",
      "figcaption",
      "h2",
      "h3",
      "h4",
      "hr",
    ],
    allowedAttributes: {
      a: ["href", "title", "rel"],
      img: ["src", "alt", "title", "width", "height", "loading"],
      code: ["class"],
      pre: ["class"],
    },
    allowedClasses: {
      code: ["language-*"],
      pre: ["language-*"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: {
      // A feed's markup is relative to the feed's own site. Left as-is these
      // resolve against the publishing site instead, so every link and image
      // silently points at the wrong host.
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, ...(attribs.href && { href: absolute(attribs.href) }) },
      }),
      img: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          ...(attribs.src && { src: absolute(attribs.src) }),
          loading: "lazy",
        },
      }),
    },
    // An anchor whose only child was a stripped element leaves an empty link.
    exclusiveFilter: (frame) =>
      frame.tag === "a" && !frame.text.trim() && !frame.mediaChildren?.length,
  });

  return collapseIndentation(clean).trim();
}

/**
 * Collapse whitespace runs outside <pre> blocks.
 *
 * Micropub turns HTML into the markdown that gets stored, normalising through
 * markdown-it first — where a line starting with four spaces is an indented
 * code block. Feed markup is usually pretty-printed, so whole paragraphs came
 * back wrapped in a fence with their tags escaped. Inside <pre> the
 * indentation is the content, so it is left alone.
 * @param {string} html - Sanitized HTML
 * @returns {string} HTML without cosmetic indentation
 */
function collapseIndentation(html) {
  return html
    .split(/(<pre[\s\S]*?<\/pre>)/i)
    .map((part, index) => (index % 2 ? part : part.replace(/\s+/g, " ")))
    .join("");
}

/**
 * Strip all HTML tags
 * @param {string} html - HTML content
 * @returns {string}
 */
export function stripHtml(html) {
  if (!html) return "";
  return sanitizeHtmlLib(html, {
    allowedTags: [],
    allowedAttributes: {},
  }).trim();
}

/**
 * Truncate text to specified length with ellipsis
 * @param {string} text - Text to truncate
 * @param {number} maxLength - Maximum length
 * @returns {string}
 */
export function truncateText(text, maxLength = 200) {
  if (!text) return "";
  const stripped = stripHtml(text);
  if (stripped.length <= maxLength) return stripped;
  const truncated = stripped.slice(0, maxLength);
  const lastSpace = truncated.lastIndexOf(" ");
  return (lastSpace > maxLength * 0.8 ? truncated.slice(0, lastSpace) : truncated) + "...";
}

/**
 * Extract image URL from item content/enclosure
 * @param {Object} item - RSS item
 * @returns {string|null}
 */
export function extractImageUrl(item) {
  // Already extracted by client
  if (item.imageUrl) return item.imageUrl;

  // From enclosure
  if (item.enclosure?.url && isImageType(item.enclosure.type)) {
    return item.enclosure.url;
  }

  // From content
  const content = item.content || item.description || "";
  const imgMatch = content.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch) return imgMatch[1];

  return null;
}

/**
 * Check if MIME type is an image
 * @param {string} type - MIME type
 * @returns {boolean}
 */
function isImageType(type) {
  if (!type) return false;
  return type.startsWith("image/");
}

/**
 * Format item for API response
 * @param {Object} item - Item document
 * @param {Object} options - Formatting options
 * @returns {Object}
 */
export function formatItem(item, options = {}) {
  const { includeContent = false, descriptionLength = 200 } = options;

  // Handle description - use item.description if available, otherwise generate from content
  let description = item.description;
  if (!description && item.content) {
    description = truncateText(item.content, descriptionLength);
  } else if (description) {
    description = truncateText(description, descriptionLength);
  }

  const formatted = {
    id: item._id?.toString(),
    feedId: item.feedId?.toString(),
    feedTitle: item.feedTitle,
    guid: item.guid,
    title: item.title,
    link: item.link,
    description: description || "",
    author: item.author,
    pubDate: toISO(item.pubDate),
    imageUrl: item.imageUrl,
    categories: item.categories || [],
    fetchedAt: toISO(item.fetchedAt),
    // Source info for aggregators (like FreshRSS) - represents the original feed
    sourceTitle: item.sourceTitle || null,
    sourceUrl: item.sourceUrl || null,
  };

  // Include origin object if present (for aggregator metadata)
  if (item.origin) {
    formatted.origin = item.origin;
  }

  if (includeContent) {
    formatted.content = sanitizeHtml(item.content);
  }

  if (item.enclosure) {
    formatted.enclosure = item.enclosure;
  }

  return formatted;
}

/**
 * Format feed for API response
 * @param {Object} feed - Feed document
 * @returns {Object}
 */
export function formatFeed(feed) {
  return {
    id: feed._id?.toString(),
    url: feed.url,
    title: feed.title,
    siteUrl: feed.siteUrl,
    description: feed.description,
    imageUrl: feed.imageUrl,
    enabled: feed.enabled,
    addedAt: toISO(feed.addedAt),
    lastFetchedAt: toISO(feed.lastFetchedAt),
    lastError: feed.lastError,
    itemCount: feed.itemCount || 0,
    publish: feed.publish
      ? { ...feed.publish, since: toISO(feed.publish.since) }
      : null,
  };
}

/**
 * Format relative time (e.g., "5 minutes ago")
 * @param {Date|string} date - Date to format
 * @returns {string}
 */
export function formatRelativeTime(date) {
  if (!date) return "";
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return "";

  const now = new Date();
  const diffMs = now - d;
  const diffMins = Math.floor(diffMs / 60_000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)}w ago`;
  return d.toLocaleDateString();
}

/**
 * Validate URL format
 * @param {string} url - URL to validate
 * @returns {boolean}
 */
export function isValidUrl(url) {
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Address of a feed without any password, for lists anyone can read. An
 * aggregator such as FreshRSS takes its key as a parameter.
 * @param {string} url - Feed URL
 * @returns {string} The same URL when it has none
 */
export function publicUrl(url) {
  const parsed = URL.parse(url);
  const secrets = [...(parsed?.searchParams.keys() ?? [])].filter((name) =>
    /key$|token$|secret|^pass|^pwd$|^auth$|^sig/i.test(name),
  );
  if (!secrets.length && !parsed?.username && !parsed?.password) return url;

  for (const name of secrets) parsed.searchParams.delete(name);
  parsed.username = "";
  parsed.password = "";
  return parsed.href;
}

/**
 * Normalize feed URL
 * @param {string} url - URL to normalize
 * @returns {string}
 */
export function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    // Remove trailing slash
    let normalized = parsed.href;
    if (normalized.endsWith("/") && parsed.pathname !== "/") {
      normalized = normalized.slice(0, -1);
    }
    return normalized;
  } catch {
    return url;
  }
}
