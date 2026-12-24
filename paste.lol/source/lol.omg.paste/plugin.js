// lol.omg.paste
//
// Posts to a paste.lol pastebin (https://api.omg.lol/#pastebin).

const TIMELINE_PASTES = 30;
const PREVIEW_LENGTH = 1500;

// ---- Tapestry interface ----

async function verify() {
	const name = cleanAddress();
	const info = await request(fetch(`${addressUrl(name)}/info`, { headers: authHeaders() }));

	// omg.lol answers for anyone's address. Only the owner's key gets the private details.
	if (info.owner == null && info.expiration?.will_expire == null) {
		throw userError(`That API key doesn't belong to ${name}.omg.lol.`);
	}
	const icon = pictureUrl(name);
	return {
		displayName: name + " on paste.lol",
		icon: icon,
		accountIdentity: Identity.create(name, `${name}.paste.lol`, icon)
	};
}

async function load() {
	if (!showsPastes()) {
		return [];
	}
	const name = cleanAddress();
	return (await listPastes(name)).slice(0, TIMELINE_PASTES).map(paste => pasteItem(name, paste));
}

function showsPastes() {
	return typeof show_pastes == "undefined" || show_pastes != "off";
}

async function performAction(actionId, target, actionValue) {
	if (actionId == "newPaste") {
		return newDraft();
	}
	else if (actionId == "send") {
		return await sendDraft(target);
	}
	else if (actionId == "editPaste") {
		const name = cleanAddress();
		const paste = (await listPastes(name)).find(other => other.title == pasteTitle(target));
		if (!paste) {
			throw userError("That paste isn't there anymore.");
		}
		return await editDraft(name, paste);
	}
	else if (actionId == "editLatest") {
		const name = cleanAddress();
		const latest = (await listPastes(name))[0];
		if (!latest) {
			throw userError("There aren't any pastes to edit yet.");
		}
		return await editDraft(name, latest);
	}
	else if (actionId == "saveEdit") {
		return await saveEdit(target);
	}
	else if (actionId == "deletePaste") {
		await removePaste(cleanAddress(), pasteTitle(target));
		return Item.delete(target.uri);
	}
	throw new Error(`actionId "${actionId}" not implemented`);
}

// ---- Composing ----

function listedAttribute(value) {
	return {
		name: "listed",
		label: "Visibility",
		defaultValue: value,
		icon: "link",
		choices: [
			{ value: "off", label: "Unlisted", description: "Anyone with the link can read it", icon: "link" },
			{ value: "on", label: "Listed", description: "Also shown on your paste.lol page", icon: "globe" }
		]
	};
}

function newDraft() {
	const draft = Draft.create();
	draft.header = `New paste for ${cleanAddress()}`;
	draft.rules = {
		fields: {
			title: { placeholder: "Name (optional), like notes.md", availability: "always" },
			body: { placeholder: "Paste or type your text", availability: "required" }
		},
		attributes: [ listedAttribute("off") ]
	};
	draft.metadata = { title: defaultTitle(new Date()) };   // made now, so that trying again uses the same name
	draft.actions.add("send");
	return draft;
}

async function sendDraft(draft) {
	const name = cleanAddress();
	const content = pasteContent(draft);
	const title = cleanTitle(draft.title ?? "") || (draft.metadata?.title ?? defaultTitle(new Date()));
	const listed = draft.attributeValues?.listed == "on";

	// Saving a paste under a name that's in use replaces the old one, so check first. The same text means that an
	// earlier try did get through.
	const taken = (await listPastes(name)).find(paste => paste.title.toLowerCase() == title.toLowerCase());
	if (taken && plainLines(taken.content) != content) {
		throw userError(`You already have a paste named ${taken.title}. Use another name, or edit that one instead.`);
	}
	const saved = taken ? taken.title : await savePaste(name, title, content, listed);
	if (taken) {
		await setListed(name, saved, content, listed);
	}
	if (showsPastes()) {
		return [pasteItem(name, { title: saved, content: content, modified_on: Date.now() / 1000 })];
	}
}

// Spaces and line breaks matter in a paste, so the text stays exactly as it was typed.
function pasteContent(draft) {
	const content = plainLines(draft.body);
	if (!content.trim()) {
		throw userError("Write something first.");
	}
	return content;
}

function plainLines(text) {
	return (text ?? "").replace(/\r\n?/g, "\n");
}

// The name becomes the end of the web address.
function cleanTitle(text) {
	return text.trim().normalize("NFD").replace(/\p{M}/gu, "").replace(/['’]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-*\.-*/g, ".").replace(/^[-.]+|[-.]+$/g, "").toLowerCase();
}

function defaultTitle(date) {
	const two = number => String(number).padStart(2, "0");
	return `paste-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

// ---- Editing ----

async function editDraft(name, paste) {
	const listed = await isListed(name, paste.title) ? "on" : "off";
	const draft = Draft.create();
	draft.header = `Edit ${paste.title}`;
	draft.body = plainLines(paste.content);
	draft.rules = {
		fields: { body: { placeholder: "Your text", availability: "required" } },
		attributes: [ listedAttribute(listed) ]
	};
	draft.metadata = { title: paste.title, content: plainLines(paste.content), listed: listed };
	draft.actions.add("saveEdit");
	return draft;
}

async function saveEdit(draft) {
	const name = cleanAddress();
	const original = draft.metadata;
	const content = pasteContent(draft);
	const listed = (draft.attributeValues?.listed ?? original.listed) == "on";

	if (content != original.content || listed != (original.listed == "on")) {
		await savePaste(name, original.title, content, listed);
	}
	if (showsPastes()) {
		return [pasteItem(name, { title: original.title, content: content, modified_on: Date.now() / 1000 })];
	}
}

// ---- Pastes ----

function pasteItem(name, paste) {
	const item = Item.createWithUriDate(paste.url || `https://${name}.paste.lol/${encodeURIComponent(paste.title)}`, new Date(Number(paste.modified_on) * 1000));
	const content = plainLines(paste.content);
	const preview = content.length > PREVIEW_LENGTH ? content.slice(0, PREVIEW_LENGTH) + "…" : content;
	item.title = paste.title;
	item.body = paragraphs(preview);
	item.author = Identity.create(name, `${name}.paste.lol`, pictureUrl(name));
	item.metadata = { title: paste.title };
	item.actions.add("editPaste");
	item.actions.add("deletePaste");
	return item;
}

function pasteTitle(item) {
	return item.metadata?.title ?? decodeURIComponent(item.uri.split("/").at(-1));
}

// Newest first, unlisted ones included.
async function listPastes(name) {
	const pastes = (await request(fetch(`${addressUrl(name)}/pastebin`, { headers: authHeaders() }))).pastebin;
	return (Array.isArray(pastes) ? pastes : []).sort((a, b) => Number(b.modified_on) - Number(a.modified_on));
}

// Without a key, omg.lol only gives the listed ones.
async function isListed(name, title) {
	const pastes = (await request(fetch(`${addressUrl(name)}/pastebin`))).pastebin;
	return Array.isArray(pastes) && pastes.some(paste => paste.title == title);
}

// Creates or replaces a paste, and returns its name. Doing it again gives the same result, so it's always safe to retry.
async function savePaste(name, title, content, listed) {
	const json = { title: title, content: content };
	if (listed) {
		json.listed = true;   // left out otherwise, because other apps found that's how to keep one unlisted
	}
	const response = await steady(fetch.post(`${addressUrl(name)}/pastebin/`, { headers: authHeaders(), json: json }));
	const saved = readAnswer(response, await readJson(response)).title || title;
	await setListed(name, saved, content, listed);
	return saved;
}

// Saving doesn't always change whether a paste is listed. To take one off the list, it's deleted and made again.
async function setListed(name, title, content, listed) {
	if (await showsAs(name, title, listed)) {
		return;
	}
	const url = `${addressUrl(name)}/pastebin/`;
	if (!listed) {
		await removePaste(name, title);
	}
	const json = { title: title, content: content, ...(listed ? { listed: true } : {}) };
	try {
		const response = await steady(fetch.post(url, { headers: authHeaders(), json: json }));
		readAnswer(response, await readJson(response));
	}
	catch (error) {
		throw listed ? error : userError(`${error.userMessage ?? "Something went wrong."} Your paste was taken down to unlist it and isn't back up yet. Your text is still here, so try again.`);
	}
	if (!await showsAs(name, title, listed)) {
		throw userError(`Your paste is saved, but omg.lol still shows it as ${listed ? "unlisted" : "listed"}. Change that on paste.lol.`);
	}
}

// A change can take a moment to show, so this looks twice.
async function showsAs(name, title, listed) {
	if (await isListed(name, title) == listed) {
		return true;
	}
	await sleep(1500);
	return await isListed(name, title) == listed;
}

async function removePaste(name, title) {
	const response = await steady(fetch.delete(`${addressUrl(name)}/pastebin/${encodeURIComponent(title)}`, { headers: authHeaders() }));
	if (response.status != 404) {   // 404: it's gone already
		readAnswer(response, await readJson(response));
	}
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
		.replace(/^https?:\/\//, "").replace(/^@/, "").replace(/\/.*$/, "").replace(/(?:@omg|\.omg|\.paste)\.lol$/, "");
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

function plainText(value) {
	return typeof value == "string" ? value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() : "";
}

function userError(message) {
	const error = new Error(message);
	error.userMessage = message;
	return error;
}
