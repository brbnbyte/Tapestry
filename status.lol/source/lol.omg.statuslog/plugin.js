// lol.omg.statuslog
//
// Posts to status.lol, part of omg.lol (https://api.omg.lol/#statuslog). Your own statuses
// only appear in the timeline when that setting is on.

const MAX_RECENTS = 12;
const TIMELINE_STATUSES = 50;
const MAX_CHOICES = 30;
const MAX_SUGGESTIONS = 20;
const NEATO_API = "https://neato.pub/api";
const NEATO_LIFETIME = 24 * 60 * 60 * 1000;
const MAX_COPIES = 200;
const LIST_TIMEOUT = 3000;
const SAME_POST_WINDOW = 5 * 60 * 1000;

// One whole emoji: a flag, a keycap, or a picture with its skin tone, variation, tags and joined parts. Characters
// that are text unless marked as emoji (like © or ™) need that mark.
const PICTURE = "(?:\\p{Emoji_Presentation}\\uFE0F?|\\p{Extended_Pictographic}(?:\\uFE0F|(?=\\p{Emoji_Modifier}|\\u200D)))\\p{Emoji_Modifier}?";
const JOINED = "\\u200D\\p{Extended_Pictographic}\\uFE0F?\\p{Emoji_Modifier}?";
const EMOJI = `(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|${PICTURE}[\\u{E0020}-\\u{E007F}]*(?:${JOINED})*)`;

// ---- Tapestry interface ----

async function verify() {
	const name = cleanAddress();
	const info = await request(fetch(`${addressUrl(name)}/info`, { headers: authHeaders() }));

	// omg.lol answers for anyone's address. Only the owner's key gets the private details.
	if (info.owner == null && info.expiration?.will_expire == null) {
		throw userError(`That API key doesn't belong to ${name}.omg.lol.`);
	}
	await seedRecents();
	await checkNeato();
	await checkMastodon();

	const icon = `https://profiles.cache.lol/${name}/picture`;
	return {
		displayName: name + " on status.lol",
		icon: icon,
		accountIdentity: Identity.create(name, `${name}.status.lol`, icon)
	};
}

async function load() {
	if (!showsStatuses()) {
		return [];
	}
	const name = cleanAddress();
	return (await newestStatuses(name)).slice(0, TIMELINE_STATUSES).map(status => {
		const item = statusItem(name, status);
		addNotes(item);
		return item;
	});
}

function showsStatuses() {
	return typeof show_statuses != "undefined" && show_statuses == "on";
}

async function performAction(actionId, target, actionValue) {
	if (actionId == "newStatus") {
		return await newDraft();
	}
	else if (actionId == "send") {
		return await sendDraft(target);
	}
	else if (actionId == "editStatus") {
		const id = target.metadata?.id ?? target.uri.split("/").at(-1);
		const answer = await request(fetch(`${addressUrl(cleanAddress())}/statuses/${encodeURIComponent(id)}`));
		return editDraft(answer.status);
	}
	else if (actionId == "editLatest") {
		const latest = (await newestStatuses(cleanAddress()))[0];
		if (!latest) {
			throw userError("There aren't any statuses to edit yet.");
		}
		return editDraft(latest);
	}
	else if (actionId == "retryNeato") {
		return await retryNeato(target);
	}
	else if (actionId == "retryMastodon") {
		return await retryMastodon(target);
	}
	else if (actionId == "saveEdit") {
		return await saveEdit(target);
	}
	throw new Error(`actionId "${actionId}" not implemented`);
}

// Autocomplete for ":coffee". Picking a row inserts the emoji itself.
async function suggest(match) {
	const query = match.slice(1).toLowerCase().replaceAll("_", " ").trim();
	if (match[0] != ":") {
		return [];
	}
	if (query == "") {
		return pickerEmoji().slice(0, MAX_SUGGESTIONS).map(emoji => ({ value: emoji, label: emojiLabel(emoji) }));
	}

	const found = [];
	for (const [emoji, name, keywords] of emojiList()) {
		const rank = matchRank(query, emoji, name, keywords);
		if (rank != null) {
			found.push({ rank: rank, row: { value: emoji, label: `${emoji} ${name}` } });
		}
	}
	return found.sort((a, b) => a.rank - b.rank).slice(0, MAX_SUGGESTIONS).map(entry => entry.row);
}

// ---- Composing ----

async function newDraft() {
	const name = cleanAddress();
	if (getItem("recents") == null) {
		await seedRecents();   // another device set up this feed
	}

	const draft = Draft.create();
	draft.header = `New status for ${name}`;
	draft.rules = {
		fields: {
			body: { placeholder: "☕️ Start with an emoji, or type :coffee to find one", availability: "required" }
		},
		suggestions: [":"],
		attributes: [
			emojiAttribute(null),
			mastodonSettings() ? mastodonAttribute("Adds a link to the status.") : {
				name: "mastodon",
				label: "Mastodon",
				defaultValue: "on",
				icon: "megaphone",
				choices: [
					{ value: "on", label: "My usual setting", description: "Cross-posts if that's turned on in omg.lol", icon: "megaphone" },
					{ value: "off", label: "status.lol only", description: "Don't send this one to Mastodon", icon: "nosign" }
				]
			}
		]
	};
	if (neatoSettings()) {
		draft.rules.attributes.push({
			name: "neato",
			label: "Neato",
			defaultValue: "on",
			icon: "doc.text",
			choices: [
				{ value: "on", label: "Post to my blog", description: "Adds an untitled post with a link to the status", icon: "doc.text" },
				{ value: "off", label: "Status only", description: "Keep this one off my blog", icon: "nosign" }
			]
		});
	}
	draft.rules.attachments = {
		slots: { link: [ { allow: ["link"] } ] },
		combinations: [ ["link"] ]
	};
	draft.metadata = { key: crypto.randomUUID() };
	draft.actions.add("send");
	return draft;
}

function emojiAttribute(current) {
	const choices = [
		{ value: "auto", label: "From my text", description: "Uses the emoji your status starts with", icon: "face.smiling" },
		...unique([...(current ? [current] : []), ...pickerEmoji()]).map(emoji => ({ value: emoji, label: emojiLabel(emoji) }))
	];
	return {
		name: "emoji",
		label: "Emoji",
		description: "Recent and favorite emoji.",
		defaultValue: current ?? "auto",
		icon: "face.smiling",
		choices: choices
	};
}

async function sendDraft(draft) {
	const name = cleanAddress();
	const picked = draft.attributeValues?.emoji ?? "auto";
	const split = splitStatus(draft.body ?? "", picked == "auto" ? null : picked);
	const emoji = split.emoji;
	const content = withLink(split.content, (draft.attachments ?? []).find(attachment => attachment.kind == "link"));
	if (!content) {
		throw userError(emoji ? "Add some text to go with the emoji." : "Write something first.");
	}

	const body = { content: content };
	if (emoji) {
		body.emoji = emoji;
	}
	if (mastodonSettings() || draft.attributeValues?.mastodon == "off") {   // this connector's cross-posting replaces omg.lol's
		body.skip_mastodon_post = true;
	}
	const id = await postStatus(name, body);
	setItem("lastId", id ?? null);

	if (emoji) {
		saveRecents([emoji, ...recentEmoji()]);
	}
	if (!id) {
		return;
	}

	// The status is public now, so trouble with the blog or Mastodon is a note on it, never a failed post.
	const item = statusItem(name, { id: id, created: Date.now() / 1000, emoji: emoji, content: content });
	if (neatoSettings() && draft.attributeValues?.neato == "on") {
		await copyToNeato(id, { body: blogBody(name, id, emoji, content) });
	}
	const audience = crossPostTo(draft);
	if (audience) {
		await crossPost({
			key: draft.metadata?.key ?? crypto.randomUUID(), visibility: audience, text: statusText(emoji, content), warning: "", uris: [item.uri], media: [], alts: []
		});
	}
	addNotes(item);
	if (item.annotations.length > 0 || showsStatuses()) {
		return [item];
	}
}

// What a status looks like without Markdown, which Mastodon doesn't show.
function statusText(emoji, content) {
	return `${emoji ? emoji + " " : ""}${plainMarkdown(content)}`;
}

// A link goes at the end as Markdown. omg.lol has a separate field for one, but keeps the address of the Mastodon
// cross-post there. A link that's already in the text stays where it is, and gets its title if it's the last thing.
function withLink(content, link) {
	const url = link?.url;
	if (!url || /\s/.test(url)) {
		return content;
	}
	const title = (link.title ?? "").replaceAll("[", "(").replaceAll("]", ")").replaceAll("\\", "").replace(/\s+/g, " ").trim();
	const target = url.replaceAll("(", "%28").replaceAll(")", "%29");
	const markdown = title ? `[${title}](${target})` : url;

	const bare = url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
	for (const typed of [url, url.replace(/\/$/, ""), bare + "/", bare]) {
		if (content.endsWith(typed) && /(^|\s)$/.test(content.slice(0, -typed.length))) {
			return content.slice(0, -typed.length) + markdown;
		}
	}
	if (content.includes(bare)) {
		return content;
	}
	return [content, markdown].filter(part => part).join("\n\n");
}

// ---- Editing ----

async function newestStatuses(name) {
	const statuses = (await request(fetch(`${addressUrl(name)}/statuses`))).statuses ?? [];
	return statuses.sort((a, b) => Number(b.created) - Number(a.created));
}

function statusItem(name, status) {
	const item = Item.createWithUriDate(statusUrl(name, status.id), new Date(Number(status.created) * 1000));
	const html = status.rendered_markdown || escapeHtml(status.content ?? "").split(/(?:\r?\n){2,}/).map(part => `<p>${part.replace(/\r?\n/g, "<br/>")}</p>`).join("");
	const emoji = status.emoji ? escapeHtml(status.emoji) + " " : "";
	item.body = /^\s*<p>/.test(html) ? html.replace(/^\s*<p>/, () => `<p>${emoji}`) : `<p>${emoji}</p>${html}`;
	item.author = Identity.create(name, `${name}.status.lol`, `https://profiles.cache.lol/${encodeURIComponent(name)}/picture`);
	item.metadata = { id: String(status.id) };
	item.actions.add("editStatus");
	return item;
}

function editDraft(status) {
	const emoji = status.emoji || null;
	const draft = Draft.create();
	draft.header = "Edit status";
	draft.body = status.content ?? "";
	draft.rules = {
		fields: { body: { placeholder: "Your status", availability: "required" } },
		suggestions: [":"],
		attributes: [ emojiAttribute(emoji) ]
	};
	draft.attributeValues = { emoji: emoji ?? "auto" };
	draft.metadata = {
		id: String(status.id),
		created: String(status.created),
		emoji: emoji ?? "",
		content: status.content ?? ""
	};
	draft.actions.add("saveEdit");
	return draft;
}

async function saveEdit(draft) {
	const name = cleanAddress();
	const original = draft.metadata;
	const picked = draft.attributeValues?.emoji ?? "auto";

	let { emoji, content } = { emoji: original.emoji || null, content: draft.body ?? "" };
	if (content != original.content || picked != (original.emoji || "auto")) {
		// An emoji newly typed at the start replaces the old one, unless another was picked with the button.
		const typedNew = splitStatus(content, null).emoji && !sameEmoji(splitStatus(original.content, null).emoji ?? "", splitStatus(content, null).emoji);
		const usePicked = picked != "auto" && !(typedNew && picked == original.emoji);
		({ emoji, content } = splitStatus(content, usePicked ? picked : null));
	}
	if (!content.trim()) {
		throw userError("Write something first.");
	}

	if (content != original.content || (emoji ?? "") != original.emoji) {
		let pending;
		try {
			pending = await fetch.patch(`${addressUrl(name)}/statuses`, {
				headers: authHeaders(),
				json: { id: original.id, emoji: emoji ?? "", content: content }
			}).response();
		}
		catch (error) {
			if (error.userMessage) {
				throw error;
			}
			throw userError("Lost the connection to omg.lol. It's safe to try again.");
		}
		readAnswer(pending, await readJson(pending));
		if (emoji) {
			saveRecents([emoji, ...recentEmoji()]);
		}
	}
	const problem = await editNeatoCopy(original.id, blogBody(name, original.id, emoji, content));
	if (problem) {
		// Saving again repeats the same change, so an error is safe here and keeps the composer open for it.
		throw userError(`Your status is updated, but the blog post isn't: ${problem} Tap Save to try again.`);
	}
	const item = statusItem(name, { id: original.id, created: original.created, emoji: emoji, content: content });
	const trouble = await editCopy(item.uri, statusText(emoji, content), "");
	if (trouble) {
		throw userError(`Your status is updated, but the Mastodon copy isn't: ${trouble} Tap Save to try again.`);
	}
	addNotes(item);
	return [item];
}

// ---- Neato ----

// Optional settings start as "off", because Tapestry may insist on something in every box. It can also hand over an empty
// setting as the word "null".
function setting(value) {
	const text = typeof value == "string" ? value.trim() : "";
	return ["off", "none", "null", "undefined"].includes(text.toLowerCase()) ? "" : text;
}

function neatoInputs() {
	return {
		key: setting(typeof neato_key == "undefined" ? null : neato_key),
		url: setting(typeof neato_url == "undefined" ? null : neato_url)
	};
}

// Null when posting to a blog isn't set up.
function neatoSettings() {
	const { key, url } = neatoInputs();
	return key && url ? { host: hostOf(/^https?:\/\//i.test(url) ? url : "https://" + url), headers: { "Authorization": `Bearer ${key}` } } : null;
}

async function checkNeato() {
	const { key, url } = neatoInputs();
	if (!key && !url) {
		return;
	}
	if (!key || !url) {
		throw userError("To post to your blog too, enter both your Neato blog's address and an API key. Set both to off if you don't want that.");
	}
	await neatoSite(true);
}

async function neatoSite(refresh) {
	const { host, headers } = neatoSettings();
	const saved = readStored("neato");
	if (!refresh && saved.host == host && Date.now() - saved.savedAt < NEATO_LIFETIME) {
		return saved;
	}

	const key = (await neato(fetch(`${NEATO_API}/key`, { headers: headers }))).key;
	if (/^read/i.test(key?.level ?? "")) {
		throw userError("That Neato API key can only read. Make one with the Content level on Neato's API keys page.");
	}
	const sites = (await neato(fetch(`${NEATO_API}/sites`, { headers: headers }))).sites ?? [];
	const plain = value => value.replace(/^www\./, "");
	const match = sites.find(candidate => (candidate.addresses ?? []).some(address => plain(hostOf(address)) == plain(host)));
	if (!match) {
		throw userError(`That Neato API key doesn't cover ${host}.`);
	}
	const base = `${NEATO_API}/sites/${encodeURIComponent(match.site)}`;
	const types = (await neato(fetch(`${base}/content-types`, { headers: headers }))).content_types ?? [];
	const blog = types.find(type => type.type == "blog.post");
	if (!blog) {
		throw userError("Turn on the Blog Power-Up for your site in Neato first.");
	}
	const details = (await neato(fetch(base, { headers: headers }))).site;
	const found = {
		host: host,
		savedAt: Date.now(),
		base: base,
		folder: (blog.folder ?? "").replace(/^\/+|\/+$/g, ""),
		timezone: details?.timezone ?? undefined
	};
	setItem("neato", JSON.stringify(found));
	return found;
}

function statusUrl(name, id) {
	return `https://status.lol/${encodeURIComponent(name)}/${id}`;
}

function blogBody(name, id, emoji, content) {
	const url = statusUrl(name, id);
	return `${emoji ? emoji + " " : ""}${content.replace(/\r\n?/g, "\n").trim()}\n\n[${url.replace("https://", "")}](${url})`;
}

// Saves the post as a file, because the API's way of making a page insists on a title. A copy keeps its file name when
// it's tried again, so it can't end up on the blog twice. Returns null, or what went wrong.
async function copyToNeato(id, copy) {
	let problem = null;
	try {
		const { headers } = neatoSettings();
		const blog = await neatoSite(false);
		if (!copy.page) {
			const now = localTime(new Date(), blog.timezone);
			copy.page = [blog.folder, `${now.date}-${now.time.replaceAll(":", "")}.md`].filter(part => part).join("/");
			copy.created = `${now.date} ${now.time}`;
		}
		const tags = setting(typeof neato_tags == "undefined" ? null : neato_tags).split(",").map(tag => tag.replace(/^\s*#/, "").trim()).filter(tag => tag);
		const matter = ["type: post", `created: ${JSON.stringify(copy.created)}`];
		if (tags.length > 0) {
			matter.push(`tags: ${JSON.stringify(tags)}`);
		}
		matter.push("fediverse: false");   // omg.lol does its own Mastodon cross-posting
		const file = `---\n${matter.join("\n")}\n---\n\n${copy.body}\n`;
		await neato(fetch.put(`${blog.base}/files/content/${encodePath(copy.page)}`, { headers: headers, json: { content: file } }));
		copy.saved = true;
		await neato(fetch.post(`${blog.base}/builds`, { headers: headers, json: { publish: true } }));
	}
	catch (error) {
		console.log(`blog copy failed: ${error}`);
		problem = error.userMessage ?? "The connection failed.";
		if (copy.saved) {
			problem = `It's saved in Neato, but your site didn't publish. ${problem}`;
		}
	}
	if (problem) {
		store("pending", id, { ...copy, problem: problem });
	}
	else {
		store("pending", id, null);
		store("copies", id, { page: copy.page, body: copy.body });
	}
	return problem;
}

async function retryNeato(item) {
	const id = item.metadata?.id;
	const copy = readStored("pending")[id];
	if (!copy) {
		throw userError("There's nothing left to post for this status.");
	}
	if (!neatoSettings()) {
		throw userError("Posting to Neato is turned off in this feed's settings.");
	}
	const problem = await copyToNeato(id, copy);
	if (problem) {
		throw userError(`Still not on your blog: ${problem}`);
	}
	return afterRetry(item);
}

// Follows an edited status, unless the blog post was changed in Neato since. Returns null, or what went wrong.
async function editNeatoCopy(id, body) {
	const waiting = readStored("pending")[id];
	if (waiting) {
		store("pending", id, { ...waiting, body: body });
		return null;
	}
	const copy = readStored("copies")[id];
	if (!copy || copy.body == body || !neatoSettings()) {
		return null;
	}
	try {
		const { headers } = neatoSettings();
		const blog = await neatoSite(false);
		const url = `${blog.base}/pages/${encodePath(copy.page)}`;
		const page = (await neato(fetch(url, { headers: headers }))).page;
		const current = (page.body ?? "").trim();
		if (current != copy.body.trim() && current != body.trim()) {
			return null;
		}
		await neato(fetch.patch(url, { headers: headers, json: { body: body, hash: page.hash, publish: true } }));
		store("copies", id, { ...copy, body: body });
		return null;
	}
	catch (error) {
		return error.status == 404 ? null : error.userMessage ?? "The connection failed.";
	}
}

function addNotes(item) {
	const blog = readStored("pending")[item.metadata?.id];
	const toot = readPending()[item.uri];
	const notes = [];
	item.actions.delete("retryNeato");
	item.actions.delete("retryMastodon");
	if (blog) {
		notes.push(Annotation.createWithText(`Not on your blog yet: ${blog.problem}`));
		item.actions.add("retryNeato");
	}
	if (toot) {
		notes.push(Annotation.createWithText(`Not on Mastodon yet: ${toot.problem}`));
		item.actions.add("retryMastodon");
	}
	item.annotations = notes;
}

function afterRetry(item) {
	addNotes(item);
	return item.annotations.length > 0 || showsStatuses() ? item : Item.delete(item.uri);   // it was only there to show the note
}

async function retryMastodon(item) {
	const waiting = readPending()[item.uri];
	if (!waiting) {
		throw userError("There's nothing left to cross-post for this status.");
	}
	const problem = await crossPost(waiting.toot);
	if (problem) {
		throw userError(`Still not on Mastodon: ${problem}`);
	}
	return afterRetry(item);
}

function readStored(name) {
	try {
		const value = JSON.parse(getItem(name) ?? "{}");
		return value && typeof value == "object" ? value : {};
	}
	catch (error) {
		return {};
	}
}

function store(name, id, value) {
	const entries = Object.entries(readStored(name)).filter(([key]) => key != id);
	if (value) {
		entries.push([id, value]);
	}
	setItem(name, JSON.stringify(Object.fromEntries(entries.slice(-MAX_COPIES))));
}

function encodePath(path) {
	return path.split("/").map(encodeURIComponent).join("/");
}

function hostOf(url) {
	return (url.split("/")[2] ?? "").toLowerCase();
}

async function neato(pending) {
	const response = await pending.response();
	const json = await readJson(response);
	if (response.ok && json != null) {
		return json;
	}
	let message = `Neato had a problem (${response.status}).`;
	if (response.status == 401) {
		message = "Neato didn't accept the API key.";
	}
	else if (response.status == 403) {
		message = "The Neato API key needs the Content level.";
	}
	else if (typeof json?.error == "string" && json.error) {
		message = `Neato said: ${json.error}`;
	}
	const error = userError(message);
	error.status = response.status;
	throw error;
}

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

function escapeHtml(text) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
}

// The status emoji is the one picked with the button, or else the one the text starts with. An emoji that is used as
// the status emoji leaves the text. Any other emoji stays where it is.
function splitStatus(text, picked) {
	const trimmed = text.trim();
	const leading = trimmed.match(new RegExp(`^${EMOJI}`, "u"))?.[0] ?? null;
	if (leading && (picked == null || sameEmoji(leading, picked))) {
		return { emoji: picked ?? leading, content: trimmed.slice(leading.length).trim() };
	}
	return { emoji: picked, content: trimmed };
}

// ---- Mastodon ----

const DEFAULT_LIMITS = { characters: 500, urlCharacters: 23, photos: 4, altCharacters: 1500 };
const LIMITS_LIFETIME = 24 * 60 * 60 * 1000;
const PENDING_LIFETIME = 20 * 60 * 60 * 1000;   // Mastodon deletes unused uploads after about a day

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
	const saved = readStored("limits");
	if (saved.host == mastodon.host && Date.now() - saved.savedAt < LIMITS_LIFETIME) {
		return saved;
	}
	try {
		const configuration = (await withTimeout(fetch(`${mastodon.url}/api/v2/instance`).json(), 5000)).configuration;
		const limits = {
			host: mastodon.host,
			savedAt: Date.now(),
			characters: configuration?.statuses?.max_characters ?? DEFAULT_LIMITS.characters,
			urlCharacters: configuration?.statuses?.characters_reserved_per_url ?? DEFAULT_LIMITS.urlCharacters,
			photos: configuration?.statuses?.max_media_attachments ?? DEFAULT_LIMITS.photos,
			altCharacters: configuration?.media_attachments?.description_limit ?? DEFAULT_LIMITS.altCharacters
		};
		setItem("limits", JSON.stringify(limits));
		return limits;
	}
	catch (error) {
		console.log(`using Mastodon's usual limits: ${error}`);
		return DEFAULT_LIMITS;
	}
}

// This connector's own cross-posting. It's on unless it's turned off for a post, and takes the place of omg.lol's.
function mastodonAttribute(description) {
	return {
		name: "mastodon",
		label: "Mastodon",
		description: description,
		defaultValue: "public",
		icon: "megaphone",
		choices: [
			{ value: "public", label: "Public", description: "Cross-post for anyone", icon: "megaphone" },
			{ value: "unlisted", label: "Quiet public", description: "Cross-post, but keep it out of search and trends", icon: "moon" },
			{ value: "private", label: "Followers", description: "Cross-post to your followers only", icon: "lock" },
			{ value: "off", label: "Don't cross-post", icon: "nosign" }
		]
	};
}

// The audience for a cross-post, or null for none.
function crossPostTo(draft) {
	const audience = draft.attributeValues?.mastodon;
	return mastodonSettings() && ["public", "unlisted", "private"].includes(audience) ? audience : null;
}

// A toot is what's needed to make, retry or change a cross-post. "uris" are the posts it stands for, "media" the ids of
// their photos on Mastodon in the same order, and "alts" the descriptions.
//
// Returns null when it's posted, or what went wrong. The key makes Mastodon ignore repeats, so trying again is safe.
async function tryMastodon(toot) {
	const mastodon = mastodonSettings();
	if (!mastodon) {
		return "Cross-posting is turned off.";
	}
	const limits = await mastodonLimits();
	let problem = null;
	for (const wait of [0, 1000, 3000]) {
		await sleep(wait);
		try {
			const json = { status: tootText(toot, limits), visibility: toot.visibility };
			if (toot.media.length > 0) {
				json.media_ids = toot.media;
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
				const id = (await readJson(response))?.id;
				if (id) {
					saveCopy({ ...toot, id: String(id) });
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

// The text and a link. Text that doesn't fit is cut.
function tootText(toot, limits) {
	const link = `🔗 ${toot.uris[0]}`;
	const characters = Math.max(100, limits.characters - [...toot.warning].length);
	const room = characters - countCharacters(link, limits.urlCharacters) - 2;
	return [shorten(toot.text.trim(), room, limits.urlCharacters), link].filter(part => part).join("\n\n");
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

// Which cross-post goes with which post, so that edits and deletions reach both.
function copyFor(uri) {
	return Object.values(readStored("toots")).find(copy => copy.uris.includes(uri)) ?? null;
}

function saveCopy(copy) {
	const others = Object.entries(readStored("toots")).filter(([id]) => id != copy.id);
	setItem("toots", JSON.stringify(Object.fromEntries([...others, [copy.id, copy]].slice(-MAX_COPIES))));
}

function dropCopy(id) {
	setItem("toots", JSON.stringify(Object.fromEntries(Object.entries(readStored("toots")).filter(([key]) => key != id))));
}

// Changes a cross-post to match "copy". Returns null, or what went wrong.
async function updateCopy(copy) {
	const mastodon = mastodonSettings();
	if (!mastodon) {
		return "cross-posting is turned off in this feed's settings.";
	}
	const limits = await mastodonLimits();
	const json = { status: tootText(copy, limits), media_ids: copy.media, spoiler_text: copy.warning, sensitive: copy.warning != "" };
	if (copy.media.length > 0) {
		json.media_attributes = copy.media.map((id, index) => ({ id: id, description: shorten(copy.alts[index] ?? "", limits.altCharacters) }));
	}
	try {
		const response = await fetch.put(`${mastodon.url}/api/v1/statuses/${copy.id}`, { headers: mastodon.headers, json: json }).response();
		if (response.status == 404) {
			dropCopy(copy.id);
			return null;   // it was deleted on Mastodon, so there's nothing to keep up to date
		}
		if (!response.ok) {
			return await mastodonProblem(response);
		}
		saveCopy(copy);
		return null;
	}
	catch (error) {
		console.log(`edit on Mastodon failed: ${error}`);
		return "the connection failed.";
	}
}

// Follows an edited post: its text and warning, and the description of its photo. In a cross-post of several, the text
// belongs to the first one. Returns null when there's nothing to do or it worked, or what went wrong.
async function editCopy(uri, text, warning, alt = null) {
	const change = toot => {
		const index = toot.uris.indexOf(uri);
		return {
			...toot,
			text: index == 0 ? text : toot.text,
			warning: index == 0 ? warning : toot.warning,
			alts: toot.alts.map((old, at) => at == index && alt != null ? alt : old)
		};
	};
	const waiting = readPending();
	for (const [key, entry] of Object.entries(waiting)) {
		if (entry.toot.uris.includes(uri)) {
			savePending(key, { ...entry, toot: change(entry.toot) });
		}
	}
	const copy = copyFor(uri);
	if (!copy) {
		return null;
	}
	const changed = change(copy);
	return JSON.stringify(changed) == JSON.stringify(copy) ? null : await updateCopy(changed);
}

// Cross-posts that didn't work yet, by the address of their first post.
function readPending() {
	return Object.fromEntries(Object.entries(readStored("waitingToots")).filter(([, entry]) => Date.now() - entry.savedAt < PENDING_LIFETIME));
}

function savePending(uri, entry) {
	const others = Object.entries(readPending()).filter(([key]) => key != uri);
	setItem("waitingToots", JSON.stringify(Object.fromEntries(entry ? [...others, [uri, entry]] : others)));
}

// Makes the cross-post, and remembers it for another try if that fails. Returns null, or what went wrong.
async function crossPost(toot) {
	const problem = await tryMastodon(toot);
	savePending(toot.uris[0], problem ? { toot: toot, problem: problem, savedAt: Date.now() } : null);
	return problem;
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

// ---- Emoji ----

function sameEmoji(a, b) {
	return a.replaceAll("\uFE0F", "") == b.replaceAll("\uFE0F", "");
}

function unique(list) {
	const result = [];
	for (const emoji of list) {
		if (!result.some(other => sameEmoji(other, emoji))) {
			result.push(emoji);
		}
	}
	return result;
}

function recentEmoji() {
	try {
		const list = JSON.parse(getItem("recents") ?? "[]");
		return Array.isArray(list) ? list : [];
	}
	catch (error) {
		return [];
	}
}

function saveRecents(list) {
	setItem("recents", JSON.stringify(unique(list).slice(0, MAX_RECENTS)));
}

function pickerEmoji() {
	const chosen = ((favorites ?? "").match(new RegExp(EMOJI, "gu")) ?? []);
	return unique([...recentEmoji(), ...chosen]).slice(0, MAX_CHOICES);
}


// Start the picker with the emoji already in use on this status.lol page. It's a nicety, so it never gets in the way.
async function seedRecents() {
	try {
		const response = await withTimeout(request(fetch(`${addressUrl(cleanAddress())}/statuses`)), LIST_TIMEOUT);
		const whole = new RegExp(`^${EMOJI}$`, "u");
		saveRecents((response.statuses ?? []).slice(0, 100).map(status => status.emoji ?? "").filter(emoji => whole.test(emoji)));
	}
	catch (error) {
		console.log(`couldn't read earlier statuses: ${error}`);
	}
}

let loadedEmoji = null;

function emojiList() {
	if (loadedEmoji == null) {
		loadedEmoji = require("emoji.json") || [];
	}
	return loadedEmoji;
}

function emojiLabel(emoji) {
	const entry = emojiList().find(row => sameEmoji(row[0], emoji));
	return entry ? `${emoji} ${entry[1]}` : emoji;
}

// Everyday words that should find the obvious emoji first, whatever the official names say.
const FAVORED = {
	coffee: "☕", tea: "🍵", heart: "❤️", love: "❤️", happy: "😀", sad: "😢", lol: "😂", sleep: "😴", tired: "😴",
	sick: "🤒", angry: "😠", rain: "🌧️", sun: "☀️", snow: "❄️", party: "🎉", music: "🎵", book: "📚", reading: "📚",
	work: "💻", computer: "💻", phone: "📱", game: "🎮", movie: "🍿", tv: "📺", photo: "📷", dog: "🐶", cat: "🐱",
	food: "🍽️", beer: "🍺", home: "🏠", car: "🚗", walk: "🚶", idea: "💡", yes: "✅", no: "❌"
};

// Lower is better: the obvious one, the exact name, words in the name (shorter names first), then keywords.
function matchRank(query, emoji, name, keywords) {
	const lowerName = name.toLowerCase();
	const nameWords = ` ${lowerName} `;
	const keyWords = ` ${keywords} `;
	if (Object.hasOwn(FAVORED, query) && sameEmoji(FAVORED[query], emoji)) { return 0; }
	if (lowerName == query) { return 1; }
	if (nameWords.includes(` ${query} `)) { return 100 + name.length; }
	if (nameWords.includes(` ${query}`)) { return 200 + name.length; }
	if (keyWords.includes(` ${query} `)) { return 300; }
	if (keyWords.includes(` ${query}`)) { return 400; }
	return null;
}

// ---- omg.lol ----

function cleanAddress() {
	const name = address.trim().toLowerCase()
		.replace(/^https?:\/\//, "").replace(/^@/, "").replace(/\/.*$/, "").replace(/(?:@omg|\.omg|\.status)\.lol$/, "");
	if (!name) {
		throw userError("Enter your omg.lol address in this feed's settings.");
	}
	return name;
}

function addressUrl(name) {
	return `${site}/address/${encodeURIComponent(name)}`;
}

function authHeaders() {
	if (!api_key.trim()) {
		throw userError("Enter your omg.lol API key in this feed's settings.");
	}
	return { "Authorization": `Bearer ${api_key.trim()}` };
}

async function request(pending) {
	const response = await pending.response();
	return readAnswer(response, await readJson(response));
}

async function readJson(response) {
	try {
		return await response.json();
	}
	catch (error) {
		console.log(`the server didn't answer with JSON: ${error}`);
		return null;
	}
}

function readAnswer(response, json) {
	if (response.ok && json?.request?.success === true) {
		return json.response ?? {};
	}
	if (response.status == 401 || response.status == 403) {
		throw userError("omg.lol didn't accept that API key for this address. Check both in this feed's settings.");
	}
	const message = plainText(json?.response?.message);
	throw userError(message ? `omg.lol said: ${message}` : `omg.lol had a problem (${response.status}). Try again in a bit.`);
}

// Creates the status and returns its id. Statuses are public right away, so when the answer gets lost, look for the
// status before reporting a failure. Otherwise trying again would post it twice.
async function postStatus(name, body) {
	const startedAt = Date.now();
	let failure;
	try {
		const response = await fetch.post(`${addressUrl(name)}/statuses`, { headers: authHeaders(), json: body }).response();
		const json = await readJson(response);
		if (response.status < 500 && json != null) {
			return readAnswer(response, json).id;   // a clear yes or no
		}
		failure = userError(`omg.lol had a problem (${response.status}), and your status wasn't posted. Try again in a bit.`);
	}
	catch (error) {
		if (error.userMessage) {
			throw error;
		}
		console.log(`post failed: ${error}`);
		failure = userError("Couldn't reach omg.lol, and your status wasn't posted. Try again.");
	}

	let statuses;
	try {
		await sleep(1000);
		statuses = (await withTimeout(request(fetch(`${addressUrl(name)}/statuses`)), LIST_TIMEOUT)).statuses ?? [];
	}
	catch (error) {
		throw userError("Lost the connection to omg.lol. Check your status.lol page before trying again, in case it was posted.");
	}
	const lastId = getItem("lastId");
	const match = statuses.find(status => status.id != lastId
		&& Number(status.created) * 1000 > startedAt - SAME_POST_WINDOW
		&& squeeze(status.content) == squeeze(body.content)
		&& (!body.emoji || sameEmoji(status.emoji ?? "", body.emoji)));
	if (match) {
		return match.id;
	}
	throw failure;
}

function squeeze(text) {
	return (text ?? "").replace(/\s+/g, " ").trim();
}

// Resolves the timer instead of throwing from it: Tapestry treats an error from a leftover timer as a broken connector.
async function withTimeout(promise, ms) {
	const tooLong = {};
	const result = await Promise.race([promise, sleep(ms).then(() => tooLong)]);
	if (result === tooLong) {
		throw new Error("omg.lol took too long to answer");
	}
	return result;
}

function plainText(value) {
	return typeof value == "string" ? value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() : "";
}

function userError(message) {
	const error = new Error(message);
	error.userMessage = message;
	return error;
}
