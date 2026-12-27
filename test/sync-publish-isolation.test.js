import test from "node:test";
import assert from "node:assert/strict";

import { runSync } from "../lib/sync.js";
import { createApplication } from "./support/database.js";

/**
 * Two publishing feeds. Reading the items of feed "a" that wait to be published
 * throws, outside the per-item try/catch of publishPending. Feed "b" has one
 * pending item, and must publish it regardless.
 */
function makeDb() {
  const feeds = [
    { _id: "a", url: "https://feed-a.example/feed.xml", enabled: true, publish: { enabled: true, postType: "bookmark", content: "{{description}}", linkProperty: "bookmark-of" } },
    { _id: "b", url: "https://feed-b.example/feed.xml", enabled: true, publish: { enabled: true, postType: "bookmark", content: "{{description}}", linkProperty: "bookmark-of" } },
  ];

  const items = [
    {
      _id: "1",
      feedId: "b",
      guid: "g0",
      title: "Item 0",
      link: "https://example.com/0",
      description: "Summary",
      pubDate: "2026-06-01T00:00:00.000Z",
    },
  ];

  const db = createApplication({ rssFeeds: feeds, rssItems: items }).getRssDb();
  const itemsCollection = db.collection("rssItems");
  const find = itemsCollection.find.bind(itemsCollection);
  itemsCollection.find = (query) => {
    if (query.feedId === "a" && "postedAt" in query) {
      throw new Error("db unavailable");
    }
    return find(query);
  };

  return { ...db, items: itemsCollection.docs };
}

test("one feed's publish failure does not stop another feed's publish or the prune", async () => {
  const originalFetch = globalThis.fetch;
  const originalSecret = process.env.SECRET;
  process.env.SECRET = "test-secret";

  const micropubEndpoint = "http://localhost:8080/micropub";
  globalThis.fetch = async (url) => {
    if (url === micropubEndpoint) {
      return {
        ok: true,
        status: 201,
        headers: new Headers({ location: "https://example.com/posts/1" }),
        text: async () => "",
      };
    }
    // Every RSS feed URL in this test: syncFeed's own try/catch handles it,
    // so the sync insertion step is a no-op and does not interfere.
    throw new Error("network unreachable");
  };

  try {
    const db = makeDb();
    const result = await runSync(
      db,
      { maxConcurrentFetches: 2, retentionDays: 30, minItemsPerFeed: 10, maxPostsPerCycle: 10 },
      { micropubEndpoint, me: "https://example.com/" },
    );

    assert.equal(result.error, undefined);
    assert.equal(result.itemsPublished, 1, "feed b must still publish");
    assert.equal(
      db.items.find((item) => item.feedId === "b").postedAt !== undefined,
      true,
    );
    assert.equal(typeof result.itemsPruned, "number", "the prune must still run");
  } finally {
    globalThis.fetch = originalFetch;
    process.env.SECRET = originalSecret;
  }
});
