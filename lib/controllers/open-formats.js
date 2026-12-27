import { jsonFeed, opml } from "../open-formats.js";
import { formatItem } from "../utils.js";

const title = "News";

/**
 * The same data as the JSON API, in formats other software already reads
 */
export const openFormatsController = {
  /**
   * Items, newest first, as JSON Feed
   * GET /feed.json
   * Query: limit (default 50, at most 200)
   */
  async items(request, response) {
    const { application } = request.app.locals;
    const db = application.getRssDb();
    if (!db) {
      return response.status(503).json({ error: "Database not available" });
    }

    const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 50, 1), 200);
    const [items, feeds] = await Promise.all([
      db.collection("rssItems").find({}).sort({ pubDate: -1 }).limit(limit).toArray(),
      db.collection("rssFeeds").find({}).toArray(),
    ]);
    const siteUrls = new Map(feeds.map(({ _id, siteUrl }) => [String(_id), siteUrl]));

    response.type("application/feed+json").send(
      JSON.stringify(
        jsonFeed(
          items.map((item) => ({
            ...formatItem(item),
            siteUrl: siteUrls.get(String(item.feedId)),
          })),
          {
            title,
            feedUrl: new URL(`${request.baseUrl}/feed.json`, application.url).href,
            homePageUrl: application.url,
          },
        ),
      ),
    );
  },

  /**
   * Enabled feeds, as an OPML subscription list
   * GET /subscriptions.opml
   */
  async feeds(request, response) {
    const db = request.app.locals.application.getRssDb();
    if (!db) {
      return response.status(503).json({ error: "Database not available" });
    }

    const feeds = await db.collection("rssFeeds").find({ enabled: true }).toArray();
    response.type("text/x-opml").send(opml(feeds, title));
  },
};
