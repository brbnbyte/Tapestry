# Micro.blog for Tapestry (untested)

Post to a [Micro.blog](https://micro.blog) blog, with photos, categories, drafts and scheduling.

**[Download MicroBlog.tapestry](https://github.com/brbnbyte/Tapestry/raw/main/MicroBlog/MicroBlog.tapestry)** (version 3)

> **Untested.** This one has passed simulated tests, but nobody has tried it on a real account yet. Try a draft first. If you do, please [open an issue](https://github.com/brbnbyte/Tapestry/issues) to say how it went.

## What you need

- Tapestry 2.1 or later
- A Micro.blog blog and an app token

## Install

1. Download the file above on your iPhone, iPad or Mac.
2. In Tapestry, go to **Settings > Connectors > Add a Connector** and pick the file.
3. Add a new feed with the connector and fill in its settings. Leave anything marked optional as `off` if you don't use it.

To update, download the new version and add it the same way.

## Using it

### Setting up

Enter an app token, from your Micro.blog account page. If you have more than one blog, enter the address of the one to post to. Otherwise leave that as `off`, and your default blog is used.

Tapestry's own Micro.blog connector shows your timeline but can't post. This one works next to it.

### Posting

Titles are optional. Write in Markdown. Tags become categories. A post that starts with an @ and a name is a reply on Micro.blog, not a blog post. To add categories, end the post with a line like `#travel #cars`, or pick from the ones you've used. The When button can save a draft or schedule the post.

### Editing and deleting

Turn on **Show My Posts in the Timeline** to edit or delete from there, or use Edit Latest Post.

### Cross-posting to Mastodon (optional)

Leave both Mastodon boxes as `off` if you don't want this. Otherwise enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Mastodon gets the title, the text, a link and up to 4 photos. Edits and deletions here also reach the Mastodon copy. Micro.blog's own cross-posting then skips Mastodon, so nothing is shared twice, and still goes to your other services. With the boxes `off`, your Micro.blog settings decide.

### Your keys

The app token is kept in your keychain and sent only to micro.blog. The Mastodon token goes only to your Mastodon server. It's saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional.

This is an unofficial connector. It is not made by Micro.blog or The Iconfactory.

## Source

The code is in [source](source). A `.tapestry` file is a zip of that folder's contents.
