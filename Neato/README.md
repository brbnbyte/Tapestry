# Neato for Tapestry

Post to a [Neato](https://neato.pub) blog, with photos, tags, drafts and scheduling.

**[Download Neato.tapestry](https://github.com/brbnbyte/Tapestry/raw/main/Neato/Neato.tapestry)** (version 15)

## What you need

- Tapestry 2.1 or later
- A Neato site with the Blog Power-Up
- A Neato API key with the **Content** level

## Install

1. Download the file above on your iPhone, iPad or Mac.
2. In Tapestry, go to **Settings > Connectors > Add a Connector** and pick the file.
3. Add a new feed with the connector and fill in its settings. Leave anything marked optional as `off` if you don't use it.

To update, download the new version and add it the same way.

## Using it

Post to your [Neato](https://neato.pub) blog from Tapestry, with photos and alt text, and see your posts in your timeline.

Enter your blog's address and a Neato API key with the **Content** level, made on Neato's API keys page. Your site needs the Blog Power-Up. The key is kept in your keychain and is sent only to neato.pub.

Titles are optional. A post without one gets the date and time as its address.

### Tags

Tap the Tags button to pick from the tags already on your blog. You can also end your post with a line of its own, like `#travel #cars`. That line becomes the post's tags and is left out of the text, and it's the way to add a new tag.

### Description

End your post with a line like `Description: a short summary` to set the post's description.

### Scheduling

Tap the When button to pick a time. Neato holds the post until then. A cross-post goes out about 5 minutes later.

### Editing and deleting

Edit or delete a post from the timeline, or use Edit Latest Post. A deleted post comes off your site and is kept in Neato as a draft. Mastodon copies made with this connector on the same device are changed too.

### Cross-posting to Mastodon (optional)

On your Mastodon server, go to Preferences > Development and make a new application with the `write:statuses` and `write:media` permissions. Copy its access token into **Mastodon Token**, and enter your server's address. Leave both as `off` if you don't want this. Posts made here are left out of Neato's own Fediverse Power-Up, so they aren't shared twice.

The Mastodon token is saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional. You can cancel it at any time on your Mastodon server.

Mastodon gets the title, the text and a link, and up to 4 photos. Anything a post doesn't have is skipped, and long text is cut to fit.

This is an unofficial connector. It is not made by Neatnik or The Iconfactory.

## Source

The code is in [source](source). A `.tapestry` file is a zip of that folder's contents.
