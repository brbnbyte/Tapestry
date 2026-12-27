// lol.omg.weblog
//
// Posts to weblog.lol (https://api.omg.lol/#weblog).

const SERVICE = {
	name: "weblog.lol",
	keyName: "API key",
	keyPlace: "your omg.lol account page",
	forbidden: "omg.lol didn't allow that. Check that the API key belongs to this address.",
	icon: "https://cdn.cache.lol/favicons/omg.lol/apple-touch-icon.png",
	maxPhotos: 4,
	maxPhotoBytes: 8000000   // the most some.pics takes
};

function omgAddress() {
	const name = typedHost(address).replace(/\.(omg|weblog|status)\.lol$/, "").replace(/\.some\.pics$/, "");
	if (!name) {
		throw userError("Enter your omg.lol address.");
	}
	return name;
}

function serviceInputs() {
	return [typedHost(address), setting(api_key)];
}

function api(path) {
	return `https://api.omg.lol/address/${encodeURIComponent(omgAddress())}/${path}`;
}

function headers() {
	return { "Authorization": `Bearer ${apiKey(api_key)}` };
}

async function omg(pending) {
	return (await call(pending)).json?.response ?? {};
}

async function connect() {
	const name = omgAddress();
	const info = await omg(fetch(api("info"), { headers: headers() }));
	if (info.owner == null && info.expiration?.will_expire == null) {   // anyone can see the rest
		throw userError(`That API key doesn't belong to ${name}.omg.lol.`);
	}
	let timezone = null;
	try {
		const answer = await omg(fetch(api("weblog/configuration"), { headers: headers() }));
		const raw = typeof answer.configuration == "string" ? answer.configuration : answer.configuration?.raw ?? "";
		const settings = answer.configuration?.object ?? answer.configuration?.json ?? {};
		timezone = settings.timezone ?? raw.match(/^\s*timezone:\s*(\S.*?)\s*$/im)?.[1] ?? null;
	}
	catch (error) {
		console.log(`couldn't read the timezone: ${error}`);
	}
	return { url: `https://${name}.weblog.lol`, name: `${name}.weblog.lol`, timezone: typeof timezone == "string" ? timezone : null };
}

// An entry is one text: settings like "Date: 2026-12-27 12:00", an empty line, and then the post with its title as a heading.
function readSource(source) {
	const lines = source.replace(/\r\n?/g, "\n").trim().split("\n");
	const fenced = lines[0]?.trim() == "---";
	const settings = [];
	let index = fenced ? 1 : 0;
	while (index < lines.length && /^[A-Za-z][\w -]*:/.test(lines[index])) {
		settings.push(lines[index]);
		index++;
	}
	if (fenced) {
		if (lines[index]?.trim() != "---") {
			return { settings: [], body: lines.join("\n"), odd: true };
		}
		index++;
	}
	return { settings: settings, body: lines.slice(index).join("\n").trim(), odd: false };
}

function settingOf(settings, name) {
	const line = settings.find(line => line.toLowerCase().startsWith(name.toLowerCase() + ":"));
	return line ? line.slice(name.length + 1).trim() : null;
}

function withSetting(settings, name, value) {
	const others = settings.filter(line => !line.toLowerCase().startsWith(name.toLowerCase() + ":"));
	return value ? [...others, `${name}: ${value}`] : others;
}

function writeSource(settings, title, content) {
	return `---\n${settings.join("\n")}\n---\n\n${title ? `# ${title}\n\n` : ""}${content}\n`;
}

function readAnswer(entry, fallback = null) {
	const id = entry?.entry ?? fallback;
	if (!id || (entry?.source == null && entry?.location == null)) {
		throw unclearError("weblog.lol's answer didn't make sense.");
	}
	const { settings, body, odd } = readSource(entry.source ?? "");
	const heading = body.match(/^#[ \t]+([^\n]+)(?:\n|$)/);
	const seconds = Number(entry.date);
	return {
		id: String(id),
		url: `https://${omgAddress()}.weblog.lol${entry.location ?? ""}`,
		title: heading ? heading[1].trim() : "",
		text: heading ? body.slice(heading[0].length).trim() : body,
		html: null,
		tags: (settingOf(settings, "Tags") ?? "").split(",").map(tag => tag.trim()).filter(tag => tag),
		status: String(entry.status ?? "live").toLowerCase(),
		type: String(entry.type ?? "post").toLowerCase(),
		date: seconds > 0 ? new Date(seconds * 1000) : null,
		extra: { settings: settings, odd: odd }
	};
}

async function recentPosts(config, { draft }) {
	const entries = asArray((await omg(fetch(api("weblog/entries"), { headers: headers() }))).entries);
	return entries.map(entry => readAnswer(entry))
		.filter(post => post.type == "post" && (post.status == "draft") == Boolean(draft))
		.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0)).slice(0, 50);
}

const timelinePosts = async config => (await recentPosts(config, {})).map(post => ({ ...post, html: undefined }));

async function blogTags(config) {
	return (await recentPosts(config, {})).flatMap(post => post.tags);
}

const squeeze = text => String(text ?? "").replace(/\s+/g, " ").trim();

// Saves the text of an entry. The same id always means the same entry, so this can be repeated without posting twice.
//
// omg.lol has treated plain text as a web form before, where "+" means a space. If that happens here, the text is saved
// again in the form's own spelling.
async function saveEntry(id, source) {
	const send = body => call(fetch.post(api(`weblog/entry/${encodeURIComponent(id)}`), { headers: { ...headers(), "Content-Type": "text/plain; charset=utf-8" }, body: body }));
	const answer = (await send(source)).json?.response?.entry;
	if (answer?.source != null && /[+%]/.test(source) && squeeze(answer.source) != squeeze(source)) {
		const encoded = (await send(encodeURIComponent(source))).json?.response?.entry;
		if (squeeze(encoded?.source) == squeeze(source)) {
			return readAnswer(encoded, id);
		}
		return readAnswer((await send(source)).json?.response?.entry, id);
	}
	return readAnswer(answer, id);
}

async function createPost(config, post) {
	const id = post.key.replace(/[^a-z0-9]/gi, "").slice(0, 20).toLowerCase();
	const now = localTime(new Date(), config.timezone ?? "UTC");
	let settings = [`Date: ${now.date} ${now.time.slice(0, 5)}`];
	settings = withSetting(settings, "Tags", post.tags.join(", "));
	settings = withSetting(settings, "Status", post.draft ? "Draft" : "");
	const source = writeSource(settings, post.title, contentOf(post));
	try {
		return await saveEntry(id, source);
	}
	catch (error) {
		if (!error.unclear) {
			throw error;
		}
		await sleep(2000);
		return await saveEntry(id, source);
	}
}

async function readPost(config, post) {
	const id = post.id ?? (await recentPosts(config, {})).find(other => other.url == post.url)?.id;
	if (!id) {
		throw userError("Couldn't find this post on weblog.lol. It may have been moved or deleted.");
	}
	const { html, ...found } = readAnswer((await omg(fetch(api(`weblog/entry/${encodeURIComponent(id)}`), { headers: headers() }))).entry, id);
	if (found.extra.odd) {
		throw userError("This post is written in a way that this connector can't edit safely. Edit it on weblog.lol instead.");
	}
	return found;
}

async function changePost(config, post, changed) {
	let settings = post.extra.settings;
	if (changed.tags) {
		settings = withSetting(settings, "Tags", post.tags.join(", "));
	}
	if (changed.title && settingOf(settings, "Title") != null) {
		settings = withSetting(settings, "Title", post.title);
	}
	return await saveEntry(post.id, writeSource(settings, post.title, contentOf(post)));
}

async function removePost(config, post) {
	const id = post.id ?? (await readPost(config, post)).id;
	await call(fetch.delete(api(`weblog/delete/${encodeURIComponent(id)}`), { headers: headers() }));
}

// ---- Photos ----

// weblog.lol doesn't keep photos, but some.pics does, with the same account. A pic without a description isn't shown on
// some.pics itself.
const WAYS = {
	"form, pic": file => ({ multipart: [ { name: "pic", file: file, filename: photoName(file) } ] }),
	"form, file": file => ({ multipart: [ { name: "file", file: file, filename: photoName(file) } ] }),
	"plain file": file => ({ body: file })
};

async function uploadPhoto(config, file) {
	const known = getItem("way");
	const ways = Object.keys(WAYS).sort((a, b) => (b == known) - (a == known));   // the one that worked last time goes first
	const answers = [];
	for (const way of ways) {
		let pic;
		try {
			pic = await omg(fetch.post(api("pics/upload"), { headers: headers(), ...WAYS[way](file) }));
		}
		catch (error) {
			if (error.unclear || [401, 403, 429].includes(error.status)) {
				throw error;
			}
			answers.push(`${way}: ${error.userMessage}`);
			continue;
		}
		const missing = file.byteSize - Number(pic.size ?? file.byteSize);
		if (pic.id && pic.url && /^image\//.test(pic.mime ?? "image/") && !(missing > 0 && missing < Math.max(20, file.byteSize * 0.001))) {
			setItem("way", way);
			return { url: pic.url };
		}
		if (pic.id) {
			await call(fetch.delete(api(`pics/${encodeURIComponent(pic.id)}`), { headers: headers() })).catch(() => null);
		}
		answers.push(`${way}: it came out damaged`);
	}
	throw userError(`some.pics didn't take the photo. ${answers.join(" / ")}`);
}

const CONFIG_LIFETIME = 24 * 60 * 60 * 1000;
const TIMELINE_POSTS = 20;
const TAGS_TIMEOUT = 4000;
const LIST_TIMEOUT = 20000;
const PAGE_TIMEOUT = 20000;
const MAX_TAG_CHOICES = 100;
const MAX_SUGGESTIONS = 20;
const MAX_COPIES = 200;
const MAX_KNOWN = 50;
const SAME_POST_WINDOW = 10 * 60 * 1000;
const PENDING_LIFETIME = 20 * 60 * 60 * 1000;   // Mastodon deletes unused uploads after about a day

// ---- Tapestry interface ----

async function verify() {
	const config = await getConfig(true);
	await checkMastodon();
	const host = hostOf(config.url);
	const icon = await findIcon(config.url) ?? SERVICE.icon;
	return {
		displayName: config.name || host,
		icon: icon,
		baseUrl: originOf(config.url),
		accountIdentity: Identity.create(config.name || host, host, icon)
	};
}

async function load() {
	return showsPosts() ? await ownItems() : [];
}

async function ownItems() {
	const config = await getConfig(false);
	const posts = await timelinePosts(config);
	const now = Date.now();
	const items = posts.filter(post => post.url && !(post.date?.getTime() > now)).slice(0, TIMELINE_POSTS).map(post => postItem(config, post));
	addPendingNotes(items);
	return items;
}

function showsPosts() {
	return typeof show_posts != "undefined" && show_posts == "on";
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
		return await editDraft(config, await readPost(config, { id: target.metadata?.id, url: target.uri }));
	}
	else if (actionId == "editLatest") {
		const config = await getConfig(false);
		const latest = ((await recentPosts(config, {})) ?? []).find(post => post.url && !(post.date?.getTime() > Date.now()));
		if (!latest) {
			throw userError("There aren't any posts to edit yet.");
		}
		return await editDraft(config, await readPost(config, latest));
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
	const config = await getConfig(false);
	const limits = { maxBytes: SERVICE.maxPhotoBytes, maxPixels: 4096 };
	const fitted = await imageTransform(file, ["jpeg", "png"], limits);
	const photo = await uploadPhoto(config, fitted);
	const metadata = { url: photo.url };
	for (const name of ["src", "ref"]) {
		if (photo[name]) {
			metadata[name] = photo[name];
		}
	}
	return UploadedAsset.create(fitted, metadata);
}

// Some services keep photos by their name, so each one gets its own.
function photoName(file) {
	return `photo-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.${file.mimeType == "image/png" ? "png" : "jpg"}`;
}

// ---- Settings ----

async function getConfig(refresh) {
	const inputs = checksum(JSON.stringify([...serviceInputs(), mastodonSettings()?.url ?? ""]));
	let saved = readStored("config");
	if (saved.inputs != inputs) {
		saved = null;   // saved settings only count for the inputs they were made from
		setItem("config", "{}");   // earlier versions kept the key itself in here
	}
	if (!refresh && saved && Date.now() - saved.savedAt < CONFIG_LIFETIME) {
		return saved;
	}
	try {
		const config = { ...await connect(), mastodon: await mastodonLimits(), inputs: inputs, savedAt: Date.now() };
		setItem("config", JSON.stringify(config));
		return config;
	}
	catch (error) {
		// Outside of verify, a service that's briefly unreachable shouldn't block anything the saved settings can do.
		if (saved && !refresh) {
			console.log(`using saved settings: ${error}`);
			return saved;
		}
		throw error;
	}
}

// Tells whether the inputs changed. The key is one of them and belongs only in the keychain, so it's never saved here, and
// it can't be worked out from this number.
function checksum(text) {
	let sum = 0x811C9DC5;
	for (let index = 0; index < text.length; index++) {
		sum = Math.imul(sum ^ text.charCodeAt(index), 0x01000193) >>> 0;
	}
	return sum.toString(16);
}

function readStored(name) {
	try {
		return JSON.parse(getItem(name) ?? "{}") ?? {};
	}
	catch (error) {
		return {};
	}
}

function apiKey(value) {
	const key = setting(value);
	if (!key) {
		throw userError(`Enter your ${SERVICE.name} ${SERVICE.keyName} in this feed's settings.`);
	}
	return key;
}

// The host of an address, however it was typed.
function typedHost(value) {
	return setting(value).replace(/^https?:\/\//i, "").replace(/[\/?#].*$/, "").replace(/^@/, "").toLowerCase();
}

// ---- Requests ----

// An "unclear" error means that the service may have done what was asked, but didn't say so.
function unclearError(message) {
	const error = userError(message);
	error.unclear = true;
	return error;
}

async function call(pending) {
	let response;
	try {
		response = await pending.response();
	}
	catch (error) {
		console.log(`request failed: ${error}`);
		throw unclearError(`Couldn't reach ${SERVICE.name}. Try again.`);
	}
	let json = null;
	try {
		json = await response.json();
	}
	catch (error) {
		console.log("no JSON in the answer");
	}
	if (response.ok && json?.request?.success !== false) {
		return { response: response, json: json };
	}
	const detail = problemText(json);
	if (response.status >= 500) {
		throw unclearError(`${SERVICE.name} had a problem (${response.status}). Try again in a bit.`);
	}
	let message = detail ? `${SERVICE.name} said: ${detail}` : `${SERVICE.name} didn't accept that (${response.status}).`;
	if (response.status == 401) {
		message = `${SERVICE.name} didn't accept the ${SERVICE.keyName}. Copy it again from ${SERVICE.keyPlace}.`;
	}
	else if (response.status == 403) {
		message = `${SERVICE.forbidden}${detail ? ` ${SERVICE.name} said: ${detail}` : ""}`;
	}
	else if (response.status == 429) {
		message = `${SERVICE.name} wants you to slow down. Wait a minute and try again.`;
	}
	const error = userError(message);
	error.status = response.status;
	throw error;
}

function problemText(json) {
	const errors = json?.errors && typeof json.errors == "object" ? Object.values(json.errors).flat() : [];
	const text = [json?.error_description, json?.response?.message, json?.message, ...errors, json?.error].find(value => typeof value == "string" && value.trim());
	return text ? unescapeHtml(text.replace(/<[^>]*>/g, "")).trim().slice(0, 200) : "";
}

async function withTimeout(promise, time) {
	const slow = {};
	const result = await Promise.race([promise, sleep(time).then(() => slow)]);
	if (result === slow) {
		throw new Error("timed out");
	}
	return result;
}

// ---- Composing ----

async function newDraft() {
	const config = await getConfig(false);
	const tags = await refreshTags(config);

	const draft = Draft.create();
	draft.header = "New post on " + hostOf(config.url);
	draft.rules = composerRules(SERVICE.maxPhotos);
	draft.rules.attributes = [
		{
			name: "status",
			label: "When",
			defaultValue: "published",
			icon: "globe",
			choices: [
				{ value: "published", label: "Now", description: "Publish it right away", icon: "globe" },
				{ value: "draft", label: "Draft", description: `Save it in ${SERVICE.name} without publishing`, icon: "doc" }
			]
		}
	];
	if (tags.length > 0) {
		draft.rules.attributes.push(tagsAttribute(tags, []));
	}
	draft.metadata = { idempotencyKey: crypto.randomUUID() };
	if (mastodonSettings()) {
		draft.rules.fields.contentWarning = CONTENT_WARNING;
		draft.rules.attributes.push({
			name: "mastodon",
			label: "Mastodon",
			description: `Cross-post with up to ${config.mastodon?.photos ?? 4} photos. ${SERVICE.schedules ? "Drafts and scheduled posts" : "Drafts"} aren't cross-posted.`,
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

function composerRules(maxPhotos) {
	return {
		fields: {
			title: { availability: "always", placeholder: SERVICE.needsTitle ? "Title" : "Title (optional)" },
			body: { availability: "always", placeholder: `Write your post. End with a line like #travel #cars to ${SERVICE.tagVerb ?? "tag"} it` }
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

async function refreshTags(config) {
	try {
		const names = await withTimeout(blogTags(config), TAGS_TIMEOUT);
		const saved = savedTags().filter(tag => tag.mine && !names.some(name => tagKey(name) == tagKey(tag.name)));
		setItem("tags", JSON.stringify([...uniqueTags(names).map(name => ({ name: name, count: 0 })), ...saved]));
	}
	catch (error) {
		console.log(`couldn't read the tags: ${error}`);
	}
	return savedTags();
}

function uniqueTags(names) {
	const result = [];
	for (const name of names.map(name => String(name ?? "").trim()).filter(name => name && !name.includes(","))) {
		if (!result.some(other => tagKey(other) == tagKey(name))) {
			result.push(name);
		}
	}
	return result;
}

// Lines of nothing but hashtags at the end of a post are its tags. Hashtags inside a sentence belong to the sentence.
function splitTags(text) {
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	const tags = [];
	while (lines.length > 0) {
		const words = lines.at(-1).split(/[\s,]+/).filter(word => word);
		if (!words.every(word => /^#[\p{L}\p{N}\p{M}_-]+$/u.test(word) && /\p{L}/u.test(word))) {
			break;
		}
		tags.unshift(...words.map(word => word.slice(1)));
		lines.pop();
	}
	return { body: lines.join("\n").trim(), tags: tags };
}

function collectPhotos(draft) {
	return (draft.attachments ?? []).filter(attachment => attachment.kind == "media").map(attachment => {
		const photo = attachment.metadata ?? {};
		if (!photo.url) {
			throw userError("A photo didn't finish uploading. Remove it and add it again.");
		}
		return { ...photo, alt: (attachment.text ?? "").trim(), file: attachment.file };
	});
}

// How a photo is written in the post. One that hasn't changed goes back exactly as it was.
function photoMarkup(photo) {
	if (photo.raw && photo.rawAlt == photo.alt) {
		return photo.raw;
	}
	return typeof photoTag == "function" ? photoTag(photo) : `![${markdownAlt(photo.alt)}](${markdownUrl(photo.src ?? photo.url)})`;
}

function contentOf(post) {
	return [post.text, ...post.photos.map(photoMarkup)].filter(part => part).join("\n\n");
}

function checkPost(post) {
	if (!post.title && !post.text && post.photos.length == 0) {
		throw userError("Write something or add a photo first.");
	}
	if (SERVICE.needsTitle && !post.title) {
		throw userError(`Add a title first. ${SERVICE.name} needs one for every post.`);
	}
	if (SERVICE.maxTitle && [...post.title].length > SERVICE.maxTitle) {
		throw userError(`That title is too long. ${SERVICE.name} allows ${SERVICE.maxTitle} characters.`);
	}
	if (!SERVICE.needsTitle && !post.text && post.photos.length == 0) {
		throw userError("Write something under the title, or add a photo.");
	}
}

async function sendDraft(draft) {
	const config = await getConfig(false);
	const values = draft.attributeValues ?? {};
	const typed = splitTags((draft.body ?? "").trim());
	const post = {
		key: draft.metadata?.idempotencyKey ?? crypto.randomUUID(),
		title: (draft.title ?? "").trim(),
		text: typed.body,
		format: "markdown",
		photos: collectPhotos(draft),
		tags: chosenTags(values.tags ?? "", typed.tags),
		draft: values.status == "draft",
		at: null
	};
	checkPost(post);
	const warning = (draft.contentWarning ?? "").trim();

	// Send Mastodon its photos before anything is published, so a problem there can stop the post cleanly.
	const visibility = values.mastodon ?? "off";
	let toot = null;
	if (mastodonSettings() && visibility != "off" && !post.draft && !post.at) {
		const limits = config.mastodon ?? DEFAULT_LIMITS;
		toot = { key: post.key, visibility: visibility, warning: warning, media: [] };
		for (const photo of post.photos.slice(0, limits.photos)) {
			toot.media.push({ id: await uploadToMastodon(photo, limits), url: photo.url });
		}
	}

	const created = await createOnce(config, post);
	rememberTags(post.tags);
	rememberKnown(created.id ?? created.url);
	if (post.draft || (!created.url && !created.problem)) {
		return;
	}

	// The post is public now. An error from here on would keep the composer open and invite a second post, so a problem
	// becomes a note on the item.
	const url = created.url ?? `${config.url}#${post.key}`;
	const item = postItem(config, { ...post, url: url, id: created.id, date: post.at ?? new Date() });
	if (created.problem) {
		item.annotations = [Annotation.createWithText(created.problem)];
	}
	if (toot) {
		toot.text = mastodonText({ title: post.title, body: post.text, url: url }, limitsWith(config, warning));
		if (SERVICE.slowPages && toot.media.length == 0) {
			await waitForPage(url);   // Mastodon makes its preview from the page
		}
		const problem = await tryMastodon(toot, url);
		if (problem) {
			savePending(url, { toot: toot, problem: problem, savedAt: Date.now() });
			addNote(item, problem);
		}
	}
	if (showsPosts() || created.problem || item.actions.has("retryMastodon")) {
		return [item];
	}
}

async function waitForPage(url) {
	const deadline = Date.now() + PAGE_TIMEOUT;
	while (Date.now() < deadline) {
		try {
			if ((await fetch(url).response()).ok) {
				return;
			}
		}
		catch (error) {
			console.log(`the page isn't there yet: ${error}`);
		}
		await sleep(2000);
	}
}

// When the answer gets lost, this looks for the post, because trying again would post it twice.
async function createOnce(config, post) {
	const startedAt = Date.now();
	try {
		return await createPost(config, post);
	}
	catch (error) {
		if (!error.unclear) {
			throw error;
		}
		let posts;
		try {
			await sleep(2000);
			posts = await withTimeout(recentPosts(config, { draft: post.draft, scheduled: post.at != null }), LIST_TIMEOUT);
		}
		catch (problem) {
			posts = null;
		}
		if (!posts) {
			throw userError(`Lost the connection to ${SERVICE.name}. Check your blog before trying again, in case the post was saved.`);
		}
		const known = readStored("known").list ?? [];
		const match = posts.find(other => !known.includes(other.id ?? other.url) && !known.includes(other.url)
			&& (other.title ?? "").trim() == post.title
			&& (other.text == null || textKey(other.text) == textKey(post.text))
			&& (!other.date || other.date.getTime() > startedAt - SAME_POST_WINDOW));
		if (match) {
			return match;
		}
		throw userError(`${error.userMessage.replace(/ Try again.*$/, "")} Your post wasn't saved, so it's safe to try again.`);
	}
}

// Only the letters and digits, so that Markdown and the HTML made from it compare as equal.
function textKey(text) {
	const plain = text
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<[^>]*>/g, " ");
	return unescapeHtml(plain).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").slice(0, 300);
}

function rememberKnown(id) {
	if (id) {
		setItem("known", JSON.stringify({ list: [id, ...(readStored("known").list ?? [])].slice(0, MAX_KNOWN) }));
	}
}

// Markdown can have HTML of its own, which goes in as it is.
function contentHtml(text) {
	const blocks = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
	return blocks.map(block => /^\s*<\/?[a-z]/i.test(block) ? block : markdownHtml(block)).join("");
}

function postItem(config, post) {
	const item = Item.createWithUriDate(post.url, post.date ?? new Date());
	if (post.title) {
		item.title = post.title;
	}
	const images = (post.photos ?? []).map(photo => `<p><img src="${escapeHtml(photo.url)}" alt="${escapeHtml(photo.alt)}"/></p>`).join("");
	item.body = (post.html ?? (post.format == "html" ? post.text : contentHtml(post.text ?? ""))) + images;
	const author = Identity.createWithName(config.name || hostOf(config.url));
	author.uri = config.url;
	item.author = author;
	item.metadata = post.id ? { id: String(post.id) } : {};
	item.actions.add("editPost");
	item.actions.add("deletePost");
	return item;
}

// ---- Editing and deleting ----

async function editDraft(config, found) {
	const { text, photos } = splitPhotos(found.text ?? "", originOf(found.url ?? config.url));
	const post = { ...found, title: found.title ?? "", text: text, photos: found.photos ?? photos };
	const tags = uniqueTags(post.tags ?? []);
	const copy = readCopies()[post.url];

	const draft = Draft.create();
	draft.header = post.format == "html" ? "Edit post (HTML)" : "Edit post";
	draft.title = post.title;
	draft.body = post.text;
	draft.attachments = post.photos.map(photo => {
		const attachment = MediaAttachment.createWithUrl(photo.url);
		attachment.mediaType = "image";
		attachment.text = photo.alt;
		attachment.metadata = Object.fromEntries(Object.entries(photo).filter(([name, value]) => name != "alt" && typeof value == "string"));
		return attachment;
	});
	draft.rules = composerRules(Math.max(SERVICE.maxPhotos, post.photos.length));
	draft.rules.attributes = [];
	const known = await refreshTags(config);
	if (known.length > 0 || tags.length > 0) {
		draft.rules.attributes.push(tagsAttribute(known, tags));
		draft.attributeValues = { tags: tags.join(",") };
	}
	if (copy && mastodonSettings()) {
		draft.contentWarning = copy.warning ?? "";
		draft.rules.fields.contentWarning = CONTENT_WARNING;
	}
	draft.metadata = {
		id: String(post.id ?? ""),
		url: post.url,
		date: (post.date ?? new Date()).toISOString(),
		format: post.format ?? "markdown",
		extra: JSON.stringify(post.extra ?? null),
		original: JSON.stringify({ title: post.title, text: post.text.trim(), tags: tags, photos: post.photos.map(photo => [photo.url, photo.alt]) })
	};
	draft.actions.add("saveEdit");
	return draft;
}

// Photos at the end of a post become attachments again. Anything else stays in the text.
function splitPhotos(content, origin) {
	const photos = [];
	let text = content.trimEnd();
	while (true) {
		const match = text.match(/(?:^|\n|>)[ \t]*(!\[([^\]\n]*)\]\(([^\s()]+)\)|<img\b[^>]*>|<action-text-attachment\b[^>]*>\s*<\/action-text-attachment>)$/);
		if (!match) {
			return { text: text, photos: photos };
		}
		const raw = match[1];
		const attribute = name => unescapeHtml(raw.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i"))?.[1] ?? raw.match(new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`, "i"))?.[1] ?? "");
		const isMarkdown = raw.startsWith("!");
		const src = isMarkdown ? match[3] : attribute(raw.startsWith("<img") ? "src" : "url");
		const alt = isMarkdown ? match[2] : attribute("alt");
		if (!src || (!isMarkdown && !raw.startsWith("<img") && !/^image\//.test(attribute("content-type") || "image/"))) {
			return { text: text, photos: photos };
		}
		const photo = { url: resolveUrl(src, origin + "/"), src: src, alt: alt, raw: raw, rawAlt: alt };
		if (attribute("sgid")) {
			photo.ref = attribute("sgid");
		}
		photos.unshift(photo);
		text = text.slice(0, text.length - raw.length).trimEnd();
	}
}

async function saveEdit(draft) {
	const config = await getConfig(false);
	const before = JSON.parse(draft.metadata.original);
	const typed = splitTags((draft.body ?? "").trim());
	const post = {
		id: draft.metadata.id || null,
		url: draft.metadata.url,
		date: new Date(draft.metadata.date),
		format: draft.metadata.format,
		extra: JSON.parse(draft.metadata.extra),
		title: (draft.title ?? "").trim(),
		text: typed.body,
		photos: collectPhotos(draft),
		tags: chosenTags(draft.attributeValues?.tags ?? before.tags.join(","), typed.tags, before.tags)
	};
	checkPost(post);
	const same = (a, b) => JSON.stringify(a) == JSON.stringify(b);
	const changed = {
		title: post.title != before.title,
		text: post.text != before.text,
		photos: !same(post.photos.map(photo => [photo.url, photo.alt]), before.photos),
		tags: !same(post.tags, before.tags)
	};
	const results = [];
	if (Object.values(changed).some(value => value)) {
		const url = (await changePost(config, post, changed, before))?.url ?? post.url;
		if (url != post.url) {
			movePost(post.url, url);
			results.push(Item.delete(post.url));
			post.url = url;
		}
		rememberTags(post.tags);
	}

	matchCopyPhotos(post.url, before.photos);
	const item = postItem(config, post);
	const plain = post.format == "html" ? unescapeHtml(post.text.replace(/<\/(p|h\d|li|div|blockquote)>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")).trim() : post.text;
	const problem = await editCopy(config, post.url, post.title, plain, (draft.contentWarning ?? "").trim(), post.photos);
	if (problem) {
		item.annotations = [Annotation.createWithText(`Your blog is updated, but the Mastodon copy isn't: ${problem}`)];
	}
	if (showsPosts() || problem) {
		results.push(item);
	}
	if (results.length > 0) {
		return results;
	}
}

// A service can give a photo another address once it's in a post. The order still tells which is which.
function matchCopyPhotos(url, photos) {
	const copy = readCopies()[url];
	if (copy && copy.media.length <= photos.length && !copy.media.some(media => photos.some(([photo]) => photo == media.url))) {
		saveCopy(url, { ...copy, media: copy.media.map((media, index) => ({ ...media, url: photos[index][0] })) });
	}
}

// A new title can change a post's address.
function movePost(from, to) {
	for (const name of ["copies", "pending"]) {
		const stored = readStored(name);
		if (stored[from]) {
			stored[to] = stored[from];
			delete stored[from];
			setItem(name, JSON.stringify(stored));
		}
	}
	rememberKnown(to);
}

async function deletePost(item) {
	const config = await getConfig(false);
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
	try {
		await removePost(config, { id: item.metadata?.id, url: item.uri });
	}
	catch (error) {
		if (error.status != 404 && error.status != 410) {   // it's gone already
			throw error;
		}
	}
	savePending(item.uri, null);
	return Item.delete(item.uri);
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

// ---- Tags ----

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
const CONTENT_WARNING = { availability: "optional", placeholder: "Content warning on Mastodon" };

// Null when cross-posting isn't set up.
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
			const response = await fetch.post(`${mastodon.url}/api/v1/statuses`, {
				headers: { ...mastodon.headers, "Idempotency-Key": toot.key },
				json: json
			}).response();
			if (response.ok) {
				const posted = await response.json().catch(() => null);
				if (posted?.id) {
					saveCopy(postUrl, { id: posted.id, media: toot.media, warning: toot.warning });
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
	try {
		const response = await fetch.delete(`${mastodon.url}/api/v1/statuses/${copy.id}`, { headers: mastodon.headers }).response();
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

// ---- Helpers ----

async function findIcon(url) {
	try {
		return await lookupIcon(url) ?? null;
	}
	catch (error) {
		console.log(`lookupIcon failed: ${error}`);
		return null;
	}
}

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

function userError(message) {
	const error = new Error(message);
	error.userMessage = message;
	return error;
}
