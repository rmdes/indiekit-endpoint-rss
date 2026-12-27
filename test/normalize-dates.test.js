import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeLegacyFeedDates,
  normalizeLegacyItemDates,
} from "../lib/sync.js";
import { createApplication } from "./support/database.js";

/**
 * A collection
 * @param {string} name - Collection name
 * @param {Array} seed - Seed documents
 * @returns {object} Collection plus a peek at the stored docs
 */
function makeCollection(name, seed) {
  const collection = createApplication({
    [name]: seed.map((doc, index) => ({ _id: `${index + 1}`, ...doc })),
  })
    .getRssDb()
    .collection(name);

  return { collection, docs: () => collection.docs };
}

const makeFeedsCollection = (seed) => makeCollection("rssFeeds", seed);

test("rewrites legacy Date values as ISO strings", async () => {
  const when = new Date("2026-06-01T19:19:51.693Z");
  const { collection, docs } = makeFeedsCollection([{ addedAt: when }]);

  const normalized = await normalizeLegacyFeedDates(collection);

  assert.equal(normalized, 1);
  assert.equal(docs()[0].addedAt, "2026-06-01T19:19:51.693Z");
});

test("leaves ISO strings alone and reports nothing to do", async () => {
  const { collection, docs } = makeFeedsCollection([
    { addedAt: "2026-06-01T19:19:51.693Z" },
  ]);

  const normalized = await normalizeLegacyFeedDates(collection);

  assert.equal(normalized, 0, "must be a no-op once converted");
  assert.equal(docs()[0].addedAt, "2026-06-01T19:19:51.693Z");
});

test("converts only the legacy rows in a mixed collection", async () => {
  // The mixed state is the harmful one: in BSON a Date sorts after every
  // string, so under { addedAt: -1 } the legacy rows outrank newer feeds.
  const { collection, docs } = makeFeedsCollection([
    { addedAt: new Date("2026-01-01T00:00:00.000Z") },
    { addedAt: "2026-08-01T00:00:00.000Z" },
    { addedAt: new Date("2026-02-01T00:00:00.000Z") },
  ]);

  const normalized = await normalizeLegacyFeedDates(collection);

  assert.equal(normalized, 2);
  assert.ok(
    docs().every((doc) => typeof doc.addedAt === "string"),
    "every addedAt must end up a string",
  );
});

test("rewrites the pubDate of every item stored as a Date", async () => {
  // More than one batch, among items already converted and undated ones
  const { collection, docs } = makeCollection("rssItems", [
    { pubDate: "2026-08-01T00:00:00.000Z" },
    { pubDate: null },
    ...Array.from({ length: 250 }, () => ({
      pubDate: new Date("2026-06-01T00:00:00.000Z"),
    })),
  ]);

  assert.equal(await normalizeLegacyItemDates(collection), 250);
  assert.equal(await normalizeLegacyItemDates(collection), 0);
  assert.equal(docs()[1].pubDate, null);
  assert.ok(
    docs().slice(2).every((doc) => doc.pubDate === "2026-06-01T00:00:00.000Z"),
  );
});
