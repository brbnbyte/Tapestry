# Pure Blog for Tapestry (untested)

Post to your own [Pure Blog](https://pureblog.org) site, with photos, tags, drafts and scheduling.

**[Download PureBlog.tapestry](https://github.com/brbnbyte/Tapestry/raw/main/PureBlog/PureBlog.tapestry)** (version 4)

> **Untested.** This one has passed simulated tests, but nobody has tried it on a real account yet. Try a draft first. If you do, please [open an issue](https://github.com/brbnbyte/Tapestry/issues) to say how it went.

## What you need

- Tapestry 2.1 or later
- A Pure Blog site with its API turned on, and an API token

## Install

1. Download the file above on your iPhone, iPad or Mac.
2. In Tapestry, go to **Settings > Connectors > Add a Connector** and pick the file.
3. Add a new feed with the connector and fill in its settings. Leave anything marked optional as `off` if you don't use it.

To update, download the new version and add it the same way.

## Using it

### Setting up

Enter your site's address and an API token. Make the token in the user settings of your Pure Blog admin.

### Posting

Every post needs a title. Write in Markdown. Photos are made smaller than 2 MB, because many web servers don't take more. To add tags, end the post with a line like `#travel #cars`, or pick from the ones you've used. The When button can save a draft or schedule the post.

### Editing and deleting

Turn on **Show My Posts in the Timeline** to edit or delete from there, or use Edit Latest Post.

### Cross-posting to Mastodon (optional)

Leave both Mastodon boxes as `off` if you don't want this. Otherwise enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Mastodon gets the title, the text, a link and up to 4 photos. Edits and deletions here also reach the Mastodon copy.

### Your keys

The API token is kept in your keychain and sent only to your own site. The Mastodon token goes only to your Mastodon server. It's saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional.

This is an unofficial connector. It is not made by Pure Blog or The Iconfactory.

## Source

The code is in [source](source). A `.tapestry` file is a zip of that folder's contents.
