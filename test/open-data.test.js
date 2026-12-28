import test from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";

import RssEndpoint from "../index.js";
import { dashboardController } from "../lib/controllers/dashboard.js";
import { feedsController } from "../lib/controllers/feeds.js";
import { itemsController } from "../lib/controllers/items.js";
import { openFormatsController } from "../lib/controllers/open-formats.js";
import { statusController } from "../lib/controllers/status.js";
import { resetPublishState } from "../lib/feed-settings.js";
import { runSync } from "../lib/sync.js";
import { call, createApplication } from "./support/database.js";

const feedXml = (...items) => `<rss version="2.0"><channel><title>A blog</title>
<link>https://a.example</link>${items
  .map(
    ([guid, date]) =>
      `<item><guid>${guid}</guid><title>${guid}</title><link>https://a.example/${guid}</link>${date ? `<pubDate>${date}</pubDate>` : ""}<description>Summary</description></item>`,
  )
  .join("")}</channel></rss>`;

/**
 * Answer every feed request with this text
 * @param {object} t - Test context
 * @param {string} text - Feed
 */
const serve = (t, text) =>
  t.mock.method(globalThis, "fetch", async () => new Response(text));

const feed = { _id: "f", url: "https://a.example/feed", title: "A blog", siteUrl: "https://a.example", enabled: true };
const item = (n, more) => ({
  _id: `${n}`,
  feedId: "f",
  feedTitle: "A blog",
  guid: `g${n}`,
  title: `Post ${n}`,
  link: `https://a.example/${n}`,
  description: "Summary",
  pubDate: `2026-12-0${n}T00:00:00.000Z`,
  fetchedAt: "2026-12-10T00:00:00.000Z",
  ...more,
});

test("a sync stores new items once, with text dates and their own ids", async (t) => {
  const db = createApplication({ rssFeeds: [feed] }).getRssDb();
  const today = new Date().toUTCString();
  serve(t, feedXml(["one", today], ["two"], ["one", today]));

  assert.equal((await runSync(db, {})).itemsAdded, 2);
  assert.equal((await runSync(db, {})).itemsAdded, 0);

  const [one, two] = db.collection("rssItems").docs;
  assert.equal(one.pubDate, new Date(today).toISOString());
  assert.equal(two.pubDate, null);
  assert.notEqual(one._id, two._id);
  assert.equal(db.collection("rssFeeds").docs[0].itemCount, 2);
});

test("a sync leaves out what a FreshRSS item does not have", async (t) => {
  const db = createApplication({ rssFeeds: [feed] }).getRssDb();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [{ id: "1", published: 1_780_000_000, origin: { title: "Source" } }] }),
  );

  assert.equal((await runSync(db, {})).itemsAdded, 1);
  assert.deepEqual(db.collection("rssItems").docs[0].origin, { title: "Source" });
});

test("a feed added before 1.3.0 keeps its id and gets no duplicates", async (t) => {
  const _id = new ObjectId();
  const itemId = new ObjectId();
  const pubDate = new Date();
  const application = createApplication({
    rssFeeds: [{ ...feed, _id }],
    rssItems: [item(1, { _id: itemId, feedId: _id, guid: "one", pubDate })],
  });
  const db = application.getRssDb();
  serve(t, feedXml(["one", pubDate.toUTCString()], ["two", pubDate.toUTCString()]));

  assert.equal((await runSync(db, {})).itemsAdded, 1);
  assert.equal(db.collection("rssItems").docs[0].pubDate, pubDate.toISOString());

  const one = await call(itemsController.get, application, { params: { id: String(itemId) } });
  assert.equal(one.body.item.guid, "one");
  const list = await call(itemsController.list, application, { query: { feedId: String(_id) } });
  assert.equal(list.body.pagination.total, 2);
});

test("a feed can be added, and removed with its items", async (t) => {
  const application = createApplication();
  const db = application.getRssDb();
  serve(t, feedXml(["one"]));

  const added = await call(feedsController.add, application, { body: { url: feed.url } });
  assert.equal(added.statusCode, 201);
  await runSync(db, {});
  assert.equal(db.collection("rssItems").docs.length, 1);

  const { id } = added.body.feed;
  await call(feedsController.remove, application, { params: { id } });
  assert.equal(db.collection("rssFeeds").docs.length, 0);
  assert.equal(db.collection("rssItems").docs.length, 0);
  const again = await call(feedsController.remove, application, { params: { id } });
  assert.equal(again.statusCode, 404);
});

test("items are paged, newest first", async () => {
  const application = createApplication({ rssItems: [1, 2, 3, 4, 5].map((n) => item(n)) });
  const { body } = await call(itemsController.list, application, { query: { page: "2", limit: "2" } });

  assert.deepEqual(body.items.map(({ id }) => id), ["3", "2"]);
  assert.deepEqual(body.pagination, { page: 2, limit: 2, total: 5, totalPages: 3, hasNext: true, hasPrev: true });
});

test("clearing the items keeps those already published", async (t) => {
  const application = createApplication({
    rssFeeds: [feed],
    rssItems: [
      item(1),
      item(2, { postedAt: "2026-12-11T00:00:00.000Z", postUrl: "https://me.example/2" }),
      item(3, { postedAt: null, postUrl: "https://me.example/3" }),
    ],
  });
  serve(t, feedXml(["g1"], ["g2"], ["g3"]));

  const { body } = await call(dashboardController.clearResync, application);

  assert.equal(body.itemsCleared, 1);
  assert.equal(body.itemsAdded, 1);
  assert.equal(application.getRssDb().collection("rssItems").docs.length, 3);
});

test("clearing the items does nothing while a sync is running", async (t) => {
  const application = createApplication({ rssFeeds: [feed], rssItems: [item(1)] });
  const db = application.getRssDb();
  let answer;
  t.mock.method(globalThis, "fetch", () => new Promise((resolve) => (answer = resolve)));
  const running = runSync(db, {});
  while (!answer) await new Promise(setImmediate);

  const { statusCode } = await call(dashboardController.clearResync, application);
  assert.equal(statusCode, 409);
  assert.equal(db.collection("rssItems").docs.length, 1);

  answer(new Response(feedXml()));
  await running;
});

test("a refresh starts a sync", async (t) => {
  const application = createApplication({ rssFeeds: [feed] });
  serve(t, feedXml(["one"]));

  const { statusCode, body } = await call(statusController.refresh, application);
  assert.equal(statusCode, 200);
  assert.equal(body.status, "started");
  const items = application.getRssDb().collection("rssItems");
  for (let i = 0; i < 100 && !items.docs.length; i++) await new Promise(setImmediate);
  assert.equal(items.docs.length, 1);
});

test("resetting a feed counts only what was published or refused", async () => {
  const db = createApplication({
    rssFeeds: [feed],
    rssItems: [
      item(1),
      item(2, { postedAt: "2026-12-11T00:00:00.000Z", postUrl: "https://me.example/2" }),
      item(3, { postSkipped: true, postError: "Micropub 400", postAttempts: 1 }),
    ],
  }).getRssDb();

  assert.equal((await resetPublishState(db, "f")).reset, 2);
  const [, two, three] = db.collection("rssItems").docs;
  assert.equal(two.postedAt, null);
  assert.equal(two.postUrl, "https://me.example/2", "so that it is updated, not created");
  assert.equal(three.postSkipped, null);
});

test("feed.json is a JSON Feed of the newest items", async () => {
  const application = createApplication({
    rssFeeds: [feed],
    rssItems: [
      item(1),
      item(2, { title: "Q &amp; A", description: "<b>AT&T</b> said", link: "javascript:alert(1)" }),
      item(3, { sourceTitle: "Source", sourceUrl: "https://s.example", imageUrl: 'https://s.example/"a.png' }),
    ],
  });
  const { headers, body } = await call(openFormatsController.items, application, { query: { limit: "2" } });
  const json = JSON.parse(body);

  assert.equal(headers["content-type"], "application/feed+json");
  assert.equal(json.feed_url, "https://example.com/rssapi/feed.json");
  assert.deepEqual(json.items, [
    {
      id: "3",
      url: "https://a.example/3",
      title: "Post 3",
      content_text: "Summary",
      image: "https://s.example/%22a.png",
      date_published: "2026-12-03T00:00:00.000Z",
      authors: [{ name: "Source", url: "https://s.example/" }],
    },
    {
      id: "2",
      title: "Q & A",
      content_text: "AT&T said",
      date_published: "2026-12-02T00:00:00.000Z",
      authors: [{ name: "A blog", url: "https://a.example/" }],
    },
  ]);
});

const secret = "https://user:pass@rss.example/greader.php/list?f=json&user=me&apiKey=abc";

test("subscriptions.opml lists the enabled feeds, never one with a password", async () => {
  const application = createApplication({
    rssFeeds: [
      { ...feed, title: 'A "blog" & more' },
      { ...feed, _id: "g", enabled: false, url: "https://off.example" },
      { ...feed, _id: "h", url: secret },
    ],
  });
  const { headers, body } = await call(openFormatsController.feeds, application);

  assert.equal(headers["content-type"], "text/x-opml");
  assert.equal(body.match(/<outline /g).length, 1);
  assert.match(body, /text="A &quot;blog&quot; &amp; more" type="rss" xmlUrl="https:\/\/a\.example\/feed"/);
});

test("the public list of feeds does not show passwords", async () => {
  const ordinary = "https://b.example/?feed=rss2&author=me";
  const application = createApplication({
    rssFeeds: [{ ...feed, url: secret }, { ...feed, _id: "g", url: ordinary }],
  });
  const { body } = await call(feedsController.list, application);

  assert.deepEqual(body.feeds.map(({ url }) => url).sort(), [
    ordinary,
    "https://rss.example/greader.php/list?f=json&user=me",
  ]);
});

test("feed.json leaves out the items of a disabled feed", async () => {
  const application = createApplication({
    rssFeeds: [feed, { ...feed, _id: "off", url: "https://off.example/feed", enabled: false }],
    rssItems: [item(1), item(2, { feedId: "off" })],
  });
  const ids = async () =>
    JSON.parse((await call(openFormatsController.items, application)).body).items.map(({ id }) => id);

  assert.deepEqual(await ids(), ["1"]);

  application.getRssDb().collection("rssFeeds").docs[0].enabled = false;
  assert.deepEqual(await ids(), []);
});

test("the open formats answer 503 without a database", async () => {
  const application = { getRssDb: () => undefined };
  assert.equal((await call(openFormatsController.items, application)).statusCode, 503);
  assert.equal((await call(openFormatsController.feeds, application)).statusCode, 503);
});

test("the plug-in syncs when the database is opened after init", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  serve(t, feedXml(["one"]));
  const Indiekit = {
    config: { application: {}, publication: {} },
    addEndpoint() {},
    addCollection() {},
  };
  const endpoint = new RssEndpoint();
  endpoint.init(Indiekit);
  Indiekit.database = createApplication({ rssFeeds: [feed] }).getRssDb();

  t.mock.timers.tick(10_000);
  const items = Indiekit.database.collection("rssItems");
  for (let i = 0; i < 100 && !items.docs.length; i++) await new Promise(setImmediate);
  assert.equal(items.docs.length, 1);
  endpoint.destroy();
});
