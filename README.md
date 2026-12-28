# @rmdes/indiekit-endpoint-rss

RSS feed reader endpoint for Indiekit. It follows feeds, keeps their latest items, and publishes them as open data. It can also create a post on your site from each new item.

The plug-in collects and publishes. It does not add a page to your website: your theme does that, whatever it is built with. See [Show it on your website](#show-it-on-your-website).

The feeds and their items are public. Do not add a private feed, such as a paid subscription with a personal address. A password or key given as a parameter, as FreshRSS does, is not shown, but one inside the path cannot be recognised.

## Features

- **Multi-Feed Aggregation** - Subscribe to unlimited RSS/Atom/JSON feeds
- **Background Sync** - Automatic updates every 15 minutes (configurable)
- **Open Data** - Latest items as JSON Feed and your feeds as OPML, for a website made with any tool
- **Posts from Feeds** - Create a bookmark, note or article from each new item
- **Admin Dashboard** - Add/remove feeds, view recent items, trigger manual sync
- **Public JSON API** - Read-only endpoints for frontend display
- **Feed Management** - Enable/disable feeds, view sync status and errors
- **Automatic Cleanup** - Prunes items older than 30 days (configurable)
- **Format Support** - RSS 2.0, Atom, JSON Feed, Google Reader API (FreshRSS)
- **Concurrency Control** - Fetches 3 feeds in parallel to avoid overwhelming servers
- **HTML Sanitization** - Strips dangerous tags, keeps basic formatting

## Installation

```bash
npm install @rmdes/indiekit-endpoint-rss
```

## Configuration

Add to your `indiekit.config.js`:

```javascript
export default {
  plugins: ["@rmdes/indiekit-endpoint-rss"],
  "@rmdes/indiekit-endpoint-rss": {
    maxItemsPerFeed: 20,
  },
};
```

| Option | Type | Description |
| :--- | :--- | :--- |
| `mountPath` | `string` | Path to the plug-in. _Optional_, defaults to `/rssapi`. |
| `syncInterval` | `number` | Milliseconds between updates. _Optional_, defaults to `900000` (15 minutes). |
| `maxItemsPerFeed` | `number` | How many items to read from each feed. _Optional_, defaults to `50`. |
| `fetchTimeout` | `number` | Milliseconds to wait for a feed to answer. _Optional_, defaults to `10000`. |
| `maxConcurrentFetches` | `number` | How many feeds to read at once. _Optional_, defaults to `3`. |
| `retentionDays` | `number` | Days to keep an item. _Optional_, defaults to `30`. |
| `minItemsPerFeed` | `number` | Newest items of each feed to keep whatever their age. Never less than `maxItemsPerFeed`. _Optional_, defaults to `10`. |
| `maxPostsPerCycle` | `number` | How many posts to create from each feed at each update. _Optional_, defaults to `10`. |
| `postIntervalMs` | `number` | Milliseconds to wait between two posts. _Optional_, defaults to `5000`. |

## Usage

### Admin Dashboard

Navigate to `/rssapi` (or your configured `mountPath`) to access the admin dashboard.

**Features:**
- View all subscribed feeds
- Add new feeds by URL
- Enable/disable feeds
- Remove feeds
- View recent items
- Manual sync trigger
- Clear cache and re-sync (items published as posts are kept)
- Create posts from a feed, under **Feed settings**

### Adding Feeds

**Via Admin UI:**
1. Go to `/rssapi`
2. Enter feed URL in the "Add Feed" form
3. Click "Add Feed"

**Via API:**
```bash
curl -X POST https://yoursite.com/rssapi/api/feeds \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -d '{"url": "https://example.com/feed.xml"}'
```

## Data

| Address | Format |
| :--- | :--- |
| `/rssapi/feed.json` | Latest items as [JSON Feed](https://jsonfeed.org). The site an item comes from is its author. `?limit=` sets how many, 50 by default and at most 200. |
| `/rssapi/subscriptions.opml` | Enabled feeds as [OPML](https://opml.org), which feed readers import. A feed whose address has a password is left out. |

The [JSON API](#api-reference) has more detail, and pages.

## Show it on your website

Read `feed.json` when your site builds, and rebuild it on a schedule: a new item in a feed you follow does not trigger a build the way your own do. Replace `https://indiekit.example` with the address of your Indiekit server.

### Eleventy

`_data/news.js`:

```js
export default async function () {
  const response = await fetch("https://indiekit.example/rssapi/feed.json");
  if (!response.ok) throw new Error(`News: ${response.status}`);
  return response.json();
}
```

`news.njk`, in your content directory:

```njk
---
title: News
permalink: /news/
---
<ul>
{% for post in news.items %}
  <li>
    <a href="{{ post.url }}">{{ post.title }}</a>, {{ post.authors[0].name }}
    <p>{{ post.content_text }}</p>
  </li>
{% endfor %}
</ul>
```

### Hugo

`content/news.md`:

```md
---
title: News
layout: news
---
```

`layouts/_default/news.html`:

```go-html-template
{{ define "main" }}
{{ $url := "https://indiekit.example/rssapi/feed.json" }}
{{ with try (resources.GetRemote $url) }}
  {{ with .Err }}
    {{ errorf "News: %s" . }}
  {{ else with .Value }}
    {{ $feed := . | transform.Unmarshal (dict "format" "json") }}
    <ul>
    {{ range $feed.items }}
      <li>
        <a href="{{ .url }}">{{ .title }}</a>, {{ (index .authors 0).name }}
        <p>{{ .content_text }}</p>
      </li>
    {{ end }}
    </ul>
  {{ else }}
    {{ errorf "News: nothing at %s" $url }}
  {{ end }}
{{ end }}
{{ end }}
```

Hugo keeps what it downloads: build with `--ignoreCache`, or set `maxAge` for `getresource` under [caches](https://gohugo.io/configuration/caches/).

Hugo does not read from `localhost` or a private address by default. To try this with Indiekit on your own machine, allow its address:

```sh
HUGO_SECURITY_HTTP_URLS='^http://localhost:3000/' hugo --ignoreCache
```

### Jekyll

Jekyll cannot read an address itself. Download the file before each build:

```sh
curl -fsS https://indiekit.example/rssapi/feed.json -o _data/news.json
```

`news.html`:

```liquid
---
title: News
permalink: /news/
---
<ul>
{% for post in site.data.news.items %}
  <li>
    <a href="{{ post.url }}">{{ post.title | escape }}</a>, {{ post.authors[0].name | escape }}
    <p>{{ post.content_text | escape }}</p>
  </li>
{% endfor %}
</ul>
```

## Supported Feed Formats

- **RSS 2.0** - Standard blog feeds
- **Atom** - GitHub releases, podcasts, etc.
- **JSON Feed** - jsonfeed.org spec (v1.0, v1.1)
- **Google Reader API** - FreshRSS, NewsBlur, Miniflux (use `?f=json` or `?f=greader`)

## FreshRSS Integration

This plugin has special support for FreshRSS (and other Google Reader API compatible aggregators):

1. Get your FreshRSS API feed URL (Settings → Authentication → API feed URL)
2. Add `?f=json` or `?f=greader` to the URL
3. Add the URL to Indiekit RSS endpoint

**Example:**
```
https://freshrss.example.com/api/greader.php/reader/api/0/stream/contents/reading-list?f=json&n=50&user=admin&apiKey=YOUR_API_KEY
```

**Features:**
- Preserves original feed source (via `origin` object)
- Filters out internal FreshRSS categories
- Extracts images from media content
- Handles FreshRSS timestamps (Unix seconds, microseconds)

## API Reference

### GET /api/feeds

List all feeds. A password or key in the address of a feed is not shown.

**Response:**
```json
{
  "feeds": [
    {
      "id": "507f1f77bcf86cd799439011",
      "url": "https://example.com/feed.xml",
      "title": "Example Blog",
      "siteUrl": "https://example.com",
      "description": "A blog about things",
      "imageUrl": "https://example.com/icon.png",
      "enabled": true,
      "addedAt": "2025-02-01T12:00:00.000Z",
      "lastFetchedAt": "2025-02-13T14:30:00.000Z",
      "lastError": null,
      "itemCount": 42
    }
  ],
  "total": 1
}
```

### GET /api/items

List feed items with pagination.

**Query Parameters:**
- `page` (number, default: 1) - Page number
- `limit` (number, default: 20, max: 100) - Items per page
- `feedId` (string, optional) - Filter by feed ID
- `includeContent` (boolean, default: false) - Include full HTML content

**Response:**
```json
{
  "items": [
    {
      "id": "507f1f77bcf86cd799439012",
      "feedId": "507f1f77bcf86cd799439011",
      "feedTitle": "Example Blog",
      "guid": "https://example.com/post-1",
      "title": "Hello World",
      "link": "https://example.com/post-1",
      "description": "A short summary...",
      "author": "John Doe",
      "pubDate": "2025-02-13T12:00:00.000Z",
      "imageUrl": "https://example.com/image.jpg",
      "categories": ["tech", "web"],
      "fetchedAt": "2025-02-13T14:30:00.000Z",
      "sourceTitle": "Original Feed Title",
      "sourceUrl": "https://original-source.com"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 100,
    "totalPages": 5,
    "hasNext": true,
    "hasPrev": false
  }
}
```

### GET /api/items/:id

Get a single item by ID.

**Response:**
```json
{
  "item": {
    "id": "507f1f77bcf86cd799439012",
    "feedId": "507f1f77bcf86cd799439011",
    "feedTitle": "Example Blog",
    "title": "Hello World",
    "link": "https://example.com/post-1",
    "description": "A short summary...",
    "content": "<p>Full sanitized HTML content...</p>",
    "author": "John Doe",
    "pubDate": "2025-02-13T12:00:00.000Z",
    "imageUrl": "https://example.com/image.jpg",
    "categories": ["tech", "web"],
    "enclosure": {
      "url": "https://example.com/podcast.mp3",
      "type": "audio/mpeg",
      "length": 12345678
    },
    "fetchedAt": "2025-02-13T14:30:00.000Z"
  }
}
```

### GET /api/status

Get sync status and statistics.

**Response:**
```json
{
  "status": "idle",
  "lastSync": "2025-02-13T14:30:00.000Z",
  "nextSync": "2025-02-13T14:45:00.000Z",
  "lastError": null,
  "stats": {
    "feedsCount": 5,
    "enabledFeedsCount": 4,
    "itemsCount": 200,
    "lastFeedsProcessed": 4,
    "lastItemsAdded": 12
  },
  "config": {
    "syncInterval": 900000,
    "maxItemsPerFeed": 50
  }
}
```

## Requirements

- **Indiekit** >= 1.0.0-beta.25
- **Database:** any [database adapter](https://getindiekit.com/api/add-collection) Indiekit offers
- **Node.js** >= 22.1

## License

MIT

## Author

Ricardo Mendes - https://rmendes.net

## Repository

https://github.com/rmdes/indiekit-endpoint-rss
