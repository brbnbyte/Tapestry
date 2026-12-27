# Tapestry connectors

Unofficial connectors for posting from [Tapestry](https://tapestry.iconfactory.com) by The Iconfactory. Each one has its own page with setup steps.

| Connector | What it does | File |
| --- | --- | --- |
| [Neato](Neato) | Post to a [Neato](https://neato.pub) blog, with photos, tags, drafts and scheduling. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/Neato/Neato.tapestry) |
| [status.lol](status.lol) | Post to [status.lol](https://status.lol), with an emoji picker. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/status.lol/status.lol.tapestry) |
| [Wordwrap](Wordwrap) | Post to your [Wordwrap](https://wordwrap.lol) journal, drafts included. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/Wordwrap/Wordwrap.tapestry) |
| [paste.lol](paste.lol) | Save text to [paste.lol](https://paste.lol) and get a link to share. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/paste.lol/paste.lol.tapestry) |
| [some.pics](SomePics) | Post photos to [some.pics](https://some.pics), with alt text and tags. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/SomePics/SomePics.tapestry) |

Neato, status.lol, Wordwrap and some.pics can also cross-post to Mastodon if you want.

## Untested

These have passed simulated tests, but nobody has tried them on a real account yet. If you do, please [open an issue](https://github.com/brbnbyte/Tapestry/issues) to say how it went.

| Connector | What it does | File |
| --- | --- | --- |
| [Pika](Pika) | Post to a [Pika](https://pika.page) blog, with photos, tags and drafts. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/Pika/Pika.tapestry) |
| [Scribbles](Scribbles) | Post to a [Scribbles](https://scribbles.page) blog, with photos, tags and drafts. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/Scribbles/Scribbles.tapestry) |
| [Pure Blog](PureBlog) | Post to your own [Pure Blog](https://pureblog.org) site, with photos, tags, drafts and scheduling. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/PureBlog/PureBlog.tapestry) |
| [Pagecord](Pagecord) | Post to a [Pagecord](https://pagecord.com) blog, with photos, tags, drafts and scheduling. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/Pagecord/Pagecord.tapestry) |
| [Bear Blog](BearBlog) | Post to a [Bear Blog](https://bearblog.dev), with photos, tags, drafts and scheduling. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/BearBlog/BearBlog.tapestry) |
| [weblog.lol](weblog.lol) | Post to your [weblog.lol](https://weblog.lol) blog on omg.lol, with photos, tags and drafts. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/weblog.lol/weblog.lol.tapestry) |
| [Micro.blog](MicroBlog) | Post to a [Micro.blog](https://micro.blog) blog, with photos, categories, drafts and scheduling. | [Download](https://github.com/brbnbyte/Tapestry/raw/main/MicroBlog/MicroBlog.tapestry) |

They can all cross-post to Mastodon if you want.

## Install

Download a file, then in Tapestry go to **Settings > Connectors > Add a Connector** and pick it. When you add a feed, leave anything marked optional as `off` if you don't use it. They need Tapestry 2.1 or later.

## Privacy

Your keys are entered in Tapestry, never here. Your main key is kept in your keychain. Optional ones, like a Mastodon token, are saved with the feed's other settings. Each key is sent only to the service it belongs to.

## AI disclosure

These connectors were developed with the help of AI, using Claude by Anthropic and open-source models run locally. The full source is in each connector's folder, so you can check what it does before you install it. If something doesn't work right or the vibes are off, please [open an issue](https://github.com/brbnbyte/Tapestry/issues).

## License

[MIT](LICENSE). The status.lol emoji list comes from [unicode-emoji-json](https://github.com/muan/unicode-emoji-json) and [emojilib](https://github.com/muan/emojilib) by Mu-An Chiou, also MIT.

Not made by or affiliated with Neatnik or The Iconfactory.
