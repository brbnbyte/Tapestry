// pub.neato
//
// Posts to a Neato blog with the Neato API (https://neato.pub/api) and reads its Atom feed.

const API = "https://neato.pub/api";
const CONFIG_LIFETIME = 24 * 60 * 60 * 1000;
const MAX_PHOTOS = 10;
const TIMELINE_POSTS = 20;
const MAX_COPIES = 200;
const MAX_PHOTO_BYTES = 10000000;
const MAX_PHOTO_PIXELS = 4096;
const LIVE_TIMEOUT = 20000;
const TAGS_TIMEOUT = 4000;
const MAX_TAG_CHOICES = 100;
const MAX_SUGGESTIONS = 20;
const SAME_POST_WINDOW = 5 * 60 * 1000;
const PENDING_LIFETIME = 20 * 60 * 60 * 1000;   // Mastodon deletes unused uploads after about a day

// ---- Tapestry interface ----

async function verify() {
	const config = await getConfig(true, true);
	await checkMastodon();
	const feed = await fetchFeed(config, false).catch(() => null) ?? {};

	const host = hostOf(config.siteUrl);
	const name = textOf(feed.title) || config.name || host;
	const icon = await findIcon(config.siteUrl);

	return {
		displayName: name,
		icon: icon,
		baseUrl: originOf(config.siteUrl),
		accountIdentity: Identity.create(name, host, icon)
	};
}

async function load() {
	if (typeof show_posts != "undefined" && show_posts == "off") {
		return [];
	}
	const config = await getConfig(false);
	const results = await loadFeed(config) ?? await loadPages(config);
	for (const item of results) {
		item.actions.add("editPost");
		item.actions.add("deletePost");
	}
	addPendingNotes(results);
	return [...replacedPosts(results), ...results];
}

// Null when the blog has no feed.
async function loadFeed(config) {
	const feed = await fetchFeed(config, true);
	if (feed == null) {
		return feedIsMissing ? null : [];
	}

	const author = authorFor(config, textOf(feed.title));
	const results = [];
	for (const entry of asArray(feed.entry)) {
		const url = entryUrl(entry, config.feedUrl);
		const date = new Date(entry.published ?? entry.updated);
		if (url == null || isNaN(date.getTime())) {
			continue;
		}
		const item = Item.createWithUriDate(url, date);
		const title = textOf(entry.title);
		if (title) {
			item.title = title;
		}
		item.body = entryBody(entry);
		item.author = author;
		results.push(item);
	}
	return results;
}

// Without a feed, read the newest posts with the API. Only new and changed ones are fetched.
async function loadPages(config) {
	const now = Date.now() / 1000;
	const pages = (await listPages(config)).filter(page => isLive(page) && page.created <= now).slice(0, TIMELINE_POSTS);
	const seen = JSON.parse(getItem("seen") ?? "{}");
	const wanted = pages.filter(page => seen[page.page] != page.changed);

	const results = [];
	for (let i = 0; i < wanted.length; i += 5) {
		const group = await Promise.all(wanted.slice(i, i + 5).map(page => getPage(config, page.page).catch(() => null)));
		for (const page of group.filter(page => page != null)) {
			const item = Item.createWithUriDate(originOf(config.siteUrl) + page.address, new Date(page.created * 1000));
			if (page.front_matter?.title) {
				item.title = String(page.front_matter.title);
			}
			item.body = markdownHtml(page.body ?? "");
			item.author = authorFor(config);
			item.metadata = { page: page.page };
			results.push(item);
			seen[page.page] = wanted.find(other => other.page == page.page)?.changed ?? page.changed;
		}
	}
	const kept = {};
	for (const page of pages) {
		if (seen[page.page] != null) {
			kept[page.page] = seen[page.page];
		}
	}
	setItem("seen", JSON.stringify(kept));
	return results;
}

function authorFor(config, name) {
	const author = Identity.createWithName(name || config.name || hostOf(config.siteUrl));
	author.uri = config.siteUrl;
	return author;
}

async function performAction(actionId, target, actionValue) {
	if (actionId == "newPost") {
		return await newDraft();
	}
	else if (actionId == "send") {
		return await sendDraft(target);
	}
	else if (actionId == "retryMastodon") {
		return await retryMastodon(target);
	}
	else if (actionId == "editPost") {
		const config = await getConfig(false);
		return await editDraft(config, await findPage(config, target), target.uri);
	}
	else if (actionId == "editLatest") {
		const config = await getConfig(false);
		const latest = (await listPages(config)).find(page => isLive(page) && page.created <= Date.now() / 1000);
		if (!latest) {
			throw userError("There aren't any posts to edit yet.");
		}
		const page = await getPage(config, latest.page);
		return await editDraft(config, page, originOf(config.siteUrl) + page.address);
	}
	else if (actionId == "saveEdit") {
		return await saveEdit(target);
	}
	else if (actionId == "deletePost") {
		return await deletePost(target);
	}
	throw new Error(`actionId "${actionId}" not implemented`);
}

// Called by the composer as each photo is picked. Alt text can still change after this, so it's sent with the post.
async function uploadAttachment(file, attachedAs) {
	const uploaded = await uploadPhoto(file);
	return UploadedAsset.create(uploaded.file, { url: uploaded.url });
}

// ---- Composing ----

async function newDraft() {
	const config = await getConfig(false);
	const tags = await refreshTags(config);

	const draft = Draft.create();
	draft.header = "New post on " + hostOf(config.siteUrl);
	draft.rules = composerRules(MAX_PHOTOS);
	draft.rules.attributes = [
		{
			name: "status",
			label: "When",
			defaultValue: "published",
			icon: "globe",
			choices: [
				{ value: "published", label: "Now", description: "Publish it right away", icon: "globe" },
				{ value: "draft", label: "Draft", description: "Save it in Neato without publishing", icon: "doc" },
				...scheduleChoices(new Date(), config.timezone)
			]
		}
	];
	if (tags.length > 0) {
		draft.rules.attributes.push(tagsAttribute(tags, []));
	}
	if (mastodonSettings()) {
		draft.metadata = { idempotencyKey: crypto.randomUUID() };
		draft.rules.fields.contentWarning = CONTENT_WARNING;
		draft.rules.attributes.push({
			name: "mastodon",
			label: "Mastodon",
			description: `Cross-post with up to ${config.mastodon?.photos ?? 4} photos. Drafts aren't cross-posted.`,
			defaultValue: "public",
			icon: "megaphone",
			choices: [
				{ value: "public", label: "Public", description: "Cross-post for anyone", icon: "megaphone" },
				{ value: "unlisted", label: "Quiet public", description: "Cross-post, but keep it out of search and trends", icon: "moon" },
				{ value: "private", label: "Followers", description: "Cross-post to your followers only", icon: "lock" },
				{ value: "off", label: "Blog only", description: "Don't cross-post", icon: "nosign" }
			]
		});
	}
	draft.actions.add("send");
	return draft;
}

const CONTENT_WARNING = { availability: "optional", placeholder: "Content warning on Mastodon" };

function composerRules(maxPhotos) {
	return {
		fields: {
			title: { availability: "always", placeholder: "Title (optional)" },
			body: { availability: "always", placeholder: "Write your post. You can end with lines like #travel #cars, or Description: a short summary" }
		},
		suggestions: ["#"],
		attachments: {
			slots: { photos: [ { allow: ["image"], max: maxPhotos } ] },
			combinations: [ ["photos"] ]
		},
		media: {
			upload: "eager",
			supportsAltText: ["image"],
			preferredFormats: { image: ["jpeg", "png"] }
		}
	};
}

function tagsAttribute(tags, selected) {
	const choices = tags.slice(0, MAX_TAG_CHOICES).map(tag => {
		const choice = { value: tag.name, label: tag.name };
		if (tag.count > 0) {
			choice.description = postCount(tag.count);
		}
		return choice;
	});
	for (const name of selected) {
		if (!choices.some(choice => choice.value == name)) {
			choices.unshift({ value: name, label: name });
		}
	}
	return {
		name: "tags",
		label: "Tags",
		type: "multiple",
		description: "Pick any that fit. For a new tag, end your post with a line like #travel #cars.",
		defaultValue: selected.join(","),
		icon: "tag",
		choices: choices
	};
}

async function sendDraft(draft) {
	const config = await getConfig(false);
	const title = (draft.title ?? "").trim();
	const typed = splitEnding((draft.body ?? "").trim());
	const body = typed.body;
	const tags = chosenTags(draft.attributeValues?.tags ?? "", typed.tags);
	const warning = (draft.contentWarning ?? "").trim();
	const isDraft = draft.attributeValues?.status == "draft";
	const scheduled = scheduledTime(draft.attributeValues?.status, config.timezone);
	const photos = await collectPhotos(draft);
	if (!title && !body && photos.length == 0) {
		throw userError("Write something or add a photo first.");
	}

	const page = {
		type: "blog.post",
		title: title,
		body: composeBody(body, photos),
		draft: isDraft,
		publish: !isDraft
	};
	const matter = {};
	if (tags.length > 0) {
		matter.tags = tags;
	}
	if (typed.description) {
		matter.description = typed.description;
	}
	if (scheduled) {
		const local = localTime(scheduled, config.timezone);
		matter.created = `${local.date} ${local.time}`;   // Neato holds a post until then
	}
	if (warning && isDraft) {
		matter.content_warning = warning;   // for Neato's own sharing, if it's published from there later
	}
	if (mastodonSettings() && !isDraft) {
		// This connector does the sharing, or was told not to, so keep Neato's Fediverse Power-Up out of it.
		matter.fediverse = false;
	}
	if (Object.keys(matter).length > 0) {
		page.front_matter = matter;
	}

	// Send Mastodon its photos before anything is published, so a problem there can stop the post cleanly.
	const visibility = draft.attributeValues?.mastodon ?? "off";
	let toot = null;
	if (mastodonSettings() && visibility != "off" && !isDraft) {
		const limits = config.mastodon ?? DEFAULT_LIMITS;
		const sent = photos.slice(0, limits.photos);
		toot = {
			key: draft.metadata?.idempotencyKey ?? crypto.randomUUID(),
			visibility: visibility,
			warning: warning,
			media: []
		};
		if (scheduled) {
			toot.at = scheduled.getTime() + 5 * 60 * 1000;   // after the blog post is live, and Mastodon's own minimum
		}
		for (const photo of sent) {
			toot.media.push({ id: await uploadToMastodon(photo, limits), url: photo.url });
		}
	}

	const created = title ? await createPage(config, page) : await createUntitled(config, page);
	rememberTags(tags);
	if (isDraft) {
		return;
	}
	const postUrl = originOf(config.siteUrl) + created.page.address;

	// The blog post is public now. An error from here on would keep the composer open and invite a second blog post,
	// so a Mastodon problem becomes a note on the item, with an action to try again.
	let problem = null;
	if (toot) {
		toot.text = mastodonText({ title: title, body: body, url: postUrl }, limitsWith(config, warning));
		// Without photos, Mastodon makes a preview from a link, so the page has to be there first.
		const needsPage = !scheduled && toot.media.length == 0 && toot.text.includes(postUrl);
		if (created.unpublished || (needsPage && !await waitUntilLive(config, created.line))) {
			problem = "Neato couldn't publish your site. Check it there, then try again here.";
		}
		else {
			problem = await tryMastodon(toot, postUrl);
		}
		if (problem) {
			savePending(postUrl, { toot: toot, problem: problem, savedAt: Date.now() });
		}
	}

	rememberPost(postUrl);

	const item = postItem(config, postUrl, new Date(), title, body, photos, created.page.page);
	if (problem) {
		addNote(item, problem);
	}
	else if (created.unpublished) {
		item.annotations = [Annotation.createWithText("Saved in Neato, but not published. Open Neato and publish your site.")];
	}
	else if (scheduled) {
		item.annotations = [Annotation.createWithText(`Scheduled for ${friendlyTime(localTime(scheduled, config.timezone))}`)];
	}
	return [item];
}

function postItem(config, url, date, title, body, photos, page) {
	const item = Item.createWithUriDate(url, date);
	if (title) {
		item.title = title;
	}
	item.body = markdownHtml(composeBody(body, photos));
	item.author = authorFor(config);
	item.metadata = { page: page };
	item.actions.add("editPost");
	item.actions.add("deletePost");
	return item;
}

async function collectPhotos(draft) {
	const photos = [];
	for (const attachment of (draft.attachments ?? []).filter(a => a.kind == "media")) {
		const url = attachment.metadata?.url ?? (await uploadPhoto(attachment.file)).url;
		photos.push({ url: url, alt: (attachment.text ?? "").trim(), file: attachment.file });
	}
	return photos;
}

function composeBody(body, photos) {
	const images = photos.map(photo => `![${markdownAlt(photo.alt)}](${markdownUrl(photo.url)})`);
	return [body, ...images].filter(part => part).join("\n\n");
}

// ---- Editing and deleting ----

async function listPages(config) {
	return (await neato(fetch(`${API}/sites/${config.siteId}/pages?type=blog.post`, { headers: authHeaders() }))).pages ?? [];
}

function isLive(page) {
	return page.status == "live" || page.status == "edited";
}

function pageUrl(config, id) {
	return `${API}/sites/${config.siteId}/pages/${id.split("/").map(encodeURIComponent).join("/")}`;
}

async function getPage(config, id) {
	return (await neato(fetch(pageUrl(config, id), { headers: authHeaders() }))).page;
}

// Items from the feed don't know which file they came from, so look for the address.
async function findPage(config, item) {
	let id = item.metadata?.page;
	if (!id) {
		id = (await listPages(config)).find(page => pathOf(originOf(config.siteUrl) + (page.address ?? "")) == pathOf(item.uri))?.page;
	}
	if (!id) {
		throw userError("Couldn't find this post in Neato. It may have been moved or deleted.");
	}
	return await getPage(config, id);
}

async function editDraft(config, page, uri) {
	const matter = page.front_matter ?? {};
	const title = matter.title == null ? "" : String(matter.title);
	const description = matter.description == null ? "" : String(matter.description).replace(/\s+/g, " ").trim();
	const tags = tagList(matter.tags);
	const { body, photos } = splitPhotos((page.body ?? "").trim());
	const copy = readCopies()[uri];

	const draft = Draft.create();
	draft.header = "Edit post";
	draft.title = title;
	draft.body = [body, description ? `Description: ${description}` : ""].filter(part => part).join("\n\n");
	draft.attachments = photos.map(photo => {
		const attachment = MediaAttachment.createWithUrl(photo.url);
		attachment.mediaType = "image";
		attachment.text = photo.alt;
		attachment.metadata = { url: photo.url };
		return attachment;
	});
	draft.rules = composerRules(Math.max(MAX_PHOTOS, photos.length));
	draft.rules.attributes = [];
	const known = await refreshTags(config);
	if (known.length > 0 || tags.length > 0) {
		draft.rules.attributes.push(tagsAttribute(known, tags));
		draft.attributeValues = { tags: tags.join(",") };
	}
	if (copy && !copy.at && mastodonSettings()) {
		draft.contentWarning = copy.warning ?? "";
		draft.rules.fields.contentWarning = CONTENT_WARNING;
	}
	draft.metadata = {
		page: page.page,
		hash: page.hash ?? "",
		uri: uri,
		date: new Date((page.created ?? Date.now() / 1000) * 1000).toISOString(),
		original: JSON.stringify({ title: title, body: composeBody(body, photos), tags: tags, description: description })
	};
	draft.actions.add("saveEdit");
	return draft;
}

function tagList(tags) {
	return (Array.isArray(tags) ? tags : String(tags ?? "").split(",")).map(tag => String(tag).trim()).filter(tag => tag);
}

// Photos at the end of a post become attachments again, but only those that would be written back exactly the same.
function splitPhotos(text) {
	const lines = text.split("\n");
	const photos = [];
	while (lines.length > 0) {
		const line = lines.at(-1).trim();
		const match = line.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/);
		if (line && !(match && markdownAlt(match[1]) == match[1] && markdownUrl(match[2]) == match[2])) {
			break;
		}
		if (match) {
			photos.unshift({ alt: match[1], url: match[2] });
		}
		lines.pop();
	}
	return { body: lines.join("\n").trimEnd(), photos: photos };
}

async function saveEdit(draft) {
	const config = await getConfig(false);
	const { page, hash, uri, date } = draft.metadata;
	const original = JSON.parse(draft.metadata.original);

	const title = (draft.title ?? "").trim();
	const typed = splitEnding((draft.body ?? "").trim());
	const picked = draft.attributeValues?.tags ?? original.tags.join(",");
	const tags = chosenTags(picked, typed.tags, original.tags);
	const warning = (draft.contentWarning ?? "").trim();
	const photos = await collectPhotos(draft);
	const body = composeBody(typed.body, photos);
	if (!title && !body) {
		throw userError("Write something or add a photo first.");
	}

	const matter = {};
	const changes = {};
	if (title != original.title) {
		if (title) {
			changes.title = title;
		}
		else {
			matter.title = null;
		}
	}
	if (body != original.body) {
		changes.body = body;
	}
	if (JSON.stringify(tags) != JSON.stringify(original.tags)) {
		matter.tags = tags.length > 0 ? tags : null;
	}
	if (typed.description != original.description) {
		matter.description = typed.description || null;
	}
	if (Object.keys(matter).length > 0) {
		changes.front_matter = matter;
	}
	if (Object.keys(changes).length > 0) {
		if (hash) {
			changes.hash = hash;
		}
		await changePage(config, page, { ...changes, publish: true });
		rememberTags(tags);
	}

	const item = postItem(config, uri, new Date(date), title, typed.body, photos, page);
	const problem = await editCopy(config, uri, title, typed.body, warning, photos);
	if (problem) {
		item.annotations = [Annotation.createWithText(`Your blog is updated, but the Mastodon copy isn't: ${problem}`)];
	}
	return [item];
}

async function changePage(config, id, changes) {
	let response;
	try {
		response = await fetch.patch(pageUrl(config, id), { headers: authHeaders(), json: changes }).response();
	}
	catch (error) {
		console.log(`change failed: ${error}`);
		throw userError("Lost the connection to Neato. Check the post on your blog before trying again.");
	}
	return readAnswer(response, await readJson(response));
}

// Does what Neato does for other apps: the post comes off the site and is kept as a draft, with the date it was deleted.
async function deletePost(item) {
	const config = await getConfig(false);
	const page = await findPage(config, item);
	const copies = readCopies();
	const copy = copies[item.uri];
	if (copy && mastodonSettings()) {
		const problem = await deleteCopy(copy);
		if (problem) {
			throw userError(`Nothing was deleted from your blog. The Mastodon copy couldn't be removed: ${problem}`);
		}
		delete copies[item.uri];
		setItem("copies", JSON.stringify(copies));
	}
	const now = localTime(new Date(), config.timezone);
	await changePage(config, page.page, { draft: true, front_matter: { deleted: `${now.date} ${now.time}` }, publish: true });
	savePending(item.uri, null);
	return Item.delete(item.uri);
}

// ---- Scheduling ----

// Times on the site's own clock. "in:" counts from when the post is sent.
function scheduleChoices(now, timezone) {
	const today = localTime(now, timezone);
	const choices = [
		{ value: "in:60", label: "In 1 hour" },
		{ value: "in:180", label: "In 3 hours" }
	];
	const times = [["08:00:00", "8 AM"], ["12:00:00", "noon"], ["20:00:00", "8 PM"]];
	for (const [time, name] of times) {
		if (time.slice(0, 2) - today.time.slice(0, 2) >= 2) {
			choices.push({ value: `at:${today.date} ${time}`, label: `Today at ${name}` });
		}
	}
	for (const [time, name] of times) {
		choices.push({ value: `at:${addDays(today.date, 1)} ${time}`, label: `Tomorrow at ${name}` });
	}
	for (let days = 2; days <= 6; days++) {
		const date = addDays(today.date, days);
		choices.push({ value: `at:${date} 08:00:00`, label: `${weekday(date)} at 8 AM` });
	}
	return choices.map(choice => ({ ...choice, icon: "clock" }));
}

function addDays(date, days) {
	return new Date(Date.parse(`${date}T12:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function weekday(date) {
	return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(`${date}T12:00:00Z`).getUTCDay()];
}

// Null to publish now, which includes a time that went by while the composer was open.
function scheduledTime(value, timezone) {
	let time = null;
	if (value?.startsWith("in:")) {
		time = Date.now() + Number(value.slice(3)) * 60 * 1000;
	}
	else if (value?.startsWith("at:")) {
		const wanted = Date.parse(value.slice(3).replace(" ", "T") + "Z");
		time = wanted;
		for (let i = 0; i < 2; i++) {
			const shown = localTime(new Date(time), timezone);
			time += wanted - Date.parse(`${shown.date}T${shown.time}Z`);
		}
	}
	return time != null && time > Date.now() + 60 * 1000 ? new Date(time) : null;
}

function friendlyTime(local) {
	const hour = Number(local.time.slice(0, 2));
	return `${weekday(local.date)} at ${hour % 12 || 12}:${local.time.slice(3, 5)} ${hour < 12 ? "AM" : "PM"}`;
}

async function uploadPhoto(file) {
	const config = await getConfig(false);
	const fitted = await imageTransform(file, ["jpeg", "png"], { maxBytes: MAX_PHOTO_BYTES, maxPixels: MAX_PHOTO_PIXELS });
	const extension = fitted.mimeType == "image/png" ? "png" : "jpg";

	const answer = await neato(fetch.post(`${API}/sites/${config.siteId}/media`, {
		headers: authHeaders(),
		multipart: [ { name: "file", file: fitted, filename: `photo.${extension}` } ]
	}));
	if (!answer.media?.url) {
		throw userError("The photo uploaded, but Neato didn't say where it is.");
	}
	return { file: fitted, url: answer.media.url };
}

// Makes the page. When the answer gets lost, look for the page before reporting a failure, because trying again
// would post it twice.
async function createPage(config, page) {
	const startedAt = Date.now();
	let failure;
	try {
		const response = await fetch.post(`${API}/sites/${config.siteId}/pages`, { headers: authHeaders(), json: page }).response();
		const json = await readJson(response);
		if (response.status < 500 && json != null) {
			const answer = readAnswer(response, json);   // a clear yes or no
			setItem("lastPage", answer.page.page);
			return answer;
		}
		failure = userError(`Neato had a problem (${response.status}), and your post wasn't saved. Try again in a bit.`);
	}
	catch (error) {
		if (error.userMessage) {
			throw error;
		}
		console.log(`post failed: ${error}`);
		failure = userError("Couldn't reach Neato, and your post wasn't saved. Try again.");
	}

	let pages;
	try {
		await sleep(1500);
		pages = await listPages(config);
	}
	catch (error) {
		throw userError("Lost the connection to Neato. Check your blog before trying again, in case it was posted.");
	}
	const lastPage = getItem("lastPage");
	const match = pages.find(other => other.page != lastPage
		&& (other.title ?? "").trim() == page.title
		&& other.created * 1000 > startedAt - SAME_POST_WINDOW);
	if (match) {
		setItem("lastPage", match.page);
		return { page: match, line: null };
	}
	throw failure;
}

// The API's way of making a page insists on a title, but Neato itself doesn't. So an untitled post is saved as a file,
// named for the date and time, and then the site is published.
async function createUntitled(config, page) {
	const now = localTime(new Date(), config.timezone);
	const name = `${now.date}-${now.time.replaceAll(":", "")}`;
	const id = [config.folder, `${name}.md`].filter(part => part).join("/");

	const matter = ["type: post"];
	for (const [key, value] of Object.entries({ created: `${now.date} ${now.time}`, ...page.front_matter })) {
		matter.push(`${key}: ${JSON.stringify(value)}`);   // JSON is valid YAML
	}
	if (page.draft) {
		matter.push("status: draft");
	}
	const content = `---\n${matter.join("\n")}\n---\n\n${page.body}\n`;

	const base = `${API}/sites/${config.siteId}`;
	let failure = null;
	try {
		const fileUrl = `${base}/files/content/${id.split("/").map(encodeURIComponent).join("/")}`;
		const response = await fetch.put(fileUrl, { headers: authHeaders(), json: { content: content } }).response();
		const json = await readJson(response);
		if (response.status < 500 && json != null) {
			readAnswer(response, json);   // a clear yes or no
		}
		else {
			failure = userError(`Neato had a problem (${response.status}), and your post wasn't saved. Try again in a bit.`);
		}
	}
	catch (error) {
		if (error.userMessage) {
			throw error;
		}
		console.log(`save failed: ${error}`);
		failure = userError("Couldn't reach Neato, and your post wasn't saved. Try again.");
	}

	// Ask for the page to learn its address, and to find out whether it was saved if the answer got lost.
	let address = `/${[config.folder, name].filter(part => part).join("/")}/`;
	try {
		const response = await fetch(pageUrl(config, id), { headers: authHeaders() }).response();
		if (response.status == 404 && failure) {
			throw failure;
		}
		address = readAnswer(response, await readJson(response)).page?.address ?? address;
	}
	catch (error) {
		if (failure) {
			throw error === failure ? failure : userError("Lost the connection to Neato. Check your blog before trying again, in case it was saved.");
		}
		console.log(`couldn't read the page back: ${error}`);
	}

	const created = { page: { page: id, address: address }, line: null };
	if (!page.draft) {
		created.line = await publish(config);
		created.unpublished = created.line == null;
	}
	return created;
}

// The post is saved by now, so trouble here is reported as a note and never as a failed post.
async function publish(config) {
	for (const wait of [0, 1000, 3000]) {
		await sleep(wait);
		try {
			const answer = await neato(fetch.post(`${API}/sites/${config.siteId}/builds`, { headers: authHeaders(), json: { publish: true } }));
			return answer.line ?? {};
		}
		catch (error) {
			console.log(`couldn't publish: ${error}`);
		}
	}
	return null;
}

// The date and time on the site's own clock, the way Neato writes them.
function localTime(date, timezone) {
	const options = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };
	let formatter;
	try {
		formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: timezone });
	}
	catch (error) {
		formatter = new Intl.DateTimeFormat("en-US", options);
	}
	const parts = {};
	for (const part of formatter.formatToParts(date)) {
		parts[part.type] = part.value;
	}
	return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

// False only when Neato says that publishing failed. A slow line isn't a reason to hold up the cross-post.
async function waitUntilLive(config, line) {
	const deadline = Date.now() + LIVE_TIMEOUT;
	let status = line?.status;
	while (line?.line != null && Date.now() < deadline) {
		if (status == "success") {
			return true;
		}
		if (status == "failed" || status == "canceled") {
			return false;
		}
		await sleep(2000);
		try {
			status = (await neato(fetch(`${API}/sites/${config.siteId}/line/${line.line}`, { headers: authHeaders() }))).line?.status;
		}
		catch (error) {
			console.log(`couldn't check the line: ${error}`);
		}
	}
	return true;
}

// ---- Tags ----

// Tags and a description are typed on lines of their own at the end of the post. Hashtags inside a sentence belong to
// the sentence.
function splitEnding(text) {
	const lines = text.split("\n");
	const tags = [];
	let description = "";
	while (lines.length > 0) {
		const line = lines.at(-1).trim();
		const summary = line.match(/^description:\s*(\S.*)$/i);
		if (summary && !description) {
			description = summary[1];
			lines.pop();
			continue;
		}
		const words = line.split(/[\s,]+/).filter(word => word);
		if (words.length > 0 && !words.every(word => /^#[\p{L}\p{N}\p{M}_-]+$/u.test(word) && /\p{L}/u.test(word))) {
			break;
		}
		tags.unshift(...words.map(word => word.slice(1)));
		lines.pop();
	}
	return { body: lines.join("\n").trim(), tags: tags, description: description };
}

// The picked and typed tags, once each, spelled the way the blog already spells them.
function chosenTags(picked, typed, existing = []) {
	const known = [...existing.map(name => ({ name: name })), ...savedTags()];
	const result = [];
	for (const name of [...picked.split(",").map(tag => tag.trim()), ...typed]) {
		const spelled = known.find(tag => tagKey(tag.name) == tagKey(name))?.name ?? name;
		if (spelled && !result.some(tag => tagKey(tag) == tagKey(spelled))) {
			result.push(spelled);
		}
	}
	return result;
}

function tagKey(name) {
	return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

// "Kitchen Utensils" is #KitchenUtensils
function hashtag(name) {
	const words = name.split(/[^\p{L}\p{N}\p{M}_]+/u).filter(word => word);
	return "#" + (words.length > 1 ? words.map(word => word[0].toUpperCase() + word.slice(1)).join("") : words.join(""));
}

function postCount(count) {
	return count == 1 ? "1 post" : `${count} posts`;
}

function savedTags() {
	try {
		const tags = JSON.parse(getItem("tags") ?? "[]");
		return Array.isArray(tags) ? tags : [];
	}
	catch (error) {
		return [];
	}
}

// New tags aren't on the blog's tag page until it publishes, so keep them here too.
function rememberTags(names) {
	const tags = savedTags();
	for (const name of names) {
		if (!tags.some(tag => tagKey(tag.name) == tagKey(name))) {
			tags.push({ name: name, count: 0, mine: true });
		}
	}
	setItem("tags", JSON.stringify(tags));
}

// The API doesn't list tags, so read them from the blog's own tag page. Slow or missing, the saved ones will do.
async function refreshTags(config) {
	const saved = savedTags();
	try {
		const slow = {};
		const found = await Promise.race([ readTagPage(config), sleep(TAGS_TIMEOUT).then(() => slow) ]);
		if (found !== slow && found.length > 0) {
			const added = saved.filter(tag => tag.mine && !found.some(other => tagKey(other.name) == tagKey(tag.name)));
			const tags = [...found.sort((a, b) => b.count - a.count), ...added];
			setItem("tags", JSON.stringify(tags));
			return tags;
		}
	}
	catch (error) {
		console.log(`couldn't read the tag page: ${error}`);
	}
	return saved;
}

async function readTagPage(config) {
	let folder = "tags";
	try {
		folder = (await neato(fetch(`${API}/sites/${config.siteId}/power-ups/tags`, { headers: authHeaders() }))).power_up?.settings?.folder || folder;
	}
	catch (error) {
		console.log(`couldn't read the Tags settings: ${error}`);
	}
	const folders = [...new Set(["tags", folder.replace(/^\/+|\/+$/g, "")])];
	for (const page of folders) {
		const response = await fetch(`${originOf(config.siteUrl)}/${page}/`).response();
		const tags = response.ok ? tagLinks(await response.text(), [...folders, "tag"]) : [];
		if (tags.length > 0) {
			return tags;
		}
	}
	return [];
}

// Links like <a href="/tag/travel/">#travel <span>73</span></a>
function tagLinks(html, folders) {
	const tags = [];
	const content = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
	for (const match of content.matchAll(/<a\b((?:"[^"<]*"|'[^'<]*'|[^'"<>])*)>((?:(?!<a\b)[\s\S])*?)<\/a>\s*(?:<span[^>]*>\s*\(?(\d+)\)?\s*<\/span>)?/gi)) {
		const href = match[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
		const path = (href?.[1] ?? href?.[2] ?? href?.[3] ?? "").replace(/^https?:\/\/[^\/]+/i, "");
		const parts = path.split(/[?#]/)[0].split("/").filter(part => part);
		if (!folders.includes(parts.slice(0, -1).join("/"))) {
			continue;
		}
		const text = unescapeHtml(match[2].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
		const inside = match[2].match(/<[^>]+>\s*\(?(\d+)\)?\s*<\/[^>]+>\s*$/);
		const count = Number(inside?.[1] ?? match[3] ?? 0);
		const name = (inside ? text.replace(/\s*\(?\d+\)?$/, "") : text).replace(/^#\s*/, "").replaceAll(",", " ").trim();
		if (name && !tags.some(tag => tagKey(tag.name) == tagKey(name))) {
			tags.push({ name: name, count: count });
		}
	}
	return tags;
}

function unescapeHtml(text) {
	const names = { lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", amp: "&" };
	return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, decimal, hex, name) => {
		if (name) {
			return names[name.toLowerCase()] ?? all;
		}
		const code = decimal ? Number(decimal) : parseInt(hex, 16);
		return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : all;
	});
}

// Autocomplete while typing a tag.
async function suggest(match) {
	const query = tagKey(match);
	if (match[0] != "#" || (query == "" && match.length > 1)) {
		return [];
	}
	const tags = savedTags().map(tag => ({ ...tag, key: tagKey(tag.name) }));
	const matches = [ ...tags.filter(tag => tag.key.startsWith(query)), ...tags.filter(tag => !tag.key.startsWith(query) && tag.key.includes(query)) ];
	const rows = [];
	for (const tag of matches) {
		const value = hashtag(tag.name);
		if (value.length > 1 && !rows.some(row => row.value == value)) {
			rows.push(tag.count > 0 ? { value: value, description: postCount(tag.count) } : { value: value });
		}
	}
	return rows.slice(0, MAX_SUGGESTIONS);
}

// ---- Mastodon ----

const DEFAULT_LIMITS = { characters: 500, urlCharacters: 23, photos: 4, altCharacters: 1500 };

// Null when cross-posting isn't set up. Feeds made with an older version of this connector don't have the inputs yet.
function mastodonSettings() {
	const server = setting(typeof mastodon_server == "undefined" ? null : mastodon_server);
	const key = setting(typeof mastodon_token == "undefined" ? null : mastodon_token);
	if (!server || !key) {
		return null;
	}
	const host = server.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/^.*@/, "").toLowerCase();
	return { url: `https://${host}`, host: host, headers: { "Authorization": `Bearer ${key}` } };
}

async function checkMastodon() {
	const server = setting(typeof mastodon_server == "undefined" ? null : mastodon_server);
	const key = setting(typeof mastodon_token == "undefined" ? null : mastodon_token);
	if (!server && !key) {
		return;
	}
	if (!server || !key) {
		throw userError("To cross-post, enter both your Mastodon server and its access token. Set both to off if you don't want that.");
	}

	const mastodon = mastodonSettings();
	let response;
	try {
		response = await fetch(`${mastodon.url}/api/v1/accounts/verify_credentials`, { headers: mastodon.headers }).response();
	}
	catch (error) {
		throw userError(`Couldn't reach ${mastodon.host}. Check the Mastodon Server setting.`);
	}
	if (response.status == 401) {
		throw userError(`${mastodon.host} didn't accept the Mastodon token.`);
	}
	// 403 means the token can't read the profile, which is fine: posting needs only the write permissions.
	if (!response.ok && response.status != 403) {
		throw userError(`${mastodon.host} doesn't look like a Mastodon server (${response.status}).`);
	}
}

async function mastodonLimits() {
	const mastodon = mastodonSettings();
	if (!mastodon) {
		return null;
	}
	try {
		const configuration = (await fetch(`${mastodon.url}/api/v2/instance`).json()).configuration;
		return {
			characters: configuration?.statuses?.max_characters ?? DEFAULT_LIMITS.characters,
			urlCharacters: configuration?.statuses?.characters_reserved_per_url ?? DEFAULT_LIMITS.urlCharacters,
			photos: configuration?.statuses?.max_media_attachments ?? DEFAULT_LIMITS.photos,
			altCharacters: configuration?.media_attachments?.description_limit ?? DEFAULT_LIMITS.altCharacters
		};
	}
	catch (error) {
		console.log(`using Mastodon's usual limits: ${error}`);
		return DEFAULT_LIMITS;
	}
}

async function uploadToMastodon(photo, limits, consequence = "Nothing was posted.") {
	const mastodon = mastodonSettings();
	const parts = [ { name: "file", file: photo.file, filename: photo.file.mimeType == "image/png" ? "photo.png" : "photo.jpg" } ];
	if (photo.alt) {
		parts.push({ name: "description", value: shorten(photo.alt, limits.altCharacters) });
	}
	try {
		const response = await fetch.post(`${mastodon.url}/api/v2/media`, { headers: mastodon.headers, multipart: parts }).response();
		if (!response.ok) {
			throw userError(await mastodonProblem(response));
		}
		const media = await response.json();
		if (response.status == 202) {
			await poll(async () => {
				const check = await fetch(`${mastodon.url}/api/v1/media/${media.id}`, { headers: mastodon.headers }).response();
				if (!check.ok) {
					throw userError(await mastodonProblem(check));
				}
				return check.status == 200;
			}, { timeout: 60000 });
		}
		return media.id;
	}
	catch (error) {
		throw userError(`${consequence} Mastodon couldn't take a photo: ${error.userMessage ?? "the connection failed."}`);
	}
}

// Returns null when it's posted, or what went wrong. The key makes Mastodon ignore repeats, so trying again is safe.
async function tryMastodon(toot, postUrl) {
	const mastodon = mastodonSettings();
	if (!mastodon) {
		return "Cross-posting is turned off.";
	}
	let problem = null;
	for (const wait of [0, 1000, 3000]) {
		await sleep(wait);
		try {
			const json = { status: toot.text, visibility: toot.visibility };
			if (toot.media.length > 0) {
				json.media_ids = toot.media.map(media => media.id);
			}
			if (toot.warning) {
				json.spoiler_text = toot.warning;
				json.sensitive = true;
			}
			const later = toot.at && toot.at > Date.now() + 5.5 * 60 * 1000;
			if (later) {
				json.scheduled_at = new Date(toot.at).toISOString();
			}
			const response = await fetch.post(`${mastodon.url}/api/v1/statuses`, {
				headers: { ...mastodon.headers, "Idempotency-Key": toot.key },
				json: json
			}).response();
			if (response.ok) {
				const posted = await response.json().catch(() => null);
				if (posted?.id) {
					saveCopy(postUrl, { id: posted.id, media: toot.media, warning: toot.warning, ...(later ? { at: toot.at } : {}) });
				}
				return null;
			}
			problem = await mastodonProblem(response);
			if (response.status < 500) {
				return problem;   // asking again won't change the answer
			}
		}
		catch (error) {
			console.log(`cross-post failed: ${error}`);
			problem = "The connection failed.";
		}
	}
	return problem;
}

async function mastodonProblem(response) {
	if (response.status == 401) {
		return "The token wasn't accepted.";
	}
	if (response.status == 403) {
		return "The token needs the write:statuses and write:media permissions.";
	}
	try {
		const detail = (await response.json()).error;
		if (typeof detail == "string" && detail) {
			return detail;
		}
	}
	catch (error) {
		console.log(`no JSON in Mastodon error: ${error}`);
	}
	return `The server had a problem (${response.status}).`;
}

// The title, the text and a link, each skipped when it's missing. Text that doesn't fit is cut first, then the title.
function mastodonText(post, limits) {
	const link = `🔗 ${post.url}`;
	const size = value => countCharacters(value, limits.urlCharacters);
	const gap = 2;
	const room = limits.characters - size(link) - gap;

	const title = shorten(post.title, room, limits.urlCharacters);
	const text = plainMarkdown(post.body);
	const left = room - (title ? size(title) + gap : 0);
	const fitted = left >= 10 || size(text) <= left ? shorten(text, left, limits.urlCharacters) : "";
	return [title, fitted, link].filter(part => part).join("\n\n");
}

const WEB_ADDRESS = /https?:\/\/[^\s<>()]+/g;

function countCharacters(text, urlCharacters) {
	return [...text.replace(WEB_ADDRESS, "x".repeat(urlCharacters))].length;
}

function shorten(text, limit, urlCharacters = null) {
	const count = value => urlCharacters == null ? [...value].length : countCharacters(value, urlCharacters);
	if (count(text) <= limit) {
		return text;
	}
	// Cut between words, unless that throws away most of the room. Then cut inside the long word.
	const fits = value => count(value + "…") <= limit;
	let result = "";
	for (const piece of text.match(/\s*\S+/g) ?? []) {
		if (fits(result + piece)) {
			result += piece;
			continue;
		}
		if (count(result) < limit / 2) {
			const segments = new Intl.Segmenter("en", { granularity: "grapheme" }).segment(piece.slice(0, limit * 4));
			for (const { segment } of segments) {
				if (!fits(result + segment)) {
					break;
				}
				result += segment;
			}
		}
		break;
	}
	return result.trimEnd() + "…";
}

// Mastodon shows Markdown marks as typed, so take out the common ones. Code and web addresses are left alone.
function plainMarkdown(text) {
	const kept = [];
	const keep = value => `\uE000${kept.push(value) - 1}\uE001`;
	return text
		.replace(/^```[^\n]*\n([\s\S]*?)\n?^```[ \t]*$/gm, (_, code) => keep(code))
		.replace(/`([^`\n]+)`/g, (_, code) => keep(code))
		.replace(/\\([\\`*_{}\[\]()#+.!>~-])/g, (_, mark) => keep(mark))
		.replace(/!\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "")
		.replace(/\[([^\]]+)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g, (_, label, url) => label == url ? keep(url) : `${label} (${keep(url)})`)
		.replace(/<(https?:\/\/[^>\s]+)>/g, (_, url) => keep(url))
		.replace(WEB_ADDRESS, url => keep(url))
		.replace(/^#{1,6}[ \t]+/gm, "")
		.replace(/(\*\*|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
		.replace(/(^|[^\p{L}\p{N}_])__(?=\S)(.*?\S)__(?![\p{L}\p{N}_])/gu, "$1$2")
		.replace(/(^|[^\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu, "$1$2")
		.replace(/(^|[^\p{L}\p{N}_@\/])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])/gu, "$1$2")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/\uE000(\d+)\uE001/g, (_, index) => kept[index] ?? "")
		.trim();
}

function limitsWith(config, warning) {
	const limits = config.mastodon ?? DEFAULT_LIMITS;
	return { ...limits, characters: Math.max(100, limits.characters - [...warning].length) };
}

// Which Mastodon post goes with which blog post, so that edits and deletions reach both.
function readCopies() {
	return JSON.parse(getItem("copies") ?? "{}");
}

function saveCopy(url, copy) {
	const others = Object.entries(readCopies()).filter(([key]) => key != url);
	setItem("copies", JSON.stringify(Object.fromEntries([...others, [url, copy]].slice(-MAX_COPIES))));
}

// Returns null when there's nothing to do or it worked, or what went wrong.
async function editCopy(config, uri, title, body, warning, photos) {
	const mastodon = mastodonSettings();
	const copy = readCopies()[uri];
	if (!copy || !mastodon) {
		return null;
	}
	if (copy.at) {
		return copy.at > Date.now() ? "it's already scheduled with the old text." : "it was scheduled, so it has to be edited on Mastodon.";
	}
	const limits = config.mastodon ?? DEFAULT_LIMITS;
	try {
		const media = [];
		for (const photo of photos.slice(0, limits.photos)) {
			const known = copy.media.find(other => other.url == photo.url);
			if (known) {
				media.push(known);
			}
			else if (photo.file) {
				media.push({ id: await uploadToMastodon(photo, limits, "That's not updated yet."), url: photo.url });
			}
		}
		const json = {
			status: mastodonText({ title: title, body: body, url: uri }, limitsWith(config, warning)),
			media_ids: media.map(item => item.id),
			spoiler_text: warning,
			sensitive: warning != ""
		};
		const described = media.map(item => ({ id: item.id, description: shorten(photos.find(photo => photo.url == item.url).alt, limits.altCharacters) }));
		if (described.length > 0) {
			json.media_attributes = described;
		}
		const response = await fetch.put(`${mastodon.url}/api/v1/statuses/${copy.id}`, { headers: mastodon.headers, json: json }).response();
		if (!response.ok) {
			return response.status == 404 ? "it isn't there anymore." : await mastodonProblem(response);
		}
		saveCopy(uri, { ...copy, media: media, warning: warning });
		return null;
	}
	catch (error) {
		return error.userMessage ?? "the connection failed.";
	}
}

async function deleteCopy(copy) {
	const mastodon = mastodonSettings();
	if (copy.at && copy.at <= Date.now()) {
		return null;   // it went out under an id that Mastodon doesn't tell us
	}
	const kind = copy.at ? "scheduled_statuses" : "statuses";
	try {
		const response = await fetch.delete(`${mastodon.url}/api/v1/${kind}/${copy.id}`, { headers: mastodon.headers }).response();
		return response.ok || response.status == 404 ? null : await mastodonProblem(response);
	}
	catch (error) {
		return "the connection failed.";
	}
}

function readPending() {
	const pending = JSON.parse(getItem("pending") ?? "{}");
	for (const url of Object.keys(pending)) {
		if (Date.now() - pending[url].savedAt > PENDING_LIFETIME) {
			delete pending[url];
		}
	}
	return pending;
}

function savePending(url, entry) {
	const pending = readPending();
	if (entry) {
		pending[url] = entry;
	}
	else {
		delete pending[url];
	}
	setItem("pending", JSON.stringify(pending));
}

function pendingFor(url, pending) {
	return Object.keys(pending).find(key => key == url) ?? Object.keys(pending).find(key => pathOf(key) == pathOf(url));
}

function addNote(item, problem) {
	const note = Annotation.createWithText(`Not on Mastodon yet: ${problem}`);
	item.annotations = [note];
	item.actions.add("retryMastodon");
}

function addPendingNotes(items) {
	const pending = readPending();
	for (const item of items) {
		const key = pendingFor(item.uri, pending);
		if (key) {
			addNote(item, pending[key].problem);
		}
	}
}

async function retryMastodon(item) {
	const pending = readPending();
	const key = pendingFor(item.uri, pending);
	if (!key) {
		throw userError("It's too late to cross-post this one from here. Its photos have expired on Mastodon.");
	}
	const problem = await tryMastodon(pending[key].toot, key);
	if (problem) {
		throw userError(`Still not on Mastodon: ${problem}`);
	}
	savePending(key, null);
	item.annotations = [];
	item.actions.delete("retryMastodon");
	return item;
}

// ---- Neato ----

async function getConfig(refresh, mustAnswer = false) {
	if (!setting(token)) {
		throw userError("Enter your Neato API key in this feed's settings.");
	}
	// Saved settings only count for the inputs they were made from.
	const inputs = JSON.stringify(["api2", site, mastodonSettings()?.url ?? ""]);
	let saved = JSON.parse(getItem("config") ?? "null");
	if (saved?.inputs != inputs) {
		saved = null;
	}
	if (!refresh && saved && Date.now() - saved.savedAt < CONFIG_LIFETIME) {
		return saved;
	}

	try {
		const config = await discoverConfig();
		config.mastodon = await mastodonLimits();
		config.inputs = inputs;
		setItem("config", JSON.stringify(config));
		return config;
	}
	catch (error) {
		// Outside of verify, a blog that's briefly unreachable shouldn't block anything the saved settings can do.
		if (saved && !mustAnswer) {
			console.log(`using saved settings: ${error}`);
			return saved;
		}
		throw error;
	}
}

async function discoverConfig() {
	const typedSite = site.trim();
	const homeUrl = /^https?:\/\//i.test(typedSite) ? typedSite : "https://" + typedSite;
	const host = hostOf(homeUrl);

	const key = (await neato(fetch(`${API}/key`, { headers: authHeaders() }))).key;
	if (/^read/i.test(key?.level ?? "")) {
		throw userError("That API key can only read. Make one with the Content level on Neato's API keys page.");
	}

	const sites = (await neato(fetch(`${API}/sites`, { headers: authHeaders() }))).sites ?? [];
	const match = sites.find(candidate => (candidate.addresses ?? []).some(address => sameHost(hostOf(address), host)));
	if (!match) {
		const names = sites.map(candidate => hostOf(candidate.addresses?.at(-1) ?? "") || candidate.site).join(", ");
		throw userError(names ? `That API key doesn't cover ${host}. It covers: ${names}.` : "That API key doesn't cover any sites.");
	}
	const siteId = encodeURIComponent(match.site);

	const types = (await neato(fetch(`${API}/sites/${siteId}/content-types`, { headers: authHeaders() }))).content_types ?? [];
	const blog = types.find(type => type.type == "blog.post");
	if (!blog) {
		throw userError("Turn on the Blog Power-Up for this site in Neato first.");
	}

	const details = (await neato(fetch(`${API}/sites/${siteId}`, { headers: authHeaders() }))).site;

	return {
		savedAt: Date.now(),
		siteId: siteId,
		folder: (blog.folder ?? "").replace(/^\/+|\/+$/g, ""),
		timezone: details?.timezone ?? undefined,
		name: match.name,
		siteUrl: homeUrl,
		feedUrl: await findFeed(homeUrl)
	};
}

function sameHost(a, b) {
	return a.replace(/^www\./, "") == b.replace(/^www\./, "");
}

// The feed only fills the timeline, so a blog without one can still be posted to.
async function findFeed(homeUrl) {
	try {
		const home = await fetch(homeUrl).response();
		const link = htmlLinks(await home.text()).find(link => hasRel(link, "alternate") && /atom\+xml/i.test(link.type ?? ""));
		return resolveUrl(link?.href ?? "/feed.xml", home.url || homeUrl);
	}
	catch (error) {
		console.log(`couldn't read the home page: ${error}`);
		return resolveUrl("/feed.xml", homeUrl);
	}
}

function authHeaders() {
	return { "Authorization": `Bearer ${setting(token)}` };
}

async function neato(pending) {
	const response = await pending.response();
	return readAnswer(response, await readJson(response));
}

async function readJson(response) {
	try {
		return await response.json();
	}
	catch (error) {
		console.log(`Neato didn't answer with JSON: ${error}`);
		return null;
	}
}

function readAnswer(response, json) {
	if (response.ok && json != null) {
		return json;
	}
	if (response.status == 401) {
		throw userError("Neato didn't accept the API key. Copy it again from Neato's API keys page.");
	}
	const detail = typeof json?.error == "string" ? json.error : "";
	if (response.status == 403) {
		throw userError(`This API key isn't allowed to do that. It needs the Content level.${detail ? ` Neato said: ${detail}` : ""}`);
	}
	throw userError(detail ? `Neato said: ${detail}` : `Neato had a problem (${response.status}). Try again in a bit.`);
}

function userError(message) {
	const error = new Error(message);
	error.userMessage = message;
	return error;
}

// ---- Feed ----

let feedIsMissing = false;

async function fetchFeed(config, conditional) {
	feedIsMissing = false;
	const url = config.feedUrl;
	let xml;
	try {
		xml = await (conditional ? fetch.conditional(url) : fetch(url)).text();
	}
	catch (error) {
		if (error.name == "HTTPError" && (error.status == 404 || error.status == 410)) {
			feedIsMissing = true;
			return null;
		}
		throw error;
	}
	if (xml === null) {
		return null;
	}
	const feed = (await xmlParse(xml))?.feed;
	if (feed == null) {
		throw userError(`${url} isn't an Atom feed.`);
	}
	return feed;
}

function entryUrl(entry, feedUrl) {
	const links = asArray(entry.link$attrs);
	const link = links.find(l => l.rel == null || l.rel == "alternate");
	return link?.href ? resolveUrl(link.href, feedUrl) : null;
}

function entryBody(entry) {
	if (entry.content$attrs?.type == "xhtml") {
		return entry.content$xhtml ?? "";
	}
	return textOf(entry.content) || textOf(entry.summary);
}

// Neato's answer to a new post can spell its address differently than the feed does (a missing slash, or
// neato.town instead of your own domain). Tapestry would show both, so swap the first for the feed's version.
function rememberPost(url) {
	const posts = JSON.parse(getItem("posts") ?? "[]");
	setItem("posts", JSON.stringify([...posts, url].slice(-20)));
}

function replacedPosts(items) {
	const posts = JSON.parse(getItem("posts") ?? "[]");
	const removals = [];
	const waiting = [];
	for (const url of posts) {
		const match = items.find(item => item.uri == url) ?? items.find(item => pathOf(item.uri) == pathOf(url));
		if (!match) {
			waiting.push(url);
		}
		else if (match.uri != url) {
			removals.push(Item.delete(url));
		}
	}
	if (waiting.length != posts.length) {
		setItem("posts", JSON.stringify(waiting));
	}
	return removals;
}

async function findIcon(url) {
	try {
		return await lookupIcon(url) ?? null;
	}
	catch (error) {
		console.log(`lookupIcon failed: ${error}`);
		return null;
	}
}

// ---- Helpers ----

// Optional settings start as "off", because Tapestry may insist on something in every box. It can also hand over an empty
// setting as the word "null".
function setting(value) {
	const text = typeof value == "string" ? value.trim() : "";
	return ["off", "none", "null", "undefined"].includes(text.toLowerCase()) ? "" : text;
}

function asArray(value) {
	if (value == null) {
		return [];
	}
	return Array.isArray(value) ? value : [value];
}

function textOf(value) {
	return typeof value == "string" ? value.trim() : "";
}

function originOf(url) {
	return url.split("/").slice(0, 3).join("/");
}

function hostOf(url) {
	return (url.split("/")[2] ?? "").toLowerCase();
}

function pathOf(url) {
	return url.split(/[?#]/)[0].split("/").slice(3).join("/").replace(/(^|\/)index\.html$/, "").replace(/\/$/, "");
}

// Tapestry's JavaScript has no URL class.
function resolveUrl(href, base) {
	if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
		return href;
	}
	if (href.startsWith("//")) {
		return base.split("//")[0] + href;
	}
	if (href.startsWith("/")) {
		return originOf(base) + href;
	}
	const path = base.split(/[?#]/)[0];
	const folder = path.split("/").length > 3 ? path.slice(0, path.lastIndexOf("/") + 1) : path + "/";
	return folder + href;
}

function htmlLinks(html) {
	const links = [];
	for (const tag of html.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "").match(/<link\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi) ?? []) {
		const link = {};
		for (const match of tag.matchAll(/([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
			link[match[1].toLowerCase()] = (match[2] ?? match[3] ?? match[4]).replaceAll("&amp;", "&");
		}
		if (link.href) {
			links.push(link);
		}
	}
	return links;
}

function hasRel(link, rel) {
	return (link.rel ?? "").toLowerCase().split(/\s+/).includes(rel);
}

function markdownAlt(text) {
	return text.replace(/\s+/g, " ").replaceAll("[", "(").replaceAll("]", ")").replaceAll("\\", "/");
}

// Not every Markdown parser accepts <angle brackets> around an image address, so encode instead.
function markdownUrl(url) {
	return url.replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29");
}

function escapeHtml(text) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
}

// Enough Markdown for the timeline. The blog itself always gets the original text.
function markdownHtml(markdown) {
	const blocks = markdown.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/);
	return blocks.filter(block => block.trim()).map(block => {
		const heading = block.match(/^(#{1,6})[ \t]+([^\n]+)$/);
		if (heading) {
			return `<h${heading[1].length}>${inlineHtml(heading[2])}</h${heading[1].length}>`;
		}
		const lines = block.split("\n");
		if (lines.every(line => /^\s*[-*+][ \t]+/.test(line))) {
			return `<ul>${lines.map(line => `<li>${inlineHtml(line.replace(/^\s*[-*+][ \t]+/, ""))}</li>`).join("")}</ul>`;
		}
		if (lines.every(line => /^>/.test(line))) {
			return `<blockquote><p>${lines.map(line => inlineHtml(line.replace(/^>[ \t]?/, ""))).join("<br/>")}</p></blockquote>`;
		}
		return `<p>${lines.map(inlineHtml).join("<br/>")}</p>`;
	}).join("");
}

function inlineHtml(text) {
	const kept = [];
	const keep = html => `\uE000${kept.push(html) - 1}\uE001`;
	const safe = url => escapeHtml(url);
	return escapeHtml(text
		.replace(/[\uE000\uE001]/g, "")
		.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`))
		.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)[^)]*\)/g, (_, alt, url) => keep(`<img src="${safe(url)}" alt="${escapeHtml(alt)}"/>`))
		.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)[^)]*\)/g, (_, label, url) => keep(`<a href="${safe(url)}">${escapeHtml(label)}</a>`))
		.replace(WEB_ADDRESS, url => keep(`<a href="${safe(url)}">${escapeHtml(url)}</a>`)))
		.replace(/\*\*(?=\S)(.+?)\*\*/g, "<strong>$1</strong>")
		.replace(/(^|[^\w*])\*(?=\S)([^*]+?)\*(?!\w)/g, "$1<em>$2</em>")
		.replace(/\uE000(\d+)\uE001/g, (_, index) => kept[index] ?? "");
}
