# Bear Blog for Tapestry (untested)

Post to a [Bear Blog](https://bearblog.dev), with photos, tags, drafts and scheduling.

**[Download BearBlog.tapestry](https://github.com/brbnbyte/Tapestry/raw/main/BearBlog/BearBlog.tapestry)** (version 4)

> **Untested.** This one has passed simulated tests, but nobody has tried it on a real account yet. Try a draft first. If you do, please [open an issue](https://github.com/brbnbyte/Tapestry/issues) to say how it went.

## What you need

- Tapestry 2.1 or later
- An upgraded Bear Blog and an API key

## Install

1. Download the file above on your iPhone, iPad or Mac.
2. In Tapestry, go to **Settings > Connectors > Add a Connector** and pick the file.
3. Add a new feed with the connector and fill in its settings. Leave anything marked optional as `off` if you don't use it.

To update, download the new version and add it the same way.

## Using it

### Setting up

Enter your Bear Blog name, the part before `.bearblog.dev`, even if you have your own domain. Then enter an API key with read and write access to posts and media, from Settings > API in your dashboard.

### Posting

Every post needs a title. Write in Markdown. Bear Blog shrinks photos to 1200 pixels wide. To add tags, end the post with a line like `#travel #cars`, or pick from the ones you've used. The When button can save a draft or schedule the post.

### Editing and deleting

Turn on **Show My Posts in the Timeline** to edit or delete from there, or use Edit Latest Post. Bear Blog deletes posts for good.

### Cross-posting to Mastodon (optional)

Leave both Mastodon boxes as `off` if you don't want this. Otherwise enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Mastodon gets the title, the text, a link and up to 4 photos. Edits and deletions here also reach the Mastodon copy.

### Your keys

The API key is kept in your keychain and sent only to bearblog.dev. The Mastodon token goes only to your Mastodon server. It's saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional.

This is an unofficial connector. It is not made by Bear Blog or The Iconfactory.

## Source

The code is in [source](source). A `.tapestry` file is a zip of that folder's contents.
