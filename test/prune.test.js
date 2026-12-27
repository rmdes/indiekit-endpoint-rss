import test from "node:test";
import assert from "node:assert/strict";

import { pruneOldItems } from "../lib/sync.js";
import { createApplication } from "./support/database.js";

const DAY_MS = 86_400_000;
const daysAgo = (n) => new Date(Date.now() - n * DAY_MS).toISOString();

/**
 * The two collections, seeded with items
 * @param {Array} items - Seed items, given an _id in order
 * @returns {object} Collections, and what survived
 */
function makeCollections(items) {
  const docs = items.map((item, index) => ({ _id: `${index + 1}`, ...item }));
  const db = createApplication({
    rssItems: docs,
    rssFeeds: [...new Set(docs.map((doc) => doc.feedId))].map((_id) => ({ _id })),
  }).getRssDb();
  const itemsCollection = db.collection("rssItems");

  return {
    itemsCollection,
    feedsCollection: db.collection("rssFeeds"),
    remaining: () => itemsCollection.docs,
  };
}

test("keeps a whole low-traffic feed whose backlog predates the cutoff", async () => {
  // The chardonsbleus case: 10 posts, all far older than 30 days. Pruning them
  // empties the feed, the next sync refetches them, and it churns forever.
  const { itemsCollection, feedsCollection, remaining } = makeCollections(
    Array.from({ length: 10 }, (_, i) => ({
      feedId: "a",
      pubDate: daysAgo(400 + i),
    })),
  );

  const pruned = await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(pruned, 0);
  assert.equal(remaining().length, 10);
});

test("prunes only what exceeds the per-feed floor", async () => {
  const { itemsCollection, feedsCollection, remaining } = makeCollections(
    Array.from({ length: 15 }, (_, i) => ({
      feedId: "a",
      pubDate: daysAgo(400 + i),
    })),
  );

  const pruned = await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(pruned, 5);
  assert.equal(remaining().length, 10);
  // The survivors are the newest ten, not an arbitrary ten.
  assert.deepEqual(
    remaining().map((doc) => doc._id),
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
  );
});

test("never prunes undated items", async () => {
  // pubDate: null is no date: it must not count as an old one.
  const { itemsCollection, feedsCollection, remaining } = makeCollections(
    Array.from({ length: 15 }, () => ({ feedId: "a", pubDate: null })),
  );

  const pruned = await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(pruned, 0);
  assert.equal(remaining().length, 15);
});

test("applies the floor per feed, not across all feeds", async () => {
  const { itemsCollection, feedsCollection, remaining } = makeCollections([
    ...Array.from({ length: 12 }, () => ({ feedId: "a", pubDate: daysAgo(400) })),
    ...Array.from({ length: 3 }, () => ({ feedId: "b", pubDate: daysAgo(400) })),
  ]);

  const pruned = await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(pruned, 2); // only feed "a" is over its floor
  assert.equal(remaining().filter((doc) => doc.feedId === "b").length, 3);
});

test("still prunes old items when recent ones fill the floor", async () => {
  const { itemsCollection, feedsCollection, remaining } = makeCollections([
    ...Array.from({ length: 10 }, (_, i) => ({
      feedId: "a",
      pubDate: daysAgo(i),
    })),
    ...Array.from({ length: 4 }, () => ({ feedId: "a", pubDate: daysAgo(400) })),
  ]);

  const pruned = await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(pruned, 4);
  assert.equal(remaining().length, 10);
});

test("never prunes an item that has already been published", async () => {
  // A pruned item that the feed later re-serves would come back without
  // postedAt and be published a second time.
  const { itemsCollection, feedsCollection, remaining } = makeCollections([
    ...Array.from({ length: 12 }, () => ({ feedId: "a", pubDate: daysAgo(400) })),
    { feedId: "a", pubDate: daysAgo(400), postedAt: "2026-01-01T00:00:00.000Z" },
  ]);

  await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(
    remaining().filter((doc) => doc.postedAt).length,
    1,
    "the published item must survive even outside the floor",
  );
});

test("an item whose publishing was reset is pruned like any other", async () => {
  // Resetting sets postedAt to null: the Collection API has no $unset.
  const { itemsCollection, feedsCollection, remaining } = makeCollections([
    ...Array.from({ length: 12 }, () => ({ feedId: "a", pubDate: daysAgo(400) })),
    { feedId: "a", pubDate: daysAgo(401), postedAt: null },
  ]);

  await pruneOldItems(itemsCollection, feedsCollection, 30, 10);

  assert.equal(remaining().length, 10);
  assert.ok(remaining().every((doc) => !("postedAt" in doc)));
});

test("the retention floor is derived from what a sync can store", async () => {
  const { retentionFloor } = await import("../lib/sync.js");

  // Pruning an item the feed still serves only makes the next sync re-insert
  // it. Measured on rmendes before this: 49 items churned every cycle.
  assert.equal(retentionFloor({ minItemsPerFeed: 10, maxItemsPerFeed: 50 }), 50);
  assert.equal(retentionFloor({ minItemsPerFeed: 80, maxItemsPerFeed: 50 }), 80);
  assert.equal(retentionFloor({}), 50);
});
