Post to a [Pika](https://pika.page) blog, with photos, tags and drafts.

**Untested.** This one has passed simulated tests, but nobody has tried it on a real account yet. Try a draft first.

**Setting up**

Enter your blog's address and an app token. Make the token in Settings > App tokens on Pika, with the `write`, `publish`, `delete` and `read` permissions.

**Posting**

Titles are optional. Write in Markdown. To add tags, end the post with a line like `#travel #cars`, or pick from the ones you've used. The When button can save a draft.

**Editing and deleting**

Turn on **Show My Posts in the Timeline** to edit or delete from there, or use Edit Latest Post. A new title also changes the post's address.

**Cross-posting to Mastodon (optional)**

Leave both Mastodon boxes as `off` if you don't want this. Otherwise enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Mastodon gets the title, the text, a link and up to 4 photos. Edits and deletions here also reach the Mastodon copy.

**Your keys**

The app token is kept in your keychain and sent only to pika.page. The Mastodon token goes only to your Mastodon server. It's saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional.

This is an unofficial connector. It is not made by Good Enough or The Iconfactory.
