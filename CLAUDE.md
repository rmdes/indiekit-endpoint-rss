# CLAUDE.md - indiekit-endpoint-rss

## Package Overview

**Package:** `@rmdes/indiekit-endpoint-rss`
**Version:** see `package.json` (do not duplicate it here — it drifts)
**Type:** Indiekit endpoint plugin
**Purpose:** RSS/Atom/JSON feed aggregator that publishes what it reads as open data, or as posts

This plugin aggregates multiple RSS/Atom/JSON feeds, caches them in the database, and provides an admin dashboard, a public JSON API, a JSON Feed and an OPML list. It supports background sync with configurable intervals, feed management (add/remove/enable/disable), and automatic cleanup of old items.

## Architecture

### Data Flow

```
Background Sync Timer (every N minutes)
    ↓
sync.js (runSync) → Fetch enabled feeds from the database
    ↓
RssClient.fetchFeed() → Parse RSS/Atom/JSON (supports FreshRSS Google Reader API)
    ↓
Transform items → Normalize to common schema
    ↓
Insert the items rssItems does not have (dedup by feedId + guid)
    ↓
Update feed metadata (lastFetchedAt, itemCount, errors)
    ↓
Prune old items (older than retentionDays)
```

### Route Architecture

**Protected Routes** (require authentication, mounted at `/rssapi`):
- `GET /` - Admin dashboard (view feeds, recent items, sync status)
- `POST /sync` - Manual sync trigger (POST + redirect pattern)
- `POST /clear-resync` - Clear all items and re-sync
- `POST /api/feeds` - Add a new feed
- `DELETE /api/feeds/:id` - Remove a feed
- `PATCH /api/feeds/:id` - Toggle feed enabled/disabled
- `POST /api/refresh` - Manual refresh trigger

**Public Routes** (no auth, mounted at `/rssapi`):
- `GET /api/feeds` - List all feeds (read-only JSON)
- `GET /api/items` - Paginated feed items (query: page, limit, feedId, includeContent)
- `GET /api/items/:id` - Get single item by ID
- `GET /api/status` - Sync status and stats
- `GET /feed.json` - Newest items as JSON Feed (query: limit)
- `GET /subscriptions.opml` - Enabled feeds as OPML

## Key Files

### index.js
- Main plugin class `RssEndpoint`
- Registers two routers: `routes` (protected) and `routesPublic` (public), each
  built once per instance and memoized — Indiekit reads both getters twice while
  mounting, so a router built on every read registers every handler twice
- Default mount path: `/rssapi`
- Adds collections `rssFeeds` and `rssItems`, and declares their indexes (Indiekit creates them from 1.0.0-beta.33)
- Stores config in `application.rssConfig` for controller access
- Starts background sync via `startSync()`; `destroy()` calls `stopSync()`, which
  clears both the recurring interval and the 10s initial-sync timeout

### lib/sync.js
Core background sync logic:
- `startSync()` - Initializes recurring sync with interval (default: 15 minutes)
- `runSync()` - Single sync cycle (fetch all enabled feeds, insert new items, publish, prune old data)
- `syncFeed()` - Sync a single feed (fetch, parse, insert new items, update metadata)
- `normalizeLegacyFeedDates()` - Rewrite pre-1.0.17 `addedAt` Date values as ISO strings
- `normalizeLegacyItemDates()` - Rewrite pre-1.3.0 `pubDate` Date values as ISO strings
- `stopSync()` - Clear both the recurring interval and the initial-sync timeout
- `pruneOldItems()` - Delete items older than `retentionDays` (default: 30), except published items and the newest of each feed (`retentionFloor()`: the larger of `minItemsPerFeed` and `maxItemsPerFeed`)
- `processFeedsWithLimit()` - Concurrency-limited feed processing (default: 3 concurrent)

**Sync State:**
- Global `syncState` object tracks: `syncing`, `lastSync`, `lastError`, `feedsProcessed`, `itemsAdded`
- `getSyncState()` returns a snapshot for controllers

### lib/rss-client.js
RSS/Atom/JSON feed parser using `rss-parser`:
- `fetchFeed(url)` - Fetch and parse any feed format
- **Format Detection:**
  - JSON Feed spec (https://jsonfeed.org/)
  - Google Reader API format (FreshRSS, NewsBlur, etc.)
  - RSS 2.0 / Atom (via rss-parser)
- **Normalization:**
  - Extracts: guid, title, link, description, content, author, pubDate, imageUrl, categories, enclosure
  - For FreshRSS: Preserves `origin` object (real source feed) and denormalizes `sourceTitle`/`sourceUrl`
  - Filters out internal FreshRSS categories (state/com.google/*, user/*)
- **Image Extraction:** Supports media:content, enclosures, HTML img tags
- **Date Parsing:** Handles Unix timestamps (FreshRSS `published`), microseconds (`timestampUsec`), ISO strings

### lib/utils.js
Formatting and sanitization utilities:
- `formatItem()` - Convert stored item to API response (strips HTML, truncates description)
- `formatFeed()` - Convert stored feed to API response
- `sanitizeHtml()` - Strip dangerous tags, keep basic formatting (p, a, strong, etc.)
- `stripHtml()` - Remove all HTML tags
- `truncateText()` - Truncate to N chars with ellipsis
- `toISO()` - Convert Date objects to ISO strings (handles old MongoDB data)
- `isValidUrl()` / `normalizeUrl()` - URL validation and normalization
- `publicUrl()` - Feed address without its password or key, for public lists

### lib/open-formats.js
`jsonFeed()` and `opml()`. Links are http(s) only and re-encoded, because feeds are written by other people.

### lib/storage/id.js
`newId()` and `toId()`, see [Database](#database)

### lib/controllers/
**dashboard.js:**
- `get()` - Render admin dashboard with feeds, recent items, sync state
- `sync()` - Trigger manual sync (POST + redirect with flash messages)
- `clearResync()` - Clear the items that were not published as posts, re-sync all feeds

**feeds.js:**
- `list()` - Get all feeds (public)
- `add()` - Add feed (validates URL, fetches metadata, inserts)
- `remove()` - Delete feed and its items
- `toggle()` - Enable/disable feed

**items.js:**
- `list()` - Paginated items (query: page, limit, feedId, includeContent)
- `get()` - Single item by ID

**status.js:**
- `status()` - Sync status, stats (feedsCount, itemsCount, lastSync, nextSync)
- `refresh()` - Trigger manual sync (async, returns immediately)

### locales/en.json
I18n strings for UI (title, labels, errors, success messages)

### views/
Nunjucks templates for admin dashboard (not public-facing)

## Database

Use only Indiekit's Collection API (https://getindiekit.com/api/add-collection), so the plugin works on MongoDB and SQLite, and only the part the MongoDB driver shares, so it also works on 1.0.0-beta.32: no `aggregate`, `skip`, `$nin`, `$regex`, `$inc`, `$unset`, `$setOnInsert`, no `upsert` on an update, no `undefined` or `Date` in a document. `test/support/database.js` throws on all of these.

`_id` is a UUID set by the plugin (`newId()`); documents written before 1.3.0 have an ObjectId. Pass any id from a request through `toId()`.

Indiekit opens the database after `init()`, so `Indiekit.database` is read at each run, never in `init()`.

### Collection: rssFeeds
```javascript
{
  _id: String,
  url: String (unique),          // Feed URL
  title: String,                 // Feed title
  siteUrl: String,               // Site home page URL
  description: String,           // Feed description
  imageUrl: String,              // Feed icon/image
  enabled: Boolean,              // Active/paused
  addedAt: String,               // When feed was added
  lastFetchedAt: String,         // Last sync time
  lastError: String,             // Last fetch error (if any)
  itemCount: Number              // Number of cached items
}
```

**Indexes:**
- `url: 1` (unique)

### Collection: rssItems
```javascript
{
  _id: String,
  feedId: String,                // Reference to rssFeeds._id
  feedTitle: String,             // Denormalized feed title
  guid: String,                  // Item unique ID from feed
  title: String,                 // Item title
  link: String,                  // Item URL
  description: String,           // Summary/snippet
  content: String,               // Full HTML content
  author: String,                // Author name
  pubDate: String,               // Publication date
  imageUrl: String,              // Featured image URL
  categories: [String],          // Tags/categories
  enclosure: {                   // Podcast/media attachment
    url: String,
    type: String,
    length: Number
  },
  fetchedAt: String,             // When item was fetched

  // FreshRSS-specific metadata
  origin: {                      // Real source feed (for aggregators)
    streamId: String,
    title: String,
    htmlUrl: String,
    feedUrl: String
  },
  sourceTitle: String,           // Denormalized origin.title
  sourceUrl: String              // Denormalized origin.htmlUrl
}
```

**Indexes:**
- `feedId: 1, guid: 1` (unique)
- `pubDate: 1`

## Configuration

### Constructor Options (indiekit.config.js)
```javascript
plugins: ["@rmdes/indiekit-endpoint-rss"],
"@rmdes/indiekit-endpoint-rss": {
  maxItemsPerFeed: 50,
},
```
Options and defaults: `defaults` in `index.js`, described in the README.

### Environment Requirements
- A database, via Indiekit
- `SECRET`, which Indiekit also needs, signs the token used to publish posts

### Feed Management
Feeds are managed via admin UI or JSON API:
1. Add feed via `POST /rssapi/api/feeds` with `{ url: "https://..." }`
2. Plugin validates URL, fetches metadata, stores in DB
3. Background sync fetches new items every `syncInterval` ms
4. Old items are pruned after `retentionDays` days, except the newest
   `minItemsPerFeed` items of each feed. Without that floor a feed whose whole
   backlog predates the cutoff is emptied and refetched on every sync.

## Inter-Plugin Relationships

### Dependencies
- **@indiekit/indiekit** - Core plugin API
- **@indiekit/error** - IndiekitError for error handling
- **express** - Routing
- **rss-parser** - RSS/Atom parsing
- **sanitize-html** - HTML sanitization

### Integration Points
- **Navigation:** Adds item to Indiekit sidebar (`navigationItems`)
- **Shortcuts:** Adds shortcut to dashboard (`shortcutItems`)
- **Database:** any Indiekit adapter, via `Indiekit.database`
- **Locales:** Registers `locales/en.json` for i18n

### Usage with Other Plugins
- **Homepage Builder:** RSS items can be displayed as widgets/sections (not yet implemented in this plugin, but possible)
- **Frontend Theme:** Public JSON API (`/rssapi/api/items`) can be consumed by Eleventy templates

## Known Gotchas

### Date Handling
**CRITICAL:** All dates MUST be stored as ISO strings (`new Date().toISOString()`), NOT Date objects:
- `addedAt: new Date().toISOString()` (fixed in 1.0.17)
- `lastFetchedAt: new Date().toISOString()` (correct)
- `fetchedAt: new Date().toISOString()` (correct)

Feeds added before 1.0.17 hold a BSON `Date` in `addedAt`. In BSON a Date sorts
after every string, so a mixed collection buries newly added feeds at the bottom
of `{ addedAt: -1 }`. `normalizeLegacyFeedDates()` runs at the top of every sync
and rewrites them; it is a no-op once converted.

`pubDate` was a BSON `Date` until 1.3.0. `normalizeLegacyItemDates()` rewrites
those too. Dates are compared as text, so an operand must be an ISO string: a
`Date` matches nothing, with no error. `rss-client.js` returns only what any
database can store (`storable()`).

## Publishing feed items as posts

A feed whose document carries a `publish` block creates Indiekit posts from its
items. Absent, the feed behaves exactly as it always did — which is why enabling
this on one feed cannot disturb the others.

```js
publish: {
  enabled: false,
  postType: "note",            // any post type enabled on THIS site
  content: "{{description}}",  // template over the item
  linkProperty: null,          // discovery property, pre-filled from postType
  status: "draft",             // or "published"
  syndicateTo: [],             // explicit target UIDs; empty means silent
  declareSyndication: false,   // true adds syndication: [item.link]
  since: null,                 // ISO watermark, stamped on first enable
}
```

- `lib/jf2-builder.js` — pure: item + publish config to JF2 properties
- `lib/publisher.js` — token minting, the Micropub POST, the bounded-retry loop,
  and `resolvePublishContext`
- The publish stage runs inside `runSync`, after insertion and before the prune

Design and implementation notes:
`documentation-central/plans/2026-09-05-rss-to-micropub-design.md`

### Rules that are load-bearing

Each of these was a real defect caught in review. Breaking one fails silently.

1. **The post type is never sent.** `getPostType()` derives it from which
   properties are present, so `publish.postType` only selects which discovery
   property to set.
2. **A note carries no `name`.** `post-type-discovery.js` ends with
   `if (content && properties.name) return "article"`. A name reclassifies the post.
3. **The wire format is mf2, not JF2.** `action.js` routes every JSON body through
   `mf2ToJf2`, so `postToMicropub` converts with `jf2ToMf2` first — and passes a
   shallow copy, because `jf2ToMf2` deletes `type` from the object it is given.
4. **Feed values are untrusted.** `rss-client.js` stores raw feed markup;
   `formatItem`'s sanitizing is on the API read path only. Every placeholder except
   `{{link}}` goes through `stripHtml`, and `{{content}}` through `sanitizeHtml`,
   which keeps `language-*` classes so Prism can still highlight code blocks.
5. **`postedAt` is only ever an ISO string on success.** Null means
   "not published": `resetPublishState` sets it, because the Collection API has
   no `$unset`.
6. **A published item is never pruned.** A feed that re-serves an old item would
   otherwise publish it a second time months later. `clearResync` keeps it too.
7. **The watermark is the backlog guard.** `publish.since` is stamped once, on first
   enable. Undated items are matched on `fetchedAt` instead, since a bare
   `$gt` on a null `pubDate` would exclude them forever.
8. **Background sync has no request**, so `resolvePublishContext` resolves a relative
   `micropubEndpoint` against localhost — the same loopback `start.sh` uses for the
   syndication poller. It returns `null` rather than throwing, because it runs
   before `runSync`'s try block.

### FreshRSS Integration
When fetching from FreshRSS (Google Reader API format):
- Use `?f=json` or `?f=greader` in feed URL
- Plugin preserves `origin` object (real source feed) and denormalizes `sourceTitle`/`sourceUrl`
- Internal FreshRSS categories are filtered out
- Author field prefers actual author, NOT origin title (to avoid "Feed Title" as author)

### Sync State Management
- `syncState` is a global singleton (NOT per-instance)
- Multiple sync requests are blocked if `syncing: true`
- Flash messages use Indiekit's native notification banner (consumeFlashMessage helper)

### Duplicate Handling
- `syncFeed()` reads the guids a feed already has, and inserts only the others
- If GUID is missing, plugin generates one from `feedUrl#timestamp`

### Pagination
- Default page size: 20 items
- Max page size: 100 items
- Page numbers start at 1 (not 0)

### Content Sanitization
- `formatItem()` sanitizes HTML by default
- Use `includeContent: true` query param to get full content
- Descriptions are auto-truncated to 200 chars (configurable)

## API Endpoints Summary

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/` | Yes | Admin dashboard |
| POST | `/sync` | Yes | Manual sync trigger |
| POST | `/clear-resync` | Yes | Clear items and re-sync |
| POST | `/api/feeds` | Yes | Add feed |
| DELETE | `/api/feeds/:id` | Yes | Remove feed |
| PATCH | `/api/feeds/:id` | Yes | Toggle enabled |
| POST | `/api/refresh` | Yes | Manual refresh |
| GET | `/api/feeds` | No | List feeds (JSON) |
| GET | `/api/items` | No | List items (JSON, paginated) |
| GET | `/api/items/:id` | No | Get item (JSON) |
| GET | `/api/status` | No | Sync status (JSON) |
| GET | `/feed.json` | No | Newest items (JSON Feed) |
| GET | `/subscriptions.opml` | No | Enabled feeds (OPML) |

## Dependencies

```json
{
  "@indiekit/error": "^1.0.0-beta.25",
  "express": "^5.0.0",
  "rss-parser": "^3.13.0",
  "sanitize-html": "^2.13.0"
}
```

## Development Notes

### Testing
`npm test`. For anything touching the database, also run it on Indiekit with MongoDB and with SQLite.

### Error Handling
- Feed fetch errors are logged but don't crash sync
- Failed feeds have `lastError` stored in DB
- Sync continues even if some feeds fail
- HTTP errors use `IndiekitError.fromFetch()`

### Performance Considerations
- Background sync runs every 15 minutes by default
- Concurrency limited to 3 feeds at a time
- Items older than 30 days are auto-pruned

### Future Enhancements
- Homepage widget integration
- Category filtering
- Full-text search
- Favorite/bookmark items
- Read/unread status
