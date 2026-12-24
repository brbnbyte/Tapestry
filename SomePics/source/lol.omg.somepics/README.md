Post photos to [some.pics](https://some.pics) from Tapestry. It adds nothing to your timeline unless you turn on **Show My Pics in the Timeline**.

**Setting up**

Enter your omg.lol address and the API key from your omg.lol account page.

**Posting**

Add up to 10 photos. Each becomes its own pic with its own alt text, and they share the caption and tags. To add tags, end the caption with a line like `#cars #family`, or pick from tags you've used. A hidden pic can be public for a moment while it's being posted.

**How photos get there**

The connector first tries to send a photo straight to some.pics, and reads the first one back to check it. some.pics can damage photos sent this way, so a damaged one is taken down again and may be public for a moment. If no direct way works and you've filled in the Mastodon settings, photos go through your Mastodon server instead: each is uploaded there without being posted, read back, and sent to some.pics. That makes them about 8 megapixels at most. The connector remembers what worked.

**Cross-posting to Mastodon (optional)**

With both Mastodon settings left as `off`, the Mastodon button can have some.pics cross-post with the account connected to omg.lol, one post for each photo. To have this connector do it instead:

Enter your Mastodon server and an access token. On your server, go to Preferences > Development and make an application with the `write:statuses` and `write:media` permissions, then copy its token. Cross-posting is then on for each post, unless you turn it off with the Mastodon button. Up to 4 photos go in one post with your caption and a link. Edits and deletions here also reach the Mastodon copy.

**Editing and deleting**

You can change the caption, alt text, tags and visibility, but not the photo. If something goes wrong after a photo is up, the pic appears in your timeline with a note.

The omg.lol key is sent only to api.omg.lol, and the Mastodon token only to your Mastodon server. The omg.lol key is kept in your keychain. The Mastodon token is saved with the feed's other settings and shows on screen, because Tapestry's hidden password boxes can't be optional. You can cancel it at any time on your Mastodon server.

This is an unofficial connector. It is not made by Neatnik or The Iconfactory.
