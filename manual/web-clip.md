# Web clip <Badge type="tip" text="Added in v0.112.0 (2026-11-04)" />

Much of what you take in during a day, you read in a browser: papers in their HTML version, articles, documentation. Web clip lets you keep the sentences that matter without leaving the page. A Chrome extension sends the text you select to the Graphium desktop app, where it becomes a memo on that page:

- **The page** is kept once, as a URL material in a folder called **Web clips**.
- **The selected text** becomes a memo with the page as its source, attached to the page's material. Clip the same page again and more memos gather on the same material.

No note is created. Open the page's material in the side panel and the sticky-note button in its header shows how many memos it has; press it to see the page's memos, newest first (see [More ways to reach a material's memos](/materials-and-citations#memos-from-the-library)). The memos also show in your memo collection like any other memo, so you can quote them into a note where you write your own thoughts.

![A URL material in the Web clips folder open in the side panel, with the small window from the sticky-note button in its header: the page title, a box to write a memo, and three clipped sentences as memos](/screenshots/web-clip-memos.png)

Web clip works with the [desktop app](/desktop-app) (and with a self-hosted server). The extension only talks to Graphium on your own computer.

## Set it up

1. **Install the extension.** Open [Graphium Web Clip in the Chrome Web Store](https://chromewebstore.google.com/detail/hncdmkjjpdjjdfdclkdpjmoomlmfdljj) and press **Add to Chrome**. To find the icon later, pin it from the puzzle-piece (Extensions) menu in the toolbar.
2. **Connect to Graphium.** Keep Graphium running. Click the extension's icon in the toolbar; since it is not connected yet, its settings open. Press **Connect to Graphium**. A 4-digit number appears.

   ![The extension's settings page after Connect to Graphium: a 4-digit number and what to do next](/screenshots/web-clip-extension.png)

3. **Allow it in Graphium.** Graphium asks **Connect the browser extension?** Check that the number matches the one in the extension, then press **Allow**. The extension then says **Connected.**

   ![Graphium's prompt: the same 4-digit number, with Don't allow and Allow](/screenshots/web-clip-pair.png)

You only do this once. The connection is kept in the extension.

**You can also connect by pasting a code.** If the button does not work (an older Graphium, or a self-hosted server), open **Settings → Connections** in Graphium, expand **Send from your phone or browser**, and **Copy** the pairing code under **Web clip**. Paste it under **More settings** in the extension's settings and press **Save**.

![The Web clip section in Settings: the pairing code, hidden by default, with Copy and Make a new code](/screenshots/web-clip-settings.png)

## Clip

| What you want | How |
|---|---|
| Keep a sentence or a paragraph | Select it, then click the Graphium icon in the toolbar |
| Same, from the keyboard | Select it, then press `⌥⇧C` (`Ctrl+Shift+Y` on Windows/Linux). Change the key at `chrome://extensions/shortcuts` |
| Same, from the right-click menu | Select it, right-click, **Clip to Graphium** |
| Keep the page without a memo | Click the icon (or press the key) with nothing selected, or right-click on the page and choose **Clip this page to Graphium** — keeps the page as a URL material |

**In a PDF opened in the browser, use the right-click menu.** Text you select inside the PDF can be clipped with **Clip to Graphium** from the right-click menu. The icon and the key cannot read the selection there, so they keep only the page.

To open the extension's settings, right-click its toolbar icon and choose **Options**.

The toolbar icon shows a short badge: **✓** when the clip reached Graphium, **…** when Graphium was not running and the clip was kept for later, **!** when something went wrong (hover the icon for the reason).

**Which pages count as "the same page".** Clips from the same address attach to the same material even when the address differs only in a `#section` part or in tracking parameters such as `utm_source`. On paper pages that declare a DOI, clips from different addresses of the same paper (the publisher's page and a mirror, for example) attach to the same material too.

**Kindle highlights.** Clip them from Amazon's **Notes and highlights** page (`read.amazon.com/notebook`, `read.amazon.co.jp/notebook` and the other Kindle stores), not from the book itself: in the reading view the text cannot be clipped. From version 0.1.3 of the extension, clips from that page attach to one material per book, named after the book, with the book's Amazon page as the source. The extension reads the book's ID and title only at the moment you clip. It does not read the other highlights on the page.

**If Graphium is closed.** The extension keeps up to 200 clips and sends them the next time you clip, when Chrome starts, or when you press **Send now** on the extension's settings page.

## What is stored where

| Where | What |
|---|---|
| Memos | One memo per clip. Its text is the selection followed by `— <page title>`, its time is when you clipped, and its source is the page |
| Materials → URL | The page, once. Every memo clipped from the same page is attached to it |

Earlier versions also created a note per page in the **Web clips** folder. The more you clipped, the more thin notes piled up, so this stopped. Notes created before are left as they are; delete or move them as you like.

To read your memos together, select them in the memo collection and quote them into a note, or turn them into knowledge (see [Turning materials into notes and knowledge](/materials-and-citations#turning-materials-into-notes-and-knowledge-ai)).

## Privacy and security

- The extension sends clips only to `127.0.0.1` — Graphium on your own computer. No analytics, nothing to any other server.
- It reads a page only at the moment you clip, and only the tab you clip from. It does not run on every page in the background.
- It asks for these permissions only: **activeTab**, **contextMenus**, **scripting**, **storage**, and access to `http://127.0.0.1`.
- When you connect, the extension receives a code (the pairing code) that lets it send clips to your Graphium. A web page you visit cannot send clips, because it does not have the code. The code cannot read your notes.
- Graphium accepts a request to connect only from a Chrome extension, never from a web page. If some other extension asks, it still cannot connect unless you allow it. Choose **Don't allow** when the numbers differ or when you did not just press **Connect to Graphium** yourself.
- Treat the code like a password: if it leaks, press **Make a new code** in Settings and connect again from the extension.
- Clipped text is stored as plain text. If you later use [AI features](/ai-chat-and-ask) on these memos or materials, the text goes to your AI provider the same way as any other memo or material.
