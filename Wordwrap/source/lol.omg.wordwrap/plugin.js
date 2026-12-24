// lol.omg.wordwrap
//
// Posts to a Wordwrap journal (https://api.omg.lol/#wordwrap). Your own entries only appear in the timeline when that
// setting is on.

const TIMELINE_ENTRIES = 50;
const LIST_TIMEOUT = 5000;
const SAME_POST_WINDOW = 5 * 60 * 1000;

// ---- Tapestry interface ----

async function verify() {
	const name = cleanAddress();
	const info = await request(fetch(`${addressUrl(name)}/info`, { headers: authHeaders() }));

	// omg.lol answers for anyone's address. Only the owner's key gets the private details.
	if (info.owner == null && info.expiration?.will_expire == null) {
		throw userError(`That API key doesn't belong to ${name}.omg.lol.`);
	}
	await listEntries(name);
	await checkMastodon();

	const icon = pictureUrl(name);
	return {
		displayName: name + " on Wordwrap",
		icon: icon,
		accountIdentity: Identity.create(name, `${name}.wordwrap.lol`, icon)
	};
}

async function load() {
	if (!showsEntries()) {
		return [];
	}
	const name = cleanAddress();
	return (await listEntries(name)).filter(entry => entry.published).slice(0, TIMELINE_ENTRIES).map(entry => {
		const item = entryItem(name, entry);
		addNotes(item);
		return item;
	});
}

function showsEntries() {
	return typeof show_entries != "undefined" && show_entries == "on";
}

async function performAction(actionId, target, actionValue) {
	if (actionId == "newEntry") {
		return newDraft();
	}
	else if (actionId == "send") {
		return await sendDraft(target);
	}
	else if (actionId == "editEntry") {
		return editDraft(await getEntry(cleanAddress(), entryId(target)));
	}
	else if (actionId == "editLatest") {
		const latest = (await listEntries(cleanAddress()))[0];
		if (!latest) {
			throw userError("There aren't any entries to edit yet.");
		}
		return editDraft(latest);
	}
	else if (actionId == "saveEdit") {
		return await saveEdit(target);
	}
	else if (actionId == "deleteEntry") {
		return await deleteEntry(target);
	}
	else if (actionId == "retryMastodon") {
		return await retryMastodon(target);
	}
	throw new Error(`actionId "${actionId}" not implemented`);
}

// ---- Composing ----

// The warning is only used on Mastodon.
function composerFields() {
	return {
		body: { placeholder: "Write your entry", availability: "required" },
		contentWarning: CONTENT_WARNING
	};
}

// Wordwrap's own cross-posting, for when this connector's isn't set up.
function siteMastodonAttribute(choices) {
	return {
		name: "mastodon",
		label: "Mastodon",
		description: "Uses the account connected in your Wordwrap settings.",
		defaultValue: "auto",
		icon: "megaphone",
		choices: choices
	};
}

const CROSS_POST = { value: "on", label: "Cross-post", description: "Post this one to Mastodon", icon: "checkmark" };

function whenAttribute(value) {
	return {
		name: "when",
		label: "Publish",
		defaultValue: value,
		icon: "globe",
		choices: [
			{ value: "publish", label: "Published", description: "Anyone can read it", icon: "globe" },
			{ value: "draft", label: "Draft", description: "Only you can see it, on Wordwrap", icon: "doc" }
		]
	};
}

function repliesAttribute(value) {
	return {
		name: "replies",
		label: "Replies",
		defaultValue: value,
		icon: "bubble.left",
		choices: [
			{ value: "on", label: "Allow replies", description: "Other Wordwrap members can reply", icon: "bubble.left" },
			{ value: "off", label: "No replies", icon: "nosign" }
		]
	};
}

function newDraft() {
	const draft = Draft.create();
	draft.header = `New entry for ${cleanAddress()}`;
	draft.rules = {
		fields: composerFields(),
		attributes: [ whenAttribute("publish"), repliesAttribute("on") ]
	};
	if (mastodonSettings()) {
		draft.rules.attributes.push(mastodonAttribute("Adds a link to the entry. Drafts aren't cross-posted."));
	}
	else {
		draft.rules.attributes.push(siteMastodonAttribute([
			{ value: "auto", label: "My usual setting", description: "Follows your Wordwrap settings", icon: "megaphone" },
			CROSS_POST,
			{ value: "off", label: "Wordwrap only", description: "Don't send this one to Mastodon", icon: "nosign" }
		]));
	}
	draft.metadata = { key: crypto.randomUUID() };
	draft.actions.add("send");
	return draft;
}

async function sendDraft(draft) {
	const name = cleanAddress();
	const values = draft.attributeValues ?? {};
	const text = entryText(draft);
	const warning = (draft.contentWarning ?? "").trim();

	const body = { text: text, published: values.when != "draft", allow_replies: values.replies != "off" };
	if (!mastodonSettings()) {
		if (values.mastodon == "on" || values.mastodon == "off") {
			body.mastodon = values.mastodon == "on";
		}
	}
	else if (body.published) {
		body.mastodon = false;   // this connector does the cross-posting, or was told not to
	}
	if (warning) {
		body.content_warning = warning;
	}
	const entry = await postEntry(name, body);
	if (!entry?.entry) {
		return;
	}
	setItem("lastEntry", entry.entry);
	if (entry.published) {
		return await share(entryItem(name, entry), draft, text, warning);
	}
}

// The entry is public now, so trouble with Mastodon is a note on it, never a failed post.
async function share(item, draft, text, warning) {
	const audience = crossPostTo(draft);
	const problem = audience && await crossPost({
		key: draft.metadata?.key ?? crypto.randomUUID(), visibility: audience, text: text, warning: warning, uris: [item.uri], media: [], alts: []
	});
	if (problem || showsEntries()) {
		addNotes(item);
		return [item];
	}
}

function addNotes(item) {
	const entry = readPending()[item.uri];
	if (entry) {
		item.annotations = [Annotation.createWithText(`Not on Mastodon yet: ${entry.problem}`)];
		item.actions.add("retryMastodon");
	}
}

async function retryMastodon(item) {
	const entry = readPending()[item.uri];
	if (!entry) {
		throw userError("There's nothing left to cross-post for this entry.");
	}
	const problem = await crossPost(entry.toot);
	if (problem) {
		throw userError(`Still not on Mastodon: ${problem}`);
	}
	if (!showsEntries()) {
		return Item.delete(item.uri);   // it was only in the timeline to show the note
	}
	item.annotations = [];
	item.actions.delete("retryMastodon");
	return item;
}

// Wordwrap keeps spaces and line breaks as they are, so only blank lines around the entry are dropped.
function entryText(draft) {
	const text = (draft.body ?? "").replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
	if (!text) {
		throw userError("Write something first.");
	}
	return text;
}

// ---- Editing ----

function editDraft(entry) {
	const draft = Draft.create();
	const warning = entry.content_warning ?? "";
	draft.header = entry.published ? "Edit entry" : "Edit draft";
	draft.body = entry.text ?? "";
	draft.contentWarning = warning;
	draft.rules = {
		fields: composerFields(),
		attributes: [
			whenAttribute(entry.published ? "publish" : "draft"),
			repliesAttribute(entry.allow_replies ? "on" : "off")
		]
	};
	if (!entry.published && mastodonSettings()) {
		draft.rules.attributes.push(mastodonAttribute("Used when you publish this draft."));
	}
	else if (entry.mastodon) {
		draft.rules.attributes.push(siteMastodonAttribute([
			{ value: "auto", label: "Leave as it is", description: "It's on Mastodon", icon: "megaphone" },
			{ value: "off", label: "Take off Mastodon", description: "Keep it on Wordwrap only", icon: "nosign" }
		]));
	}
	else if (!mastodonSettings()) {
		draft.rules.attributes.push(siteMastodonAttribute([
			{ value: "auto", label: "Leave as it is", description: "Follows Wordwrap", icon: "megaphone" },
			CROSS_POST
		]));
	}
	draft.metadata = {
		key: crypto.randomUUID(),
		entry: String(entry.entry),
		text: entry.text ?? "",
		warning: warning,
		published: entry.published ? "publish" : "draft",
		replies: entry.allow_replies ? "on" : "off"
	};
	draft.actions.add("saveEdit");
	return draft;
}

// Sends only what changed, so anything else set on Wordwrap stays.
async function saveEdit(draft) {
	const name = cleanAddress();
	const original = draft.metadata;
	const values = draft.attributeValues ?? {};
	const changes = {};

	const text = entryText(draft);
	if (draft.body != original.text && text != original.text) {
		changes.text = text;
	}
	const warning = (draft.contentWarning ?? "").trim();
	if (warning != original.warning.trim()) {
		changes.content_warning = warning || false;
	}
	if (values.when && values.when != original.published) {
		changes.published = values.when == "publish";
	}
	if (values.mastodon == "on" || (values.mastodon == "off" && !mastodonSettings())) {
		changes.mastodon = values.mastodon == "on";
	}
	else if (mastodonSettings() && (changes.published || (values.mastodon == "off" && original.published == "publish"))) {
		changes.mastodon = false;   // this connector does the cross-posting
	}
	if (values.replies && values.replies != original.replies) {
		changes.allow_replies = values.replies == "on";
	}
	let entry = { entry: original.entry, published: original.published == "publish" };
	if (Object.keys(changes).length > 0) {
		const response = await steady(fetch.patch(entryUrl(name, original.entry), { headers: authHeaders(), json: changes }));
		entry = readAnswer(response, await readJson(response)).entry ?? entry;
	}
	if (!entry.created) {
		entry = await getEntry(name, original.entry);
	}
	const item = entryItem(name, entry);

	if (changes.published) {
		return await share(item, draft, entry.text, warning);
	}
	// Saving again repeats the same change, so an error is safe here and keeps the composer open for it.
	const problem = entry.published ? await editCopy(item.uri, entry.text, warning) : await removeCopy(item.uri);
	if (problem) {
		throw userError(`Your entry is updated, but the Mastodon copy isn't: ${problem} Tap Save to try again.`);
	}
	addNotes(item);
	return entry.published ? [item] : [Item.delete(item.uri)];   // drafts aren't shown in the timeline
}

async function deleteEntry(item) {
	const problem = await removeCopy(item.uri);
	if (problem) {
		throw userError(`Nothing was deleted from Wordwrap. The Mastodon copy couldn't be removed: ${problem}`);
	}
	const response = await steady(fetch.delete(entryUrl(cleanAddress(), entryId(item)), { headers: authHeaders() }));
	if (response.status != 404) {   // 404: it's gone already
		readAnswer(response, await readJson(response));
	}
	return Item.delete(item.uri);
}

// For requests that can be repeated without harm.
async function steady(pending) {
	try {
		return await pending.response();
	}
	catch (error) {
		console.log(`request failed: ${error}`);
		throw userError("Lost the connection to omg.lol. It's safe to try again.");
	}
}

// ---- Entries ----

function entryItem(name, entry) {
	const item = Item.createWithUriDate(entry.url || `https://${name}.wordwrap.lol/${entry.entry}`, new Date(entry.created));
	item.body = paragraphs(entry.text);
	if (entry.content_warning) {
		item.contentWarning = entry.content_warning;
	}
	item.author = Identity.create(name, `${name}.wordwrap.lol`, pictureUrl(name));
	item.metadata = { entry: String(entry.entry) };
	item.actions.add("editEntry");
	item.actions.add("deleteEntry");
	return item;
}

function entryId(item) {
	return item.metadata?.entry ?? item.uri.split("/").at(-1);
}

async function getEntry(name, id) {
	return (await request(fetch(entryUrl(name, id), { headers: authHeaders() }))).entry;
}

function entryUrl(name, id) {
	return `${addressUrl(name)}/wordwrap/entries/${encodeURIComponent(id)}`;
}

// Newest first, drafts included.
async function listEntries(name) {
	const entries = (await request(fetch(`${addressUrl(name)}/wordwrap/entries`, { headers: authHeaders() }))).entries;
	return (Array.isArray(entries) ? entries : []).sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
}

// Creates the entry. It can be public right away, so when the answer gets lost, look for the entry before reporting a
// failure. Otherwise trying again would post it twice.
async function postEntry(name, body) {
	const startedAt = Date.now();
	let failure;
	try {
		const response = await fetch.post(`${addressUrl(name)}/wordwrap/entries`, { headers: authHeaders(), json: body }).response();
		const json = await readJson(response);
		if (response.status < 500 && json != null) {
			return readAnswer(response, json).entry;   // a clear yes or no
		}
		failure = userError(`omg.lol had a problem (${response.status}), and your entry wasn't saved. Try again in a bit.`);
	}
	catch (error) {
		if (error.userMessage) {
			throw error;
		}
		console.log(`post failed: ${error}`);
		failure = userError("Couldn't reach omg.lol, and your entry wasn't saved. Try again.");
	}

	let entries;
	try {
		await sleep(1000);
		entries = await withTimeout(listEntries(name), LIST_TIMEOUT);
	}
	catch (error) {
		throw userError("Lost the connection to omg.lol. Check your Wordwrap before trying again, in case it was saved.");
	}
	const lastEntry = getItem("lastEntry");
	const match = entries.find(entry => entry.entry != lastEntry
		&& Date.parse(entry.created) > startedAt - SAME_POST_WINDOW
		&& entry.published === body.published
		&& squeeze(entry.text) == squeeze(body.text));
	if (match) {
		return match;
	}
	throw failure;
}

// ---- Mastodon ----

const DEFAULT_LIMITS = { characters: 500, urlCharacters: 23, photos: 4, altCharacters: 1500 };
const LIMITS_LIFETIME = 24 * 60 * 60 * 1000;
const PENDING_LIFETIME = 20 * 60 * 60 * 1000;   // Mastodon deletes unused uploads after about a day
const MAX_COPIES = 200;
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
	return Object.values(readStored("copies")).find(copy => copy.uris.includes(uri)) ?? null;
}

function saveCopy(copy) {
	const others = Object.entries(readStored("copies")).filter(([id]) => id != copy.id);
	setItem("copies", JSON.stringify(Object.fromEntries([...others, [copy.id, copy]].slice(-MAX_COPIES))));
}

function dropCopy(id) {
	setItem("copies", JSON.stringify(Object.fromEntries(Object.entries(readStored("copies")).filter(([key]) => key != id))));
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

// Takes a post out of its cross-post, and deletes the cross-post if nothing is left. Returns null, or what went wrong.
async function removeCopy(uri) {
	const without = toot => {
		const kept = toot.uris.map((other, index) => index).filter(index => toot.uris[index] != uri);
		return { ...toot, uris: kept.map(index => toot.uris[index]), media: kept.map(index => toot.media[index]), alts: kept.map(index => toot.alts[index]) };
	};
	for (const [key, entry] of Object.entries(readPending())) {
		if (entry.toot.uris.includes(uri)) {
			const toot = without(entry.toot);
			savePending(key, null);
			if (toot.uris.length > 0) {
				savePending(toot.uris[0], { ...entry, toot: toot });
			}
		}
	}
	const copy = copyFor(uri);
	const mastodon = mastodonSettings();
	if (!copy || !mastodon) {
		return null;
	}
	if (copy.uris.length > 1) {
		return await updateCopy(without(copy));
	}
	try {
		const response = await fetch.delete(`${mastodon.url}/api/v1/statuses/${copy.id}`, { headers: mastodon.headers }).response();
		if (!response.ok && response.status != 404) {
			return await mastodonProblem(response);
		}
		dropCopy(copy.id);
		return null;
	}
	catch (error) {
		console.log(`delete on Mastodon failed: ${error}`);
		return "the connection failed.";
	}
}

// Cross-posts that didn't work yet, by the address of their first post.
function readPending() {
	return Object.fromEntries(Object.entries(readStored("pending")).filter(([, entry]) => Date.now() - entry.savedAt < PENDING_LIFETIME));
}

function savePending(uri, entry) {
	const others = Object.entries(readPending()).filter(([key]) => key != uri);
	setItem("pending", JSON.stringify(Object.fromEntries(entry ? [...others, [uri, entry]] : others)));
}

// Makes the cross-post, and remembers it for another try if that fails. Returns null, or what went wrong.
async function crossPost(toot) {
	const problem = await tryMastodon(toot);
	savePending(toot.uris[0], problem ? { toot: toot, problem: problem, savedAt: Date.now() } : null);
	return problem;
}

// ---- omg.lol ----

function pictureUrl(name) {
	return `https://profiles.cache.lol/${encodeURIComponent(name)}/picture`;
}

function paragraphs(text) {
	return escapeHtml(text ?? "")
		.replace(/https?:\/\/[^\s<]*[^\s<.,;:!?)\]]/g, url => `<a href="${url}">${url}</a>`)
		.split(/(?:\r?\n){2,}/).map(part => `<p>${part.replace(/\r?\n/g, "<br/>")}</p>`).join("");
}

function cleanAddress() {
	const name = address.trim().toLowerCase()
		.replace(/^https?:\/\//, "").replace(/^@/, "").replace(/\/.*$/, "").replace(/(?:@omg|\.omg|\.wordwrap)\.lol$/, "");
	if (!name) {
		throw userError("Enter your omg.lol address in this feed's settings.");
	}
	return name;
}

function escapeHtml(text) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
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

function readStored(name) {
	try {
		const value = JSON.parse(getItem(name) ?? "{}");
		return value && typeof value == "object" ? value : {};
	}
	catch (error) {
		return {};
	}
}

// Optional settings start as "off", because Tapestry may insist on something in every box. It can also hand over an empty
// setting as the word "null".
function setting(value) {
	const text = typeof value == "string" ? value.trim() : "";
	return ["off", "none", "null", "undefined"].includes(text.toLowerCase()) ? "" : text;
}
