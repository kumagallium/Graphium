# Mobile capture

Ideas rarely arrive while you sit at your desk. Graphium treats your phone as a **capture device for your desktop brain** — a place to jot memos, snap photos, and save links that you will organize, cite, and grow into knowledge later on your computer. It is deliberately not a standalone phone note app: the thinking happens on the desktop, and the phone feeds it.

## Quick memos on the desktop

The fastest capture doesn't need your phone at all. Press `⌘⇧M` (`Ctrl+Shift+M` on Windows/Linux) anywhere in Graphium to open a quick memo dialog, type your thought, and press `⌘Enter` to save. The memo lands in your memo collection without touching the note you were writing.

![The quick memo dialog](/screenshots/quick-memo.png)

### The memo is attached to what you are looking at <Badge type="tip" text="Added in v0.109.0 (2026-10-30)" />

The memo remembers where you were when you pressed `⌘⇧M`, so you can find your way back to it later:

| You are looking at… | The memo is attached to… |
|---|---|
| A material in full screen or in the side peek | That material (it also shows in the material's **Memos** tab). While you are typing in a note's body, the block you are in wins, even if a peek is open |
| A note, with the cursor in a block or text selected | That block — the same as **Add memo** from the block's menu |
| A note, on an empty line or with the cursor elsewhere | The note |
| A list, the home screen, a template being edited, or an archived or trashed note | Nothing — a standalone memo, as before |

A small chip above the text box shows what the memo will be attached to. Click its **×** to detach it, and the memo is saved on its own. When the memo is saved, a short "Saved to memos" message appears at the bottom right. If saving fails, the dialog stays open with your text, and a message at the bottom right says the memo could not be saved — press `⌘Enter` to try again.

![The New Memo dialog opened with the shortcut while the cursor is in a paragraph: a chip above the text shows the paragraph it is attached to, followed by the memo text and a Press Cmd+Enter to save hint.](/screenshots/quick-memo-target.png)

Other ways in:

| Entry point | Where |
|---|---|
| **+** beside **Memos** | In the sidebar's **Notes** tab — hover the **Memos** row |
| **New Memo** | Button at the top of the memo gallery |
| **File → New Memo** | Native menu in the [desktop app](/desktop-app), same `⌘⇧M` shortcut |
| **Save as memo** | While reading a PDF or web page in [materials](/materials-and-citations), select text to quote it into a memo |

### Memo from any app {#memo-from-any-app}

<Badge type="tip" text="Added in v0.178.0 (2026-12-02)" />

In the [desktop app](/desktop-app) on macOS and Windows, you can write a memo without switching to Graphium. Turn on **Memo from any app** in [Settings → Display & Language](/settings), and press `⌃⇧M` (`Alt+Shift+M` on Windows) while using any app. A small window opens with only a text box. Write, and press `⌘Enter` (`Ctrl+Enter`) to save. The window closes and you are back in the app you were using.

- The memo is not attached to a note or a material. It goes to your memo collection.
- While you are using the main Graphium window, the same key opens the usual quick memo, attached to what you are looking at.
- `Esc` closes the window without saving. What you wrote is still there the next time you open it, even after restarting the app. If saving fails, your text stays too.
- To change the key, click it in Settings and press a new one. Combine at least two modifier keys with a letter, a digit, Space or `F1`–`F12`.
- You can choose the same key as inside Graphium (`⌘⇧M` / `Ctrl+Shift+M`). Other apps then lose it — in Teams, for example, it mutes your microphone.

It works only while Graphium is running, and is off until you turn it on.

## The phone view

Open [the app](https://kumagallium.github.io/Graphium/app/) in your phone's browser — the QR code in the desktop's [Settings → Connections → Send from your phone or browser → Send from your phone](/settings) gets you there in one scan. On a phone, Graphium shows a home built for capture: your capture history under **Captures**, and a capture bar fixed at the bottom with six ways in — **Write**, **URL**, **Photo**, **Video**, **Voice**, and **Library**.

![Mobile capture view with history and the capture bar](/screenshots/mobile-capture.png)

- **Write** opens a memo field at the bottom of the screen. Write, then send with the arrow button to the right of the field. The field grows upward as you write more; the **×** on the left closes it.
- **URL** saves a link.
- **Photo** and **Video** open your phone's camera directly, so a lab bench or whiteboard is two taps away; **Library** picks from your photo roll. If you send a video of yourself turning the pages of a notebook, you can turn it into [photos of each spread or page](/materials-and-citations#photos-from-a-video) on your computer.
- **Voice** <Badge type="tip" text="Added in v0.26.0 (2026-07-30)" /> records inside Graphium: tap to start, tap again to stop, play it back, then **Capture** — or **Record again** if it did not come out. Recording stops on its own after ten minutes. While it records, Graphium keeps the screen on; keep the app in front until you stop, because a phone may cut the microphone once the screen is off or you switch apps. The first tap asks your browser for microphone access; if you turned that down before, allow it for the site and try again.

![Writing a memo on the phone](/screenshots/mobile-memo-input.png)

Everything you capture here is meant to travel to your desktop. Each capture joins the **Send queue** the moment it is taken — persisted on the phone, so nothing is lost if you close the browser or go offline. Pending items stay pinned at the top of the home with an unsent count, each row shows its status (**Waiting**, **Sending...**, **Sent**, **Failed** with a retry), and **Send** uploads the queue to your cloud storage (next section). Sent captures stay in the list rather than vanishing, so you can see what already made it across; **Remove from history** clears a row you no longer need. Press the trash button on a row that has not been sent yet and the row turns into **Deleted / Undo** for about 6 seconds before it is removed; it is not sent during that time, and if you leave the screen or close the app meanwhile, the capture is kept. A chip in the header shows whether storage is connected.

::: tip Install it like an app
Graphium is an installable web app (PWA). Use your phone browser's "Add to Home Screen" and it launches full-screen, no browser chrome.

The installed app picks up new versions on its own. When one has finished downloading, **A new version is ready** appears at the top of the screen. Tap **Reload** to switch to it. If you have a memo half-written, save it first. The version you are on is listed under **About this app** in the settings sheet behind the gear. Tap **Check for updates** there to see right away whether you are on the latest one.
:::

::: warning Captures wait until you send them
Captures live in *that phone's* queue until they are sent — they do not reach your desktop by themselves. Connect storage once and tap **Send** to move them over. See [Storage & sync](/storage-and-sync) for where data lives.
:::

## The memo gallery

On the desktop, click **Memos** at the top of the sidebar's **Notes** tab (the count next to it shows how many you have). Memos are shown as a wall of sticky-note cards; toggle between **Gallery** and **List** views.

![The memo gallery as a wall of sticky-note cards. Two of the three cards show the paragraph or note they are attached to, and every card has its date and the two reaction buttons at the bottom.](/screenshots/memo-gallery.png)

In **Gallery** view every card has its own checkbox: it appears in the top-left corner when you hover the card, and stays visible while anything is selected. The checkbox in the header selects every memo at once, and your selection survives switching between **Gallery** and **List**. <Badge type="tip" text="Added in v0.61.0 (2026-09-08)" />

Select several memos at once — drag across cards or shift-click — and act on the batch:

| Action | What it does |
|---|---|
| **Add to folder** <Badge type="tip" text="Added in v0.56.0 (2026-09-06)" /> | Files the selected memos into a folder — the same folders your notes and materials use |
| **Archive** | Moves memos out of the gallery without deleting them |
| Delete (the trash button at the right end) | Moves them to the trash (memos already inserted into notes leave the note text untouched) |
| **Add to Knowledge** | Extracts knowledge entries from the selected memos directly into the [Knowledge layer](/knowledge-layer) — no notes are created |

![The Memos gallery header with the select-all box ticked, a selection bar reading "3 selected" with Clear selection, Add to folder, Add to Knowledge and Archive buttons and a trash button at the right end, and three checked memo cards, one carrying a red "Bread" folder chip, with the date and reaction buttons at the bottom of each.](/screenshots/memo-gallery-selection.png)

<Badge type="tip" text="Added in v0.56.0 (2026-09-06)" /> When you write a memo, a folder picker sits to the left of the **New memo** button. It starts on the folder of whatever you are looking at — the note's folder when you write from inside a note, the open folder when one is selected in the sidebar, and nothing otherwise (the same rule as **New in folder** for notes) — so most of the time ⌘+Enter is all it takes. A memo you filed shows its folder on the card, and the folder icon in the header filters the gallery down to it. Renaming or deleting a folder carries memos along, exactly as it does notes and materials.

Memos are listed newest first. Click **Created ↓** in the toolbar to sort by text, what the memo is attached to, uses, folder, or knowledge instead; pick the same item again to reverse the order. In **List** view you can also click a column heading. Memos with nothing in **Attached to** or no folder come last in either direction. <Badge type="tip" text="Added in v0.230.0 (2026-12-23)" />

Click a memo to open it in a panel beside the list. Leave the panel open and click the next memo to keep reading. You can add **Makes sense** and **Spark** here too. The pencil button edits the text, and earlier wording is kept in the **History** tab. The **Used in** tab shows a small graph of the notes this memo has been inserted into. When space is tight, some of the list's columns are hidden. <Badge type="tip" text="Added in v0.230.0 (2026-12-23)" />

Deleting a single memo moves it to the trash, and **Undo** appears at the bottom right for about 6 seconds. On touch devices such as tablets, the buttons on cards and rows are always visible.

<Badge type="tip" text="Added in v0.176.1 (2026-11-30)" /> A memo attached to a material, a note, a paragraph, or a link between steps shows what it is attached to: at the bottom of the card in **Gallery** view, and in the **Attached to** column in **List** view. Memos taken from a PDF also show the page. In the panel you can click it to go there: a material opens at the side, and a note opens full screen. A memo that stands on its own shows nothing.

To look at one kind of memo at a time, use the link button in the toolbar (**Filter by source**). **No target** keeps the memos that stand on their own, **Notes** the ones attached to a note (a paragraph, a step or an arrow included), **Materials** the ones attached to a material, and **Handwritten notes** the ones the AI read from a [photo of paper](/labels-and-provenance#paper-notes). A memo on an image or PDF block in a note counts as both a note memo and a material memo. A handwritten memo counts only as handwritten, even though it is also attached to a step or an arrow. Only kinds you have memos of are listed. The filter works together with the folder and reaction filters.

Each note also has a **Memos** tab in its right panel, showing the memos attached to that note. Memos the note quotes in its body (from a web clip, a material, or another note) are listed below them under **Memos quoted in this note**, even when they are attached elsewhere. Click one to show the quote in the note. <Badge type="tip" text="Added in v0.179.0 (2026-12-02)" />

In this **Memos** tab you can rewrite a memo in place with the pencil button at its lower right: `Enter` adds a line, `⌘Enter` (`Ctrl+Enter` on Windows/Linux) saves, `Esc` cancels. It works the same in a material's **Memos** tab and when a memo is open in the side peek. Rewriting a memo does not change text already quoted from it in a note.

### Reactions on memos <Badge type="tip" text="Added in v0.175.0 (2026-11-30)" /> {#memo-reactions}

Every memo carries two buttons, **Makes sense** (thumbs-up) and **Spark** (light bulb), on the card in **Gallery** view and in each row of **List** view. They work like the [reactions in Knowledge lists](/knowledge-layer#reactions): press one, the other, or both, and press again to remove. To look again at only what caught your attention, use the reaction filter button in the toolbar (**Filter by reaction**). It keeps the memos that carry any of the kinds you pick.

The same two buttons are on each memo in the right-hand panel that lists the memos attached to a material or a note, so you can react while you read them. They are also in the **New Memo** window (<kbd>⌘</kbd><kbd>⇧</kbd><kbd>M</kbd>): choose **Makes sense**, **Spark**, or both while you write, and they are attached to the memo when it is saved.

### Related memos <Badge type="tip" text="Added in v0.196.0 (2026-12-06)" /> {#memo-connections}

In the right-hand panel of a material or a note, a few **Related memos** can appear just below each memo. They are memos you wrote elsewhere. Each memo gets up to five: the three closest in meaning, and two taken from further down the list, so that not every suggestion is on the same topic. Memos attached to the same material or the same note are not offered, since they are expected to be related. The app rebuilds the suggestions when memos are added or edited (it measures closeness in meaning with the [embeddings](/how-search-works) you have set up; no text-writing AI is used for this).

![Two memos in the right-hand panel, each with Related memos just below. The first memo is marked Spark, so its first suggestion was picked by AI and carries a line starting with AI:; the next one is close in meaning, and 1 more is folded. Each suggestion shows where it was written, its date and Connect.](/screenshots/memo-related.png)

If you see a link, press **Connect**. It ties the two memos together so you can find them again later. You can add a short note on what the two share (connecting works without one). You can leave the others as they are. Connected memos are listed under **Connected memos**, just below **Memos** in the left navigation. There, connections that share a memo are grouped under it: the other memos branch off below, and your short note sits on the line between the two. Each memo also shows the [reactions](#memo-reactions) you gave it, so you can start from the ones that moved you. Hover over a memo to add or remove them there.

![The Connected memos list. Other memos branch off below a memo, short notes sit on the lines, and the date row of each memo shows its thumbs-up and light bulb](/screenshots/connected-memos.png)

### Connecting to an earlier memo or note while you write <Badge type="tip" text="Added in v0.225.3 (2026-12-21)" /> {#memo-mention}

When you are writing a memo and think "this is the same as that one", type <kbd>@</kbd>. A list of earlier memos, notes and AI Knowledge pages opens below the box. Keep typing to narrow it down, choose with <kbd>↑</kbd> <kbd>↓</kbd>, and press <kbd>Enter</kbd> (or click). What you typed after <kbd>@</kbd> is removed from the memo, and the choice appears below the box. You can choose more than one.

![A memo being written in the right-hand panel: "Same as what I saw here @proof". Below the box is a list with two groups, Earlier memos and Notes, and the first item is highlighted.](/screenshots/memo-mention.png)

Press `⌘Enter` (`Ctrl+Enter`) or the save button to save the memo, and it is connected to everything you chose. The connections appear just below the memo, and clicking one opens it. They also appear on the other side: below the earlier memo, and in the **Memos** panel of the note, under **Memos connected to this note**. All of them are listed under **Connected memos** as well. While the list is open, <kbd>Esc</kbd> closes only the list.

This works where you write memos in the right-hand panels and in the small memo windows, and also when you rewrite a memo with the pencil button. It is not available in the **New Memo** window (<kbd>⌘</kbd><kbd>⇧</kbd><kbd>M</kbd>) or in a note opened in a separate window.

If you have set up an AI model, memos you marked with **Spark** also get partners picked by AI. It looks for memos whose topics are far apart but whose way of thinking is the same, and adds one sentence on what is alike. These come first under the memo, with the sentence marked **AI:**. Each memo is sent once, when you mark it (and again only after you edit it): its text and its candidates, up to 800 characters each, go to the **AI model for voice records** (under Voice notes). To stop this, turn off **Let AI also find related memos** in **Settings** → **AI** → **Knowledge**; the suggestions from embeddings still appear.

## Putting memos into notes

A memo is raw material; sooner or later you pull it into a note.

- **Slash menu**: type `/memo` in the editor. The **Memo** item ("Insert from saved memos", under **Media**) opens the **Select memo** picker, where you can search and pick one.
- **From the gallery**: with a note open, hover over a memo card and click **Insert into note**.

From the gallery, Graphium asks whether to **Insert and keep memo** or **Insert and delete memo** — keep it if you expect to cite the same thought elsewhere (the slash menu always keeps the memo). Every memo goes in as a single quote block, line breaks included. A memo that carries a source (one made with **Save as memo** from a reader view) shows its source after the text.

### A quote that stays linked to its memo <Badge type="tip" text="Added in v0.109.0 (2026-10-30)" /> {#quoted-memos}

The quote block remembers which memo it came from. Its left line takes the memo's golden colour, and when you hover the block (or have it selected) a small **memo** button appears at its top right. Click it to see the memo as it is now and when you quoted it:

- **Open memo** shows the original in the side peek.
- If you have edited the memo since, the button carries a small dot and the popover says **The original memo has been updated**. **Update this quote** replaces the block's text with the memo's current text — nothing changes until you press it, because the text in your note is yours.
- If the memo has since been deleted, the popover says so and the text in your note stays as it is.
- **Detach from memo** removes the link and keeps the text.

![A quote block with a golden left line, and the Quoted memo window opened from its memo button: The original memo has been updated, with Update this quote, Open memo and Detach from memo buttons and the memo text.](/screenshots/memo-linked-quote.png)

Quoted memos also appear in the note's graph (the **Neighbors** view) as memo nodes pointing at the note; click one to open the memo. Memos you attached to the note, its blocks or connections, or to a material shown in the graph, appear too, joined by a thin, faint line (quotes use a normal solid line); when more than 5 attach to the same note or material they are gathered into one **n memos** node, which opens the Memos tab (or the material). In an archived or trashed note the popover is read-only.

![The Neighbors graph for a note: the note in the middle, four memo nodes drawn as sticky-note icons joined by thin lines, and the pasted bread photo drawn as a thumbnail node.](/screenshots/neighborhood-memos.png)

### Attaching memos to blocks

Memos can also annotate a specific block instead of the whole note: open the block's drag-handle (⠿) menu and choose **Add memo**. See [block-anchored memos](/materials-and-citations#block-anchored-memos) for how the memo tracks its block.

## Memos are citable sources

Memos are not throwaway text — they carry lineage, which is the whole point of capturing in Graphium rather than a scratchpad:

- A memo made with **Save as memo** remembers which material it was quoted from, down to the PDF page.
- Every insertion is recorded, so a memo knows the notes it was used in (the "Used in" count and the **Used in** tab).
- When you run **Turn into Knowledge**, the resulting knowledge entries record the memo as their source, so the [lineage graph](/labels-and-provenance) can trace a claim back through the memo to the moment you captured it.

## Sending captures to your desktop <Badge type="tip" text="Added in v0.23.1 (2026-07-29)" />

Mobile upload closes the loop: captures made on your phone travel through your own cloud storage and land in an inbox on your desktop. Sending works from any modern phone browser; **receiving requires the [desktop app](/desktop-app)** — only there is a local sync folder to read.

The pipeline, end to end:

1. **Connect storage on the phone — once.** Tap the gear in the phone header (or the queue's **Connect storage** button). The **Choose storage** picker lets you pick **Google Drive** or **OneDrive**.
   - **Google Drive:** you sign in with your own Google account; Graphium gets access only to files it creates (`drive.file` scope) and no secret is involved.
   - **OneDrive** ("Connect with your Microsoft account") <Badge type="tip" text="Added in v0.174.0 (2026-11-28)" />: personal Microsoft accounts work. With a work or school account, whether you can connect is up to your organization: many require an administrator to approve the app first, and then Microsoft's window says **Need admin approval** and that account cannot be connected. Sending has been confirmed only with personal accounts. Graphium asks only for its own app folder (`Files.ReadWrite.AppFolder`), so the rest of your OneDrive is out of reach. No secret is involved, and the sign-in goes straight from your phone to Microsoft, not through a Graphium server.

   The settings sheet behind the gear also shows the connection status, lets you **Change** or **Disconnect**, and holds a folded **Advanced** client-ID override that most people never touch. The override is for Google, so it is not shown while OneDrive is your storage.
2. **Capture and send.** Tap **Send** on the queue and it drains into your own cloud storage: the `Graphium/Inbox` folder of your Drive, or `Apps/Graphium/Inbox` in your OneDrive (OneDrive may show it as Apps → Graphium → Inbox). Transfers use TLS, and the files sit as ordinary files in storage *you* control.
3. **Sync the folder to your desktop.** Run your cloud client (for example Google Drive for desktop, or the OneDrive sync app) so that folder exists on the desktop's disk.
4. **Point Graphium at it.** In the desktop's [Settings → Connections](/settings), expand **Send from your phone or browser** and open **Send from your phone** — it has the **Inbox folder** picker: choose the folder your cloud storage syncs to, and Graphium reads the `Inbox` subfolder inside it. For Google Drive that is the `Graphium` folder; for OneDrive it is the `Apps/Graphium` folder inside your OneDrive. The same section shows the QR code under **Connect on your phone** (with **Copy URL**) that opens Graphium on the phone in the first place.
5. **Import.** When files arrive, the **Mobile** icon in the desktop sidebar (at the right end of the **Bring in** row) shows a pending count. Click it to open the mobile inbox, preview each item, then **Import all** or **Import selected**. <Badge type="tip" text="Added in v0.173.7 (2026-11-27)" /> To get rid of something you do not need, tick it and press the trash icon next to **Import selected**; after you confirm, it is removed from the `Inbox` folder without being imported. Photos, videos, and voice notes become [materials](/materials-and-citations); written captures become regular memos and URL bookmarks. Pick a folder under **Send into** <Badge type="tip" text="Added in v0.55.0 (2026-09-04)" /> at the top of the phone screen and what arrives is already in that folder — photos, videos, audio and URLs as materials, and anything you wrote as a memo. The list holds the folders you have used before on that phone, plus the ones in your library if the phone is connected to the same storage; **+ New folder…** creates one on the spot. Your choice is remembered until you change it, so there is nothing to pick each time you send. Duplicates are skipped automatically, a toast summarizes **Imported · skipped · failed**, and an empty inbox simply says **Nothing new**.

Google's sign-in for browser apps lasts about an hour, so the connection lapses between captures. You do not have to reconnect by hand. When you save a memo or register a URL, Graphium renews the connection in that same tap: a small Google window opens, closes by itself, and the capture is sent. The photo, video and library buttons cannot renew in the same tap, because the tap opens the picker. After those, a bar appears at the top of the screen saying how many captures are waiting, with **Connect and send**. One tap on it renews the connection and sends. If you close the bar, **Send (n)** under the list does the same. If the phone is signed in to more than one Google account, Google may ask which one to use.

OneDrive works a little differently. Microsoft gives Graphium a renewal key that lasts 24 hours from sign-in, and using it does not extend it. During those 24 hours, Graphium renews the connection without opening any window. After 24 hours, the same taps as above (saving a memo, registering a URL, or **Send (n)**) open a small Microsoft window to sign in again.

- **Switch accounts:** open the settings sheet, tap **Disconnect**, then connect again and choose OneDrive. The first time, and after a disconnect, Microsoft shows its account picker.
- **Disconnect:** it removes the keys from this phone only. Microsoft has no way to revoke from the app, so the permission stays on Microsoft's side. To remove it completely, delete Graphium at `https://account.live.com/consent/Manage`.
- **Change:** switching storage with **Change** removes the keys of the storage you stop using from this phone.

![The desktop Mobile inbox listing four pending captures: a photo thumbnail, a memo about the starter, a bookmark titled Sourdough Hydration, Explained, and a video, with Import selected (0) and Import all buttons.](/screenshots/mobile-inbox.png)

Photos are read for text by themselves after the import (OCR). Audio (such as .m4a, .weba and .wav) is transcribed by itself too, in the desktop app only: it needs the transcription model, which Graphium downloads when audio arrives (see [Voice notes](/voice-notes#settings)), and it works through the files one at a time, up to 2 hours each. While the model downloads you see **Downloading the transcription model (about 574 MB, N%)**; to stop it, press **Cancel** under **Voice notes** in Settings. If some files could not be transcribed, a message says so; it also says when a file is over 2 hours long, or when the transcription model is not available yet. The audio stays in your materials in every case. You can open it and press **Transcribe** later.

### Put arrivals into the note you have open <Badge type="tip" text="Added in v0.171.0 (2026-11-25)" /> {#inbox-beside-the-note}

When you come back from the lab and want the photos in your note right away, you do not have to open the inbox first. With an inbox folder connected, a **Mobile** icon appears in the column of icons at the right edge of the note. It carries a dot when something is waiting.

Click it and the items you have not imported yet are listed as thumbnails, newest first. Putting one into the note imports it at the same time.

- **Drag it into the note.** It lands where you drop it.
- **Double-click it.** It goes below the block your cursor is in. The **+** at the top right of the tile (**Put in note**) does the same.
- **Several at once.** Tick the box at the top left of a tile, or ⌘-click (Ctrl-click on Windows), to select more than one. Drag the selection, or press **Put N selected in note** at the bottom; they are placed top to bottom in the order you captured them.
- A single click only selects. It does not change the note.
- **Delete without using it.** <Badge type="tip" text="Added in v0.173.7 (2026-11-27)" /> Select one or more and press the trash icon at the bottom right. After you confirm, they are removed from the `Inbox` folder in your sync folder; nothing is kept in Graphium.

![A note titled Country loaf, trial 3 on the left, and on the right the Mobile panel showing 6 pending captures as tiles: a bookmark, a memo, a video and photos. Two photos are ticked, and a Put 2 selected in note button is at the bottom.](/screenshots/mobile-inbox-panel.png)

Photos, videos, audio and files go in as material blocks, written captures as [quotes that stay linked to their memo](#quoted-memos), and URLs as bookmark cards. What you put in leaves the inbox and stays in your materials or memos.

New captures show up by themselves when you return to the window, and about every 20 seconds while it is open. The count in the sidebar and the full-screen inbox update the same way.

By default, imported files are deleted from the inbox — their content is already in your library. Check **Keep processed files in _imported/** (in the inbox's folder settings, or in Settings → Connections → Send from your phone or browser → Send from your phone) if you prefer an archive.

![The Send from your phone section in Settings → Connections, with the QR code that opens Graphium on your phone](/screenshots/mobile-upload-settings.png)

::: tip No cloud account? No problem
The queue is a convenience, not a requirement: your phone's share sheet can save a photo straight into the synced `Graphium/Inbox` folder by hand (Photos → share → the Files/Drive app), and the desktop inbox imports it exactly the same way.
:::

::: info Why cloud storage in the middle?
Your phone and desktop never talk to a Graphium server — captures travel through storage *you* control (your Google Drive or OneDrive), and the desktop only reads a folder on its own disk. See [Storage & sync](/storage-and-sync).
:::

### Sending from the iPad or iPhone app {#sending-from-the-app}

The iPad and iPhone app can send what you capture straight to the receiving folder.

- In [Settings → Connections](/settings), under **Send to your computer** (on an iPad, inside **Send from your phone**), choose the same folder as the **Inbox folder** on your computer.
- Memos you write from the round button at the bottom right, and photos, videos and recordings you capture with it on a screen other than a note, arrive beside your notes on your computer (the Mobile inbox). A photo you put straight into a note stays in that note and is not sent.
- What you capture also stays on the iPad or iPhone.
- It works with a folder in iCloud Drive or on a NAS. Google Drive and OneDrive folders cannot be chosen in the app's folder picker.
- Files over 200 MB are not sent.
