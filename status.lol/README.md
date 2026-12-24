# status.lol for Tapestry

Post to [status.lol](https://status.lol), with an emoji picker.

**[Download status.lol.tapestry](https://github.com/brbnbyte/Tapestry/raw/main/status.lol/status.lol.tapestry)** (version 8)

## What you need

- Tapestry 2.1 or later
- An omg.lol address and its API key

## Install

1. Download the file above on your iPhone, iPad or Mac.
2. In Tapestry, go to **Settings > Connectors > Add a Connector** and pick the file.
3. Add a new feed with the connector and fill in its settings. Leave anything marked optional as `off` if you don't use it.

To update, download the new version and add it the same way.

## Using it

Post to [status.lol](https://status.lol) from Tapestry. It adds nothing to your timeline unless you turn on **Show My Statuses in the Timeline**.

### Choosing the emoji

Start your status with an emoji and it becomes the status emoji. You can also type a colon and a word, like `:coffee`, to search for one, or tap the emoji button to pick a recent or favorite.

### Links

Attach a link and it goes at the end of your status with its title.

### Editing

Use Edit Latest Status, or edit any status from the timeline when your statuses are shown there. omg.lol has no documented way for apps to delete a status, so do that on omg.lol.

### Posting to a Neato blog too (optional)

Enter your Neato blog's address and an API key with the **Content** level. Each status is then also posted to your blog without a title, with a link to it on status.lol. Tap the Neato button to skip one. **Neato Tags** adds tags to those posts.

### Cross-posting to Mastodon (optional)

With both Mastodon settings left as `off`, your omg.lol settings decide whether a status is cross-posted, and the Mastodon button can skip one. To have this connector do it instead, enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` permission, then copy its token. Cross-posting is then on for each status, unless you turn it off with the Mastodon button. The post has your status and a link to it, and edits made here reach it too. It replaces omg.lol's own cross-posting for statuses posted here, so nothing is shared twice.

Settings marked optional start as `off`. Leave them that way if you don't use them.

The omg.lol key is sent only to api.omg.lol, the Neato key only to neato.pub, and the Mastodon token only to your Mastodon server. The omg.lol key is kept in your keychain. The Neato key and Mastodon token are saved with the feed's other settings and show on screen, because Tapestry's hidden password boxes can't be optional. You can cancel either one at any time where you made it.

This is an unofficial connector. It is not made by Neatnik or The Iconfactory. Emoji names come from unicode-emoji-json and emojilib by Mu-An Chiou (MIT License).

## Source

The code is in [source](source). A `.tapestry` file is a zip of that folder's contents.
