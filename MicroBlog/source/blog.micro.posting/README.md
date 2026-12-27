Post to a [Micro.blog](https://micro.blog) blog, with photos, categories, drafts and scheduling.

**Untested.** This one has passed simulated tests, but nobody has tried it on a real account yet. Try a draft first.

**Setting up**

Enter an app token, from your Micro.blog account page. If you have more than one blog, enter the address of the one to post to. Otherwise leave that as `off`, and your default blog is used.

Tapestry's own Micro.blog connector shows your timeline but can't post. This one works next to it.

**Posting**

Titles are optional. Write in Markdown. Tags become categories. A post that starts with an @ and a name is a reply on Micro.blog, not a blog post. To add categories, end the post with a line like `#travel #cars`, or pick from the ones you've used. The When button can save a draft or schedule the post.

**Editing and deleting**

Turn on **Show My Posts in the Timeline** to edit or delete from there, or use Edit Latest Post.

**Cross-posting to Mastodon (optional)**

Leave both Mastodon boxes as `off` if you don't want this. Otherwise enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Mastodon gets the title, the text, a link and up to 4 photos. Edits and deletions here also reach the Mastodon copy. Micro.blog's own cross-posting then skips Mastodon, so nothing is shared twice, and still goes to your other services. With the boxes `off`, your Micro.blog settings decide.

**Your keys**

The app token is kept in your keychain and sent only to micro.blog. The Mastodon token goes only to your Mastodon server. It's saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional.

This is an unofficial connector. It is not made by Micro.blog or The Iconfactory.
