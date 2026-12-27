Post to your [weblog.lol](https://weblog.lol) blog on omg.lol, with photos, tags and drafts.

**Untested.** This one has passed simulated tests, but nobody has tried it on a real account yet. Try a draft first.

**Setting up**

Enter your omg.lol address and the API key from your omg.lol account page.

**Posting**

Titles are optional. Write in Markdown. weblog.lol doesn't store photos, so they go to your [some.pics](https://some.pics) instead, up to 4 for each post. They have no description there, so some.pics doesn't show them publicly, but anyone with a photo's address can see it. Deleting a post leaves its photos on some.pics. To add tags, end the post with a line like `#travel #cars`, or pick from the ones you've used. The When button can save a draft.

**Editing and deleting**

Turn on **Show My Posts in the Timeline** to edit or delete from there, or use Edit Latest Post. weblog.lol deletes posts for good. Other settings at the top of a post, like a slug, are kept when you edit it here.

**Cross-posting to Mastodon (optional)**

Leave both Mastodon boxes as `off` if you don't want this. Otherwise enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Mastodon gets the title, the text, a link and up to 4 photos. Edits and deletions here also reach the Mastodon copy.

**Your keys**

The API key is kept in your keychain and sent only to api.omg.lol. The Mastodon token goes only to your Mastodon server. It's saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional.

This is an unofficial connector. It is not made by Neatnik or The Iconfactory.
