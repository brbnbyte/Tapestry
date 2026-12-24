# Wordwrap for Tapestry

Post to your [Wordwrap](https://wordwrap.lol) journal, drafts included.

**[Download Wordwrap.tapestry](https://github.com/brbnbyte/Tapestry/raw/main/Wordwrap/Wordwrap.tapestry)** (version 4)

## What you need

- Tapestry 2.1 or later
- An omg.lol address and its API key

## Install

1. Download the file above on your iPhone, iPad or Mac.
2. In Tapestry, go to **Settings > Connectors > Add a Connector** and pick the file.
3. Add a new feed with the connector and fill in its settings. Leave anything marked optional as `off` if you don't use it.

To update, download the new version and add it the same way.

## Using it

Post to your [Wordwrap](https://wordwrap.lol) journal from Tapestry. It adds nothing to your timeline unless you turn on **Show My Entries in the Timeline**.

### Setting up

Enter your omg.lol address and the API key from your omg.lol account page.

### Writing

Entries are plain text, and spaces and line breaks stay as you typed them. The buttons let you save a draft and turn off replies.

### Cross-posting to Mastodon (optional)

With both Mastodon settings left as `off`, your Wordwrap settings decide, and the Mastodon button can change that for one entry. To have this connector do it instead:

Enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. The post has your text and a link to the entry. It replaces Wordwrap's own cross-posting for entries published here, so nothing is shared twice. Edits and deletions here also reach the Mastodon copy.

### Editing and deleting

Edit Latest Entry opens your newest entry, drafts included. When your entries are shown in the timeline, you can edit or delete any of them there. Deleting is permanent. Turning a published entry back into a draft also deletes its Mastodon copy.

The omg.lol key is sent only to api.omg.lol, and the Mastodon token only to your Mastodon server. The omg.lol key is kept in your keychain. The Mastodon token is saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional. You can cancel it at any time on your Mastodon server.

This is an unofficial connector. It is not made by Neatnik or The Iconfactory.

## Source

The code is in [source](source). A `.tapestry` file is a zip of that folder's contents.
