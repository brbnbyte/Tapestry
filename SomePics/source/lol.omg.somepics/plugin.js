// lol.omg.somepics
//
// Posts photos to some.pics (https://api.omg.lol/#pics). Your own pics only appear in the timeline when that setting is on.
//
// The documentation only shows photos sent as base64 text inside JSON, which a connector can't make from a picked photo.
// So this first tries to send the photo as a file, and reads the result back, because some.pics can accept a file and
// still damage it. The way that works is remembered. If none does and Mastodon is set up, the photo is uploaded there
// without posting it, read back as bytes, and sent to some.pics the documented way.

const MAX_PHOTOS = 10;
const MAX_PHOTO_BYTES = 20000000;
const MASTODON_PHOTO = { maxBytes: 10000000, maxPixels: 4096 };
const BASE64_CHUNK = 24576;   // a multiple of 3, so the pieces can be joined
const TIMELINE_PICS = 30;
const MAX_TAGS = 30;
const MAX_STORED = 50;
const LIST_TIMEOUT = 20000;
const SEED_TIMEOUT = 8000;
const SAME_POST_WINDOW = 10 * 60 * 1000;

// ---- Tapestry interface ----

async function verify() {
	const name = cleanAddress();
	const info = await request(fetch(`${addressUrl(name)}/info`, { headers: authHeaders() }));

	// omg.lol answers for anyone's address. Only the owner's key gets the private details.
	if (info.owner == null && info.expiration?.will_expire == null) {
		throw userError(`That API key doesn't belong to ${name}.omg.lol.`);
	}
	await checkMastodon();
	await seedTags(name);

	const icon = pictureUrl(name);
	return {
		displayName: name + " on some.pics",
		icon: icon,
		accountIdentity: Identity.create(name, `${name}.some.pics`, icon)
	};
}

async function load() {
	if (!showsPics()) {
		return [];
	}
	const name = cleanAddress();
	return (await listPics(name)).slice(0, TIMELINE_PICS).map(pic => {
		const item = picItem(name, pic);
		addNotes(item);
		return item;
	});
}

function showsPics() {
	return typeof show_pics != "undefined" && show_pics == "on";
}

async function performAction(actionId, target, actionValue) {
	if (actionId == "newPic") {
		return newDraft();
	}
	else if (actionId == "send") {
		return await sendDraft(target);
	}
	else if (actionId == "editPic") {
		// Asking for one pic doesn't give its addresses, so keep the ones in the timeline.
		const pic = await getPic(cleanAddress(), picId(target));
		return editDraft({ ...pic, some_pics_url: target.uri, url: target.attachments?.[0]?.url ?? pic.url });
	}
	else if (actionId == "editLatest") {
		const name = cleanAddress();
		const latest = (await listPics(name))[0];
		if (!latest) {
			throw userError("There aren't any pics to edit yet.");
		}
		return editDraft(latest);
	}
	else if (actionId == "saveEdit") {
		return await saveEdit(target);
	}
	else if (actionId == "saveDetails") {
		return await retryDetails(target);
	}
	else if (actionId == "retryMastodon") {
		return await retryMastodon(target);
	}
	else if (actionId == "deletePic") {
		return await deletePic(target);
	}
	throw new Error(`actionId "${actionId}" not implemented`);
}

async function suggest(match) {
	const query = match.slice(1).toLowerCase();
	if (match[0] != "#") {
		return [];
	}
	return savedTags().filter(tag => tag.toLowerCase().startsWith(query) && !/\s/.test(tag)).map(tag => ({ value: `#${tag}`, label: `#${tag}` }));
}

// ---- Composing ----

function composerRules(maxPhotos) {
	return {
		fields: {
			body: { placeholder: "Add a caption. End with a line like #cars #family to tag it", availability: "always" }
		},
		suggestions: ["#"],
		attachments: {
			slots: { photos: [ { allow: ["image"], max: maxPhotos } ] },
			combinations: [ ["photos"] ]
		},
		media: {
			upload: "deferred",
			supportsAltText: ["image"],
			preferredFormats: { image: ["jpeg", "png"] }
		},
		attributes: []
	};
}

function visibilityAttribute(value) {
	return {
		name: "visibility",
		label: "Visibility",
		defaultValue: value,
		icon: "globe",
		choices: [
			{ value: "public", label: "Public", description: "Shown on some.pics", icon: "globe" },
			{ value: "hidden", label: "Hidden", description: "Uses the some.pics hide option", icon: "eye.slash" }
		]
	};
}

function tagsAttribute(selected) {
	const names = [...selected, ...savedTags().filter(tag => !selected.includes(tag))];
	return {
		name: "tags",
		label: "Tags",
		type: "multiple",
		description: "Pick any that fit. For a new tag, end your caption with a line like #cars #family.",
		defaultValue: selected.join(","),
		icon: "tag",
		choices: names.map(tag => ({ value: tag, label: tag }))
	};
}

function newDraft() {
	const draft = Draft.create();
	draft.header = `New pic for ${cleanAddress()}`;
	draft.rules = composerRules(MAX_PHOTOS);
	draft.rules.attributes = [ visibilityAttribute("public") ];
	if (savedTags().length > 0) {
		draft.rules.attributes.push(tagsAttribute([]));
	}
	if (mastodonSettings()) {
		draft.rules.fields.contentWarning = CONTENT_WARNING;
		draft.rules.attributes.push(mastodonAttribute("One post with up to 4 of the photos, your caption and a link."));
	}
	else {
		draft.rules.attributes.push({
			name: "mastodon",
			label: "Mastodon",
			description: "Uses the account connected to omg.lol. Each photo is its own post.",
			defaultValue: "auto",
			icon: "megaphone",
			choices: [
				{ value: "auto", label: "some.pics only", description: "Unless omg.lol cross-posts it", icon: "nosign" },
				{ value: "on", label: "Cross-post", description: "Have some.pics post it to Mastodon", icon: "megaphone" }
			]
		});
	}
	draft.metadata = { key: crypto.randomUUID() };
	draft.actions.add("send");
	return draft;
}

function photosIn(draft) {
	return (draft.attachments ?? []).filter(attachment => attachment.kind == "media");
}

async function sendDraft(draft) {
	const name = cleanAddress();
	const values = draft.attributeValues ?? {};
	const caption = splitTags(draft.body ?? "");
	const details = { description: caption.body, tags: mergeTags(values.tags, caption.tags), hidden: values.visibility == "hidden" };
	const photos = [];
	for (const attachment of photosIn(draft)) {
		if (!attachment.file) {
			throw userError("A photo couldn't be read. Remove it and add it again.");
		}
		const file = await imageTransform(attachment.file, ["jpeg", "png"], { maxBytes: MAX_PHOTO_BYTES });
		photos.push({ file: file, details: { ...details, alt: (attachment.text ?? "").trim() } });
	}
	if (photos.length == 0) {
		throw userError("Add a photo first.");
	}

	// Send Mastodon its photos before anything is published, so a problem there can stop the post cleanly.
	const audience = crossPostTo(draft);
	if (audience) {
		const limits = await mastodonLimits();
		for (const photo of photos.slice(0, limits.photos)) {
			photo.media = await uploadToMastodon(await imageTransform(photo.file, ["jpeg", "png"], MASTODON_PHOTO), photo.details.alt, limits);
		}
	}

	// The first photo failing is an error, because nothing has been posted yet. After that something is public, so any
	// trouble becomes a note.
	const items = [];
	let missing = null;
	for (const [index, photo] of photos.entries()) {
		let pic;
		try {
			pic = await sendPhoto(name, photo.file, photo.details, photo.media);
		}
		catch (error) {
			if (items.length == 0) {
				throw error;
			}
			const left = photos.length - index;
			missing = `${left == 1 ? "1 more photo wasn't" : `${left} more photos weren't`} posted. Add ${left == 1 ? "it" : "them"} to a new post. ${error.userMessage ?? "The connection failed."}`;
			break;
		}
		if (needsDetails(pic, photo.details)) {
			await tryDetails(name, String(pic.id), photo.details);
		}
		photo.item = picItem(name, withDetails(pic, photo.details));
		if (mastodonSettings()) {
			await undoSitePost(name, pic);
		}
		else if (values.mastodon == "on") {
			await trySitePost(name, String(pic.id));
		}
		items.push(photo.item);
	}
	rememberTags(details.tags);

	const shared = photos.filter(photo => photo.item && photo.media);
	if (shared.length > 0) {
		await crossPost({
			key: draft.metadata?.key ?? crypto.randomUUID(),
			visibility: audience,
			text: details.description,
			warning: (draft.contentWarning ?? "").trim(),
			uris: shared.map(photo => photo.item.uri),
			media: shared.map(photo => photo.media),
			alts: shared.map(photo => photo.details.alt)
		});
	}

	items.forEach(addNotes);
	if (missing) {
		items.at(-1).annotations = [Annotation.createWithText(missing), ...(items.at(-1).annotations ?? [])];
	}
	const shown = showsPics() ? items : items.filter(item => item.annotations?.length > 0);   // a note is always worth showing
	if (shown.length > 0) {
		return shown;
	}
}

// some.pics can cross-post a pic by itself, with the account connected to omg.lol. Returns null, or what went wrong.
async function trySitePost(name, id) {
	let problem = null;
	try {
		if (!(await getPic(name, id)).mastodon) {
			await request(fetch.post(`${picUrl(name, id)}/mastodon`, { headers: authHeaders() }));
		}
	}
	catch (error) {
		problem = error.userMessage ?? "The connection failed.";
	}
	store("sitePosts", id, problem ? { problem: problem } : null);
	return problem;
}

// This connector does the cross-posting, or was told not to, so a post that omg.lol made on its own is one too many.
async function undoSitePost(name, pic) {
	if (!pic.mastodon) {
		return;
	}
	try {
		await request(fetch.delete(`${picUrl(name, pic.id)}/mastodon`, { headers: authHeaders() }));
	}
	catch (error) {
		console.log(`couldn't remove omg.lol's own cross-post: ${error}`);
	}
}

function withDetails(pic, details) {
	return { ...pic, description: details.description, alt_text: details.alt, tags: details.tags, hide_from_public: details.hidden };
}

// Hiding isn't part of an upload, and an upload may leave out the caption, so check what was saved.
function needsDetails(pic, details) {
	return details.hidden
		|| (pic.description ?? "") != details.description
		|| (pic.alt_text ?? pic.alt ?? "") != details.alt
		|| tagList(pic.tags).join(",") != details.tags.join(",");
}

// Saves a pic's details, and remembers them for another try if that fails. Returns null, or what went wrong.
async function tryDetails(name, id, details) {
	let problem = null;
	try {
		await saveDetails(name, id, details);
	}
	catch (error) {
		problem = `${details.hidden ? "This pic isn't hidden yet." : "The caption, alt text or tags weren't saved."} ${error.userMessage ?? "The connection failed."}`;
	}
	store("details", id, problem ? { details: details, problem: problem } : null);
	return problem;
}

// ---- Notes ----

function addNotes(item) {
	const unsaved = readStored("details")[picId(item)];
	const waiting = readPending()[item.uri] ?? readStored("sitePosts")[picId(item)];
	const notes = [];
	item.actions.delete("saveDetails");
	item.actions.delete("retryMastodon");
	if (unsaved) {
		notes.push(Annotation.createWithText(unsaved.problem));
		item.actions.add("saveDetails");
	}
	if (waiting) {
		notes.push(Annotation.createWithText(`Not on Mastodon yet: ${waiting.problem}`));
		item.actions.add("retryMastodon");
	}
	item.annotations = notes;
}

function afterRetry(item) {
	addNotes(item);
	return item.annotations.length > 0 || showsPics() ? item : Item.delete(item.uri);   // it was only there to show the note
}

async function retryDetails(item) {
	const unsaved = readStored("details")[picId(item)];
	if (!unsaved) {
		throw userError("There's nothing left to save for this pic.");
	}
	const problem = await tryDetails(cleanAddress(), picId(item), unsaved.details);
	if (problem) {
		throw userError(problem);
	}
	return afterRetry(item);
}

async function retryMastodon(item) {
	if (readStored("sitePosts")[picId(item)]) {
		const problem = await trySitePost(cleanAddress(), picId(item));
		if (problem) {
			throw userError(`Still not on Mastodon: ${problem}`);
		}
		return afterRetry(item);
	}
	const waiting = readPending()[item.uri];
	if (!waiting) {
		throw userError("It's too late to cross-post this one from here. Its photos have expired on Mastodon.");
	}
	const problem = await crossPost(waiting.toot);
	if (problem) {
		throw userError(`Still not on Mastodon: ${problem}`);
	}
	return afterRetry(item);
}

// ---- Editing ----

function editDraft(pic) {
	const tags = tagList(pic.tags);
	const alt = pic.alt_text ?? pic.alt ?? "";
	const photo = MediaAttachment.createWithUrl(photoUrl(pic));
	photo.mediaType = "image";
	photo.text = alt;
	photo.metadata = { picId: String(pic.id) };

	const draft = Draft.create();
	draft.header = "Edit pic";
	draft.body = pic.description ?? "";
	draft.attachments = [photo];
	draft.rules = composerRules(1);
	draft.rules.attributes = [visibilityAttribute(pic.hide_from_public ? "hidden" : "public")];
	if (savedTags().length > 0 || tags.length > 0) {
		draft.rules.attributes.push(tagsAttribute(tags));
	}
	const copy = copyFor(pageUrl(pic));
	if (copy && mastodonSettings() && copy.uris[0] == pageUrl(pic)) {
		draft.contentWarning = copy.warning;
		draft.rules.fields.contentWarning = CONTENT_WARNING;
	}
	draft.metadata = { id: String(pic.id), page: pageUrl(pic), photo: photoUrl(pic), warning: copy?.warning ?? "" };
	draft.actions.add("saveEdit");
	return draft;
}

async function saveEdit(draft) {
	const name = cleanAddress();
	const id = draft.metadata.id;
	const photos = photosIn(draft);
	if (photos.length != 1 || photos[0].metadata?.picId != id) {
		throw userError("some.pics can't swap a photo. Delete this pic and post a new one instead.");
	}
	const values = draft.attributeValues ?? {};
	const caption = splitTags(draft.body ?? "");
	const details = {
		description: caption.body,
		alt: (photos[0].text ?? "").trim(),
		tags: mergeTags(values.tags, caption.tags),
		hidden: values.visibility == "hidden"
	};
	await saveDetails(name, id, details);
	rememberTags(details.tags);
	store("details", id, null);

	const item = picItem(name, withDetails({ ...await getPic(name, id), some_pics_url: draft.metadata.page, url: draft.metadata.photo }, details));
	const problem = await editCopy(item.uri, details.description, (draft.contentWarning ?? draft.metadata.warning).trim(), details.alt);
	if (problem) {
		// Saving again repeats the same change, so an error is safe here and keeps the composer open for it.
		throw userError(`Your pic is updated, but the Mastodon copy isn't: ${problem} Tap Save to try again.`);
	}
	addNotes(item);
	return [item];
}

async function deletePic(item) {
	const id = picId(item);
	const problem = await removeCopy(item.uri);
	if (problem) {
		throw userError(`Nothing was deleted from some.pics. The Mastodon copy couldn't be changed: ${problem}`);
	}
	const response = await steady(fetch.delete(picUrl(cleanAddress(), id), { headers: authHeaders() }));
	if (response.status != 404) {   // 404: it's gone already
		readAnswer(response, await readJson(response));
	}
	store("details", id, null);
	store("sitePosts", id, null);
	return Item.delete(item.uri);
}

// ---- some.pics ----

function picItem(name, pic) {
	const item = Item.createWithUriDate(pageUrl(pic), new Date(Number(pic.created) * 1000 || Date.now()));
	item.body = pic.description ? paragraphs(pic.description) : "";
	const photo = MediaAttachment.createWithUrl(photoUrl(pic));
	photo.mediaType = "image";
	photo.text = pic.alt_text ?? pic.alt ?? "";
	item.attachments = [photo];
	item.author = Identity.create(name, `${name}.some.pics`, pictureUrl(name));
	item.metadata = { id: String(pic.id) };
	item.actions.add("editPic");
	item.actions.add("deletePic");
	return item;
}

function photoUrl(pic) {
	return pic.url || `https://cdn.some.pics/${cleanAddress()}/${pic.id}.${pic.mime == "image/png" ? "png" : "jpg"}`;
}

function pageUrl(pic) {
	return pic.some_pics_url || `https://${cleanAddress()}.some.pics/${pic.id}`;
}

function picId(item) {
	return item.metadata?.id ?? item.uri.split("/").at(-1);
}

function picUrl(name, id) {
	return `${addressUrl(name)}/pics/${encodeURIComponent(id)}`;
}

async function getPic(name, id) {
	const answer = await request(fetch(picUrl(name, id), { headers: authHeaders() }));
	return answer.pic ?? answer;
}

// Newest first. The answer has every pic with all its camera details, so it can be big.
async function listPics(name) {
	const pics = (await request(fetch(`${addressUrl(name)}/pics`))).pics;
	return (Array.isArray(pics) ? pics : []).sort((a, b) => Number(b.created) - Number(a.created));
}

const photoName = file => file.mimeType == "image/png" ? "photo.png" : "photo.jpg";
const formParts = fields => Object.entries(fields).filter(([, value]) => value).map(([name, value]) => ({ name: name, value: value }));

// Ways to send a photo directly.
const WAYS = {
	"text": (file, fields) => ({ base64: file, params: fields }),
	"raw": (file, fields) => ({ body: file, params: fields }),
	"form, file": (file, fields) => ({ multipart: [ ...formParts(fields), { name: "file", file: file, filename: photoName(file) } ] }),
	"form, pic": (file, fields) => ({ multipart: [ ...formParts(fields), { name: "pic", file: file, filename: photoName(file) } ] })
};
const THROUGH_MASTODON = "mastodon";

// Uploads one photo and returns the pic as it was saved. "media" is the photo's id on Mastodon, if it's there already.
async function sendPhoto(name, file, details, media = null) {
	const fields = { description: details.description, alt_text: details.alt, tags: details.tags.join(", ") };
	const known = getItem("goodWay");
	const answers = [];
	const direct = WAYS[known] ? [known] : known == THROUGH_MASTODON && mastodonSettings() ? [] : Object.keys(WAYS);
	for (const way of direct) {
		const result = await tryUpload(name, file, details, WAYS[way](file, fields), way != known);
		if (result.pic) {
			if (result.checked) {
				setItem("goodWay", way);
			}
			rememberPic(result.pic.id);
			return result.pic;
		}
		answers.push(`${way}: ${result.refusal}`);
	}
	if (!mastodonSettings()) {
		throw userError(`some.pics can't take photos straight from Tapestry yet. Fill in the Mastodon settings and they'll go through there instead. (${answers.join(" / ")})`);
	}

	const photo = await throughMastodon(file, media);
	const result = await tryUpload(name, { byteSize: photo.length * 0.75 }, details, { json: { pic: photo, ...fields } }, false);
	if (!result.pic) {
		throw userError(`some.pics didn't take the photo: ${result.refusal}`);
	}
	setItem("goodWay", THROUGH_MASTODON);
	rememberPic(result.pic.id);
	return result.pic;
}

// Uploads a photo to Mastodon without posting it, and returns it as base64 text.
async function throughMastodon(file, media) {
	const id = media ?? await uploadToMastodon(await imageTransform(file, ["jpeg", "png"], MASTODON_PHOTO), "", DEFAULT_LIMITS);
	try {
		const mastodon = mastodonSettings();
		let url;
		try {
			url = (await fetch(`${mastodon.url}/api/v1/media/${encodeURIComponent(id)}`, { headers: mastodon.headers }).json()).url;
		}
		catch (error) {
			console.log(`couldn't find the upload: ${error}`);
		}
		if (!url) {
			throw userError("Mastodon didn't say where the photo is. Try again in a bit.");
		}
		return await readPhoto(url);
	}
	finally {
		if (!media) {
			await forgetMedia(id);
		}
	}
}

// The photo as base64 text.
async function readPhoto(url) {
	let bytes;
	try {
		const response = await fetch(url).response();
		if (response.status == 404 || response.status == 410) {
			throw userError("Mastodon no longer has the photo. Add it to a new post.");
		}
		if (!response.ok) {
			throw userError(`Couldn't read the photo back from Mastodon (${response.status}). Nothing was posted for it.`);
		}
		bytes = await response.bytes();
	}
	catch (error) {
		throw error.userMessage ? error : userError("Lost the connection while reading the photo. Try again.");
	}
	const isImage = (bytes[0] == 0xFF && bytes[1] == 0xD8) || (bytes[0] == 0x89 && bytes[1] == 0x50) || (bytes[0] == 0x52 && bytes[1] == 0x49);
	if (!isImage) {
		throw userError("Mastodon didn't send the photo back. Try again in a bit.");
	}
	const parts = [];
	for (let start = 0; start < bytes.length; start += BASE64_CHUNK) {
		parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(start, start + BASE64_CHUNK))));
	}
	return parts.join("");
}

// Mastodon also clears out unposted uploads by itself, so it's fine if this fails.
async function forgetMedia(id) {
	const mastodon = mastodonSettings();
	if (!id || !mastodon) {
		return;
	}
	try {
		await withTimeout(fetch.delete(`${mastodon.url}/api/v1/media/${encodeURIComponent(id)}`, { headers: mastodon.headers }).response(), 5000);
	}
	catch (error) {
		console.log(`couldn't delete the upload: ${error}`);
	}
}

// Returns { pic } or { refusal }. When the answer gets lost, it looks for the pic, because trying again would post it twice.
async function tryUpload(name, file, details, options, isNew) {
	const startedAt = Date.now();
	let refusal = null;
	try {
		const response = await fetch.post(`${addressUrl(name)}/pics/upload`, { headers: authHeaders(), ...options }).response();
		const json = await readJson(response);
		const saved = json?.response;
		if (response.status == 401 || response.status == 403) {
			readAnswer(response, json);   // the key is wrong, whatever way the photo is sent
		}
		if (response.ok && json?.request?.success === true && saved?.id) {
			return await checkUpload(name, file, saved, isNew);
		}
		refusal = `${response.status} ${plainText(saved?.message).slice(0, 120) || (json == null ? "(no message)" : "")}`.trim();
		if (response.status < 500 && json != null) {
			return { refusal: refusal };   // a clear no
		}
	}
	catch (error) {
		if (error.userMessage) {
			throw error;
		}
		console.log(`upload failed: ${error}`);
	}

	let pics;
	try {
		await sleep(2000);
		pics = await withTimeout(listPics(name), LIST_TIMEOUT);
	}
	catch (error) {
		throw userError("Lost the connection to some.pics. Check your pics before trying again, in case the photo was posted.");
	}
	const known = knownPics();
	const match = pics.find(other => !known.includes(String(other.id))
		&& Number(other.created) * 1000 > startedAt - SAME_POST_WINDOW
		&& looksWhole(other, file)
		&& [squeeze(details.description), ""].includes(squeeze(other.description))
		&& [squeeze(details.alt), ""].includes(squeeze(other.alt_text ?? other.alt)));
	if (match) {
		return isNew && await isDamaged(match) ? { refusal: `${refusal ?? "no answer"}, and the photo came out damaged. Delete ${pageUrl(match)}` } : { pic: match };
	}
	if (refusal) {
		return { refusal: refusal };
	}
	throw userError("Couldn't reach some.pics, and the photo wasn't posted. Try again.");
}

// A file sent in a way some.pics doesn't expect can come out damaged, or not be a picture at all. Then take it down again.
async function checkUpload(name, file, saved, isNew) {
	let pic = saved;
	try {
		pic = { ...saved, ...await getPic(name, saved.id) };
	}
	catch (error) {
		console.log(`couldn't read the new pic: ${error}`);
	}
	const damaged = !looksWhole(pic, file) || (isNew ? await isDamaged(pic) : false);
	if (!damaged) {
		return { pic: pic, checked: damaged === false };
	}
	try {
		await request(fetch.delete(picUrl(name, saved.id), { headers: authHeaders() }));
	}
	catch (error) {
		throw userError(`some.pics damaged the photo, and it couldn't be taken down. Delete ${pageUrl(pic)} yourself.`);
	}
	return { refusal: "it came out damaged, so it was taken down" };
}

// Reads the saved photo back. some.pics has turned every "+" in a file into a space, which a real photo never lacks.
// Returns null when the photo can't be read.
async function isDamaged(pic) {
	for (const wait of [0, 1500, 4000]) {
		await sleep(wait);
		try {
			const bytes = await fetch(photoUrl(pic)).bytes();
			const seen = new Array(256).fill(false);
			for (const byte of bytes) {
				seen[byte] = true;
			}
			const isImage = (bytes[0] == 0xFF && bytes[1] == 0xD8) || (bytes[0] == 0x89 && bytes[1] == 0x50);
			return !isImage || (bytes.length > 4000 && !seen[0x2B]) || (bytes.length > 100000 && seen.includes(false));
		}
		catch (error) {
			console.log(`couldn't read the photo back: ${error}`);
		}
	}
	return null;
}

function looksWhole(pic, file) {
	const size = Number(pic.size);
	return /^image\//.test(pic.mime ?? "image/") && (pic.size == null || (size > file.byteSize * 0.5 && size < file.byteSize * 1.2));
}

// Not in omg.lol's documentation, but used by other apps. Sending hide_from_public as false hides a pic too, so it's
// only sent to hide one.
async function saveDetails(name, id, details) {
	const body = { description: details.description, alt_text: details.alt, tags: details.tags.join(", ") };
	if (details.hidden) {
		body.hide_from_public = true;
	}
	const response = await steady(fetch.put(picUrl(name, id), { headers: authHeaders(), json: body }));
	readAnswer(response, await readJson(response));
}

function knownPics() {
	const list = readStored("known").list;
	return Array.isArray(list) ? list : [];
}

function rememberPic(id) {
	setItem("known", JSON.stringify({ list: [String(id), ...knownPics()].slice(0, MAX_STORED) }));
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

// ---- Tags ----

function tagList(tags) {
	return (Array.isArray(tags) ? tags : String(tags ?? "").split(",")).map(tag => String(tag).trim()).filter(tag => tag);
}

// Lines of nothing but hashtags at the end of the caption are tags, not part of it.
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

function mergeTags(picked, typed) {
	const result = [];
	for (const tag of [...tagList(picked), ...typed]) {
		if (!result.some(other => other.toLowerCase() == tag.toLowerCase())) {
			result.push(tag);
		}
	}
	return result;
}

function savedTags() {
	const list = readStored("tags").list;
	return Array.isArray(list) ? list : [];
}

function rememberTags(tags) {
	setItem("tags", JSON.stringify({ list: mergeTags(tags, savedTags()).slice(0, MAX_TAGS) }));
}

// Start with the tags already in use. It's a nicety, so it never gets in the way.
async function seedTags(name) {
	try {
		const pics = await withTimeout(listPics(name), SEED_TIMEOUT);
		rememberTags(pics.flatMap(pic => tagList(pic.tags)));
	}
	catch (error) {
		console.log(`couldn't read earlier tags: ${error}`);
	}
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

async function uploadToMastodon(file, alt, limits) {
	const mastodon = mastodonSettings();
	const parts = [ { name: "file", file: file, filename: photoName(file) } ];
	if (alt) {
		parts.push({ name: "description", value: shorten(alt, limits.altCharacters) });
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
		return String(media.id);
	}
	catch (error) {
		throw userError(`Nothing was posted. Mastodon couldn't take a photo: ${error.userMessage ?? "the connection failed."}`);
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
		.replace(/^https?:\/\//, "").replace(/^@/, "").replace(/\/.*$/, "").replace(/(?:(?:@omg|\.omg)\.lol|\.some\.pics)$/, "");
	if (!name) {
		throw userError("Enter your omg.lol address in this feed's settings.");
	}
	return name;
}

// Optional settings start as "off", because Tapestry may insist on something in every box. It can also hand over an empty
// setting as the word "null".
function setting(value) {
	const text = typeof value == "string" ? value.trim() : "";
	return ["off", "none", "null", "undefined"].includes(text.toLowerCase()) ? "" : text;
}

function escapeHtml(text) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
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
	setItem(name, JSON.stringify(Object.fromEntries(entries.slice(-MAX_STORED))));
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
