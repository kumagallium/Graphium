# Setting up AI

AI in Graphium is optional — the app is a complete note editor without it. Until you register at least one model, every AI control (chat, the Composer, Knowledge generation, AI actions on materials) stays hidden, so nothing nags you to configure anything. This page takes you from zero to a working model: where AI runs, how to add a model, where your API keys live, what each model assignment does, and how to track what AI costs you.

## What works without AI {#what-works-without-ai}

Everything in the first column works with no model registered. Everything in the second column needs one: its controls stay hidden until you add a model.

| Works without AI | Needs AI |
|---|---|
| [Writing and editing notes](/notes-and-editor) | [Chat and the Composer](/ai-chat-and-ask) |
| [Steps and labels](/labels-and-provenance#step-blocks) (Input, Tool, Parameter, Output) | [Knowledge pages](/knowledge-layer) (**Add to Knowledge**) |
| [The step list](/labels-and-provenance#process-list) and [plan export](/labels-and-provenance#plan-prov-export) | [Adding handwritten notes from a photo of paper](/labels-and-provenance#paper-notes) (**Import handwriting** in the circle at the bottom right of a note; the AI reads the photo) |
| [Calculations](/notes-and-editor#calculations) | [Extract steps into a note](/materials-and-citations#turning-materials-into-notes-and-knowledge-ai) from a material |
| [Tables and protected columns](/notes-and-editor#protecting-columns) | [Clean copy and summary of a voice note](/voice-notes#summary) |
| [Reading text from images (OCR)](/materials-and-citations#reading-text-from-images-ocr) | [**Add from a recording…** in write by voice](/voice-notes#route-to-steps) |
| [Recording and transcribing a voice note](/voice-notes#recording) | [Asking the chat to edit a note or skill](/ai-chat-and-ask#asking-the-chat-to-edit) (the fix proposals) |
| [Write by voice](/voice-notes#write-by-voice) (AI only fixes mishearings) | |
| [Search with `⌘K`](/how-search-works) | |
| [Bringing in files and folders](/materials-and-citations#bring-in-what-you-already-have) | |
| [Web clip](/web-clip) | |
| [Shared folders](/storage-and-sync#sharing-notes-with-your-team) | |
| [Exports](/storage-and-sync#exports) (Markdown, Word, PROV-JSON-LD, print / PDF) | |
| [MCP App blocks](/notes-and-editor#tool-panels) (they need a connected external tool, not AI) | |
| [Graphium MCP](/mcp-server) (your AI assistant uses it; Graphium itself needs no model) | |

Graphium decides this from the model list: with no model registered, or without the backend (the browser version), the second column's buttons are not shown.

## Models downloaded on first use {#models-downloaded-on-first-use}

Two on-device features use models that are not inside the app. They are downloaded once, automatically, from their official Hugging Face repositories.

| Feature | Model | Size | When it is fetched |
|---|---|---|---|
| Reading text from images | Tesseract is bundled. PP-OCRv6 small is more accurate | about 31 MB | The first time an image is read ([details](/materials-and-citations#reading-text-from-images-ocr)). Until it arrives, Tesseract reads |
| Voice notes and write by voice | whisper large-v3-turbo (small 488 MB and base 148 MB are options) | 574 MB | The first time a transcription is needed ([details](/voice-notes#settings)) |

On a computer with no internet access, connect it once beforehand so the models can be downloaded. After that, both run on your computer without the network.

## Where AI runs

AI features need a small local backend that talks to your model provider, and that backend ships inside the [desktop app](/desktop-app) — it starts automatically, with nothing to install separately. The browser version is an editor preview with no backend, so its AI controls stay hidden and the AI tab shows an upgrade notice with a **Get the desktop app** button instead.

There is no Graphium cloud service in between: the backend runs on your own machine and sends requests directly to the provider you configure.

## The AI tab

Open [Settings](/settings) and pick the **AI** tab. Everything on this page lives there, except the Usage tab covered at the end.

![AI tab with registered models and model assignment](/screenshots/settings-ai-models.png)

::: info Checking the connection
When you launch the desktop app, the backend takes a few seconds to come up. While it does, the **Knowledge** tab in the sidebar reads **Starting the backend…** and the dot beside **Settings** stays grey — it turns green once AI is ready. If the backend never comes up, that same tab offers a **Restart backend** button.

The AI tab checks the backend each time you open it. The top of the **About** tab in Settings shows **Connection Status**: a single **Connected** line when everything works, and a short explanation of what's wrong when it doesn't (the per-part breakdown is under **Details**). When the backend is down, the desktop app also offers a **Restart backend** button there, with **Show log** to see what went wrong.

If the backend stops on its own while the app is running, the desktop app shows a banner at the top of the window — **The AI backend has stopped. Press "Restart backend" to use AI features.** — with the same **Restart backend** and **Show log** buttons, so you don't have to open Settings to recover.
:::

## Adding a model

::: tip Which provider?
- **Already paying for GitHub Copilot?** In **Settings → AI**, click **Connect** under **Use your GitHub account** — no API key, prompts count against your existing plan, and MCP tools (web search, etc.) run natively. This is the simplest way to get full AI in Graphium.
- **Want to try for free first?** Open **Connect with an API key (cloud services)** and tick **Show only services with a free tier**. Free tiers differ widely in how they are counted and how far they go, so compare them in [AI usage and free tiers](/ai-usage-limits) before you choose.
- **Have an API key?** Any of the key-based providers works; the model assignment below lets you mix them.
:::

### One question first {#first-question}

While no model is registered, **Settings → AI** first asks **Which AI do you use now?** Pick what you already have, and only one button appears.

| Choice | Button that appears |
|---|---|
| **A paid ChatGPT plan (Plus / Pro)** | **Continue with ChatGPT** ([below](#chatgpt-plan)). In the browser version, **Get the desktop app** |
| **GitHub Copilot** | **Connect** ([below](#connect-github-copilot-with-one-button)). In the browser version, **Get the desktop app** |
| **A connection my lab or institution gave me** | **Load a file you were given** ([below](#share-a-connection)). If you were only given a URL, **Enter the URL** |
| **Other ways to connect** | Moves straight to **Where do you want to connect?** below. No service is recommended |

**Back to the first question**, above that choice, returns here. You can skip this: bringing records in and searching them works without AI.

### Choose where to connect <Badge type="tip" text="Added in v0.95.8 (2026-10-26)" /> {#choose-where-to-connect}

Under **Registered Models**, click **Add model**. The first question is **Where do you want to connect?** While no model is registered, you can also reach this choice from **Other ways to connect** in [the single question above](#first-question).

| Choice | What happens |
|---|---|
| **Add another model from a service you already use** | Adds another model with a service (and key) you already use. Shown only when a model is registered |
| **Use your ChatGPT plan** | Connects with your ChatGPT Plus / Pro plan with one button ([below](#chatgpt-plan)). Desktop app only |
| **Use your GitHub account** | Connects GitHub Copilot with one button ([below](#connect-github-copilot-with-one-button)). Desktop app only |
| **Connect with an API key (cloud services)** | Pick Anthropic, Cloudflare, Google, Mistral, OpenAI, OpenRouter, or Sakura AI Engine and paste a key ([below](#free-tier-services)) |
| **Run it on this computer** | Connects to a model running in LM Studio or Ollama. No key needed |
| **Connect with an address (your organization's server, etc.)** | For an LLM server your company or lab runs (OpenAI-compatible, etc.) or a service not listed. You enter the address of an OpenAI-compatible server yourself ([below](#connect-with-an-address)) |

Once you pick a service, only the fields it needs appear. Paste your key and Graphium checks the connection for you and picks an everyday chat model from the ones you can use. Click **Add** and you're done. Open **Advanced settings** only if you want to change the address, model, or display name. **Choose another service** takes you back.

![The Connect to OpenAI form with a masked API key, the message Connected. Using gpt-5.6-luna (4 to choose from), and the Advanced settings section open showing API Base URL, Model and Display name, with an Add button.](/screenshots/ai-connect-key-form.png)

### Connect with an address {#connect-with-an-address}

**Connect with an address (your organization's server, etc.)** is for servers that speak the OpenAI API (vLLM, llama.cpp, LiteLLM, Groq, and so on). Anthropic, OpenAI, and Google are under **Connect with an API key**, where **Advanced settings** lets you change the address too, and GitHub Copilot is under **Use your GitHub account**, so this form does not ask for a provider.

Enter the **API Base URL** (usually ending in `/v1`), and an **API key** only if the server wants one. Click **Fetch model list**, pick one from the list (or use **Or enter model ID manually**), optionally set a **Display name**, and click **Add**. The first model you register becomes the default, and the AI features appear throughout the app. Display names must be unique — adding or renaming a model to a name another one already has is refused with a reason shown right in the form.

**A cloud service in your country (example):** if you want your data kept in Japan, Sakura Internet's "Sakura AI Engine" is in the **Connect with an API key** list (its address, `https://api.ai.sakura.ad.jp/v1`, is filled in for you). Its free base-model plan allows up to 3,000 requests a month (past that, limits apply; billing does not start). Check the official [pricing and conditions](https://ai.sakura.ad.jp/sakura-ai/ai-engine/) before you rely on it.

> Note: Graphium's developer is an employee of Sakura Internet. This mention is information from a personal development project, not something the company asked for or paid for. Any other OpenAI-compatible endpoint works the same way.

**Models on your own machine (Ollama, etc.):** small models of about 4–8B parameters can summarize well, but when turning notes into knowledge they sometimes invent numbers or claims that are not in the original note (measured locally in October 2026; see [Can a small model on your own computer be the default AI?](/evaluations/local-models-as-default)). For knowledge building, we recommend a cloud model or a larger one. If Ollama's default context length is too large it uses a lot of memory; setting `OLLAMA_CONTEXT_LENGTH=32768` or so helps.

**LM Studio:** a local model can only take as much as its **Context Length** at load time, and **Max Concurrent Predictions** above 1 splits that room between requests. When the room runs out, LM Studio only answers "Channel Error"; Graphium then says the local model ran out of room and points you to these two settings. Set Max Concurrent Predictions to 1 and a context length of 16,384 or more for cleaning up a voice note (65,536 for summarizing a long meeting), then eject and load the model again — the new values apply only after reloading. Before a voice note's **Clean up** or **Summarize**, Graphium asks LM Studio for the loaded context length and, if it looks too short, says so and lets you **Run anyway** or **Cancel**. When the model is not loaded, another app has loaded a different model, or LM Studio is not running, LM Studio only answers "Bad Request" or similar; Graphium then says the local model did not respond and asks you to check that the model is loaded.

**Models that think before answering (Qwen 3, Gemma 4 and the like):** for a voice note's clean-up they can spend far more on thinking than on writing — in our test a Qwen 3.6 model used about nine times as many tokens thinking as writing, so each part took about five minutes. Clean-up does not need long thinking. The reliable way to turn it off in LM Studio is the model's prompt template: in the model's settings, add `{%- set enable_thinking = false %}` as the first line of the **Prompt Template** (Jinja), then load the model again. Whether a model can switch thinking off this way depends on its template. While a clean-up runs, the block shows how many parts are done and, after the first one, about how long is left.

### Connect GitHub Copilot with one button <Badge type="tip" text="Added in v0.92.2 (2026-10-21)" />

The easiest way to connect GitHub Copilot is the **Connect** button under **Use your GitHub account**. Click it and Graphium does the rest: it fetches the Copilot component if your computer does not have one yet, opens GitHub in your browser for you to approve, and registers the model once the connection checks out. If you are already signed in, no approval is needed. If the browser does not open, click **Approve with a code**, copy the 8-character code, and enter it on GitHub. If Copilot is not turned on for your GitHub account, you will see **Turn on Copilot** and takes you to your GitHub Copilot settings. Prompts count toward your Copilot plan's usage allowance.

![Where do you want to connect? — Use your GitHub account (Connect), Connect with an API key, Run it on this computer, and Connect with an address](/screenshots/settings-ai-connect.png)

::: warning Before you work with research data
What you give the AI — notes, materials, chats — is sent to GitHub Copilot. **On personal plans (Copilot Free / Pro / Pro+ / Max), since April 24, 2026, GitHub may use it to train AI models unless you turn this off** (Copilot Business and Enterprise are excluded). If you work with unpublished data, click your profile picture on GitHub → **Copilot settings** and set **Allow GitHub to use my data for AI model training** to **Disabled**. The **Turn it off in GitHub** link under the button opens the same page. See GitHub's [Managing Copilot policies as an individual subscriber](https://docs.github.com/en/copilot/how-tos/manage-your-account/managing-copilot-policies-as-an-individual-subscriber) for details.
:::

**Students and teachers:** verified students may get Copilot Student, and teachers and researchers may get Copilot Pro, for free (eligibility is reviewed every month). The free education plans are still treated as personal plans, so turn off the use for training as the warning above says. See [GitHub's page on free access](https://docs.github.com/copilot/how-tos/manage-your-account/get-free-access-to-copilot-pro) for the conditions.

**When your sign-in expires:** GitHub sign-in can lapse after a while. When it does, the top of **Settings → AI** shows "You have been signed out of GitHub Copilot" — click **Sign in again**. The same action is available as **Sign in to GitHub again** on the Copilot model's row in the list. You only approve in the browser; the registered model stays as it is.

**For terminal users:** if you have already signed in with the GitHub Copilot CLI (`npm install -g @github/copilot`, then `copilot` once in a terminal), **Connect** uses that sign-in and needs no approval. To add another Copilot model, use **Add another model from a service you already use**, pick GitHub Copilot, and click **Fetch model list**. To switch GitHub accounts later, click **Sign in to GitHub again** on the Copilot model in **Settings → AI** and pick the other account in your browser.

::: info The Claude subscription provider was removed
### Connect with your ChatGPT plan {#chatgpt-plan}

If you have a personal ChatGPT Plus or Pro subscription, click **Continue with ChatGPT** under **Use your ChatGPT plan**. ChatGPT opens in your browser; sign in and allow Graphium to use your plan. When you are done, the Graphium screen updates and lists the models your plan offers. Choose one and click **Add** to register it. No API key is needed. Graphium itself stays free, and AI use counts toward your ChatGPT plan's allowance.

This uses "Sign in with ChatGPT", which OpenAI offers to open-source apps that run on the user's own computer. Graphium receives only the permission to call AI on your plan; it cannot see your ChatGPT conversations or API keys. The permission is stored in Graphium's data folder on this computer, readable only by you.

- **See or adjust usage:** **Manage usage** on the registered model's row opens Usage in ChatGPT settings. Graphium tells you when a limit is reached, but it cannot see how much is left or when it resets — check ChatGPT settings for that.
- **Sign out:** click **Sign out** on the model's row. The model stays registered, so signing in again makes it work as before. You can also disconnect Graphium from ChatGPT settings.
- **If you have been signed out:** the top of **Settings → AI** shows "You have been signed out of ChatGPT" — click **Sign in again**.
- **Add another model:** in **Add model**, click **Continue with ChatGPT** again. If you are still signed in, the model list appears without opening the browser. You can also pick ChatGPT under **Add another model from a service you already use** and choose from the same list.
- **It works with personal Plus / Pro plans:** the free plan, and workspaces provided by an organization — a company, a school, or a researcher program — may not work. On 2026-11-13, sign-in could not be completed with a personal account on the free plan, nor with an academic researcher workspace (with plan use allowed by its administrator). OpenAI's own sample code gave the same result. It can look like one of three things. In every case, sign in with a personal Plus / Pro account or connect another way.
  - The browser shows an authentication error saying that your organization restricts access to this open-source app. The organization's settings have it turned off. Graphium is told nothing, so click **Cancel** in Graphium. An organization's administrator can allow it in the external access settings of OpenAI's admin console.
  - The permission screen says that a required permission is unavailable and you can't continue with this workspace and plan, and **Continue** cannot be clicked. Click **Cancel** in Graphium.
  - You get as far as allowing it, and Graphium then says "ChatGPT did not complete the sign-in for this account". ChatGPT gives no reason.
- **If port 1455 is in use:** the first sign-in waits for ChatGPT's reply on port 1455 of this computer. Finish signing in with any other app that uses the same port (Codex, for example), then try again.

::: warning If you work with unpublished data
Notes, materials, and chat content you pass to the AI are sent to OpenAI as use of your ChatGPT account. OpenAI's "Sign in with ChatGPT" documentation does not say whether content sent this way is used for training (as of 2026-11-13). If you work with unpublished data, turn off **Improve the model for everyone** under **Settings → Data controls** in ChatGPT, or choose a connection that states it is not used for training (such as OpenAI with an API key).
:::

OpenAI still treats this as a preview, so eligible plans and conditions may change. Some features are not available through plan usage, such as image generation and file search (Graphium's chat, knowledge ingest, and checks are within scope).

Earlier versions offered a **Claude (Subscription · Claude Code)** provider that ran AI through a Claude Pro/Max plan. It was removed because Anthropic's terms do not permit third-party apps to use subscription authentication. Any model registered through it disappears from the list on first launch after updating — register another provider instead. Anthropic API keys are unaffected, and the GitHub Copilot provider above fills the same no-API-key role.
:::

### Connect with an API key (including services with a free tier) <Badge type="tip" text="Added in v0.94.8 (2026-10-22)" /> {#free-tier-services}

Open **Connect with an API key (cloud services)** under **Where do you want to connect?** to see the cloud services you can connect with a key, in name order, with the same facts for each. Services with and without a free tier are in one list, and none of them is recommended.

- Tick **Show only services with a free tier** at the top to list only those
- Each service shows three things
  - **Free tier**: roughly how many papers a month, or how many chat turns, in Graphium. Services without one say "No free tier — you pay for what you use"
  - **Training**: whether what you send is used for AI training. For services that do, this line is shown in a warning colour
  - **Sign-up**: what signing up needs

The figures and how to compare the services are in [AI usage and free tiers](/ai-usage-limits). **Compare in detail** in the list opens it too.

![The list of cloud services you connect with an API key: "Show only services with a free tier" at the top, and each service with Free tier, Training, and Sign-up](/screenshots/settings-ai-free-providers.png)

- **Get a key** opens the page where that service issues API keys
- **Connect** shows a screen with just the key field. Paste your key and Graphium checks the connection and picks the model the list expects (otherwise the newest of the service's everyday family)
- For Cloudflare Workers AI, an **Account ID** field also appears. Enter the 32-character ID shown on the right of your Cloudflare dashboard, and the address is filled in
- The figures are as of the date they were checked. Six months after that date, the list says it may be out of date. Check each service's own page for the current terms before you rely on it

### Share a connection as a file {#share-a-connection}

When one person in a lab has connected Graphium to something (such as the lab's own server), they can hand that connection to others. Whoever receives it opens the file and is connected, without typing an address or picking models.

**Sharing**

1. On the **AI** tab, press **Share connection** next to **Registered models**.
2. Pick the connection and the models to include. **Your name** is shown on the receiver's check screen.
3. Choose whether to include the key. If the destination needs no key, you can leave it out. To include it, paste the key again (saved keys can't be read back).
4. With a key, **Encrypt with a passphrase** is on by default. Pass the passphrase on another way than the file (for example, in person).
5. Press **Save file** to get a `.graphium-ai.json` file.

**Receiving**

1. On the **AI** tab, open **Add model** (or the chooser already showing if nothing is registered) and pick **Load a file you were given**.
2. Choose the file. You see the **destination** (where the note content you give the AI is sent), who sent it, and the models to add. Check that the destination matches what the sender told you.
3. If the key is encrypted, enter the passphrase.
4. Press **Load** to register the models.

- Existing connections are never replaced. The same model at the same destination is skipped as already added. If only the name clashes, it is added under another name such as "Name (2)".
- You can share connections made with an API key or an address. GitHub Copilot and ChatGPT plans need each person to sign in.
- Anyone who has the file can use the connection. If a file with a key leaks, make a new key at the destination and share again. A key included without encryption can stay in the history of shared folders or email even after you delete it.
- A loaded key is stored in the same place as one you register yourself (next section).

### Where your API keys live

Keys never leave your machine except to reach the provider you registered. On the macOS desktop app they are stored in the macOS Keychain; on Windows they live in a local file inside your Graphium data folder. Prefer a scoped, spending-capped key — details in [SECURITY.md](https://github.com/kumagallium/Graphium/blob/main/SECURITY.md).

### Per-model pricing

Click **Edit** on a registered model to set its **Pricing** — input and output rates in USD per 1M tokens, both optional. For well-known models Graphium shows a reference price you can apply with one click (**Use … / …**). These rates feed the cost estimates on the Usage tab; models without pricing simply show token counts.

### Reads images {#reads-images}

**Edit** on a registered model also has a **Reads images** switch. Features that show photos or figures to the AI (images pasted into chat, [handwritten notes](/labels-and-provenance#paper-notes)) pass images only to models with this switch on.

It starts from a guess based on the model's name. Claude, Gemini, GPT-4o and later, and models whose name contains Gemma 3, Gemma 4, Llama 4, Qwen-VL, LLaVA and the like start on. So do four models I confirmed can read images: Kimi-K2.7-Code, Qwen3.6-35B, GLM-5.3-Flash and DeepSeek-V4.1-Flash. On an OpenAI-compatible endpoint, a model whose name says nothing (one your organization named, for example) starts off. If you know it can read images, turn it on here. If sending it an image fails, turn it off.

## Model assignment <Badge type="tip" text="Changed in v0.125.0 (2026-11-08)" /> {#model-assignment}

**Model assignment** sits right below **Registered Models** and starts open (press the heading to close it; it then shows the current model of each tier on one line). It decides which registered model handles which job. Only the light work model matters at first — leave the others empty and every AI feature uses the light work model; the rest are optional refinements. The slots are arranged by the nature of the work, not by feature (light = checking and judging, standard = summarizing your notes, advanced = writing at length without adding what the source does not say).

<Badge type="tip" text="Added in v0.168.0 (2026-11-25)" /> With **only one model registered** and no per-tier model chosen yet, the three tiers are replaced by one line, **All three processing steps use "(model name)"**, because there is nothing to choose per tier. Below it are the **Use standard work** and **Use advanced work** switches and a caution that heavy work may not go well, depending on the model. **Settings per processing step and model guide** opens the three tiers below. With two or more models, or once a tier has its own model, the three tiers show from the start.

Once you have registered a model, **Registered Models** collapses to a one-line list of names so the assignments stay near the top. Click the heading to open the list again to edit or delete a model.

Assignments remember a model by its display name. Rename a model and the assignments that chose it follow the new name (unless another model already has that name — then the field shows "(not found)" so you can choose again). When you delete a model, the delete confirmation lists the assignments that use it, and deleting it sets them back to empty (the default). If a name that no longer matches any model is left over, its field shows "(not found)"; choose again in that field (the default at the top is also available). If you don't reopen Settings before that name goes stale, AI actions don't quietly switch to a different model — they're refused with a message telling you to pick a model again.

| Assignment | Used for |
|---|---|
| **Light work model** | Light work: [AI Chat](/ai-chat-and-ask), lint (AI analysis), source checks, topic merging and routing, judging duplicate insights, titles and world grounding. Every other tier falls back to it when left empty (AI Chat can be set separately with **Chat model**). A fast model, or a local one (LM Studio or similar), is enough |
| **Standard work model** | Adding to Knowledge, topic revision and organizing, extracting procedures from URLs, PDFs and Word files, and topic-type tagging. Left empty, it uses the light work model |
| **Advanced work model** | Translating PDFs and web pages, aligning names in procedure notes, drafting experiment plans from answers and checking what they rest on, insight discovery, reading [handwritten notes](/labels-and-provenance#paper-notes) from a photo (if this model [can't read images](#reads-images), the standard or light work model that can), voice record work (Clean up, Summarize, Write by voice, sorting; unless set separately under Voice notes), and chat replies while [Research before answering](/ai-chat-and-ask#letting-the-ai-search-again) is on (unless you picked a chat model). Left empty, it uses the standard work model, then the light work model. A strong model is a good fit |
| **Embedding model** | Semantic search over notes and Knowledge. Requires an OpenAI or OpenAI-compatible provider; leave empty for a text-match fallback. Use **Test embedding** to verify the model actually supports embeddings. If this field ever shows a name followed by "(cannot be used for embeddings)" — typically after hand-editing settings — that model exists but isn't from an OpenAI-compatible provider; choose another one (the default at the top is also available) |

**Chat model** <Badge type="tip" text="Added in v0.129.8 (2026-11-10)" /> sits apart from the tiers, in the **Chat** group under Settings → AI. Left empty, ordinary answers use the light work model, and answers while **Research before answering** is on use the advanced work model. When you pick a model, chat answers come from it, including while Research before answering is on. Chat and note titles still use the light work model whichever you pick. It is not one of the difficulty tiers because the choice runs the other way: bulk jobs suit a cheap model, while a conversation you read and think through suits a smart one.

### Turning a tier on or off <Badge type="tip" text="Added in v0.125.6 (2026-11-09)" /> {#turning-a-tier-on-or-off}

**Standard work model** and **Advanced work model** each have a switch left of the heading (**Use standard work**, **Use advanced work**). If you only want the work your model can handle, turn a tier off. Both start on, for new and existing users alike.

| Tier turned off | What no longer appears |
|---|---|
| **Standard work** | Add to Knowledge (notes, memos, materials, chats, and "add all" after intake), regenerate, merging and rebuilding topics, Auto-tidy, and topic-type tagging. Claims, and the insights built on them, are not used either |
| **Advanced work** | Experiment plans from answers, insights (including discovery during ingest), voice-note clean-up and summaries, and **Research before answering** |

- Translation and procedure extraction work while either tier is on. With standard off, procedure extraction runs on the advanced work model; with advanced off, translation runs on the standard work model. With both off, neither appears.
- Turning a tier off does not delete anything. The pages, notes and clean copies you made stay readable, and the entry points come back when you turn the tier on again.
- The model you chose for that tier is kept.
- **Light work model** has no switch. If you use AI at all, this tier always runs.
- The **Chat model** field shows even when advanced work is off (only the **Research before answering** switch disappears then).
- The [Graphium MCP](/mcp-server) tools that create claims and insights are not affected: the connected assistant makes them with its own model.

Under each tier, a **Model guide** shows which kinds of model fit that job (good fit ✓, conditional −, or poor fit ×). <Badge type="tip" text="Changed in v0.168.0 (2026-11-25)" /> The finer differences between tasks are under each tier's **Details**, and a single link at the end of the three tiers leads to [what we measured](/evaluations/hosted-models-by-name), a table by model name. How the sizes were first sorted is in [an earlier measurement](/evaluations/model-tiers-by-feature).

![The light, standard and advanced tiers, each with its model guide](/screenshots/settings-model-guide.png)

Below **Model assignment**, two more sections each have their own on/off switch — **Use world grounding** and **Use insights** — both off the first time you use Graphium. World grounding stays on if you've used it before; insights are off by default for everyone (turning either off just hides its buttons and results; nothing already saved is lost):

- **World grounding**: an **Auto-ground new knowledge** toggle (off by default), which world-checks newly created insights and claims in the background. See [World grounding](/ai-grounding) for how checks and the local knowledge base work.
- **Insight discovery**: insights run on the **Advanced work model**; this section holds the **Insight test**, covered below. (World grounding has no model selector of its own: it always runs on the **Light work model**.)

### How capable a model does each job need?

Graphium is model-agnostic, but the jobs are not equally demanding. A rough guide:

| Job | What it demands | Works well with |
|---|---|---|
| Claim extraction, topic grouping, chat | Careful reading and faithful extraction | Most mid-size and larger models, including good local ones |
| **Insight generation** (abstraction across Claims) | The hardest step in the pipeline: lifting domain findings into transferable rules without diluting them into platitudes | **A frontier-tier model** — for example Claude Opus or Claude Sonnet, or another vendor's flagship. Assign it as the **Advanced work model** under **Model assignment**. "Reasoning-capable" or merely large is not enough by itself: in our testing, a 120B-class open reasoning model produced only restatements of the Claims where a frontier model found real cross-Claim patterns |
| Procedure structuring (PROV extraction) | Strict structured output over long documents | Frontier-tier models are the most reliable here too |
| Embeddings | An embeddings endpoint (not chat) | An embedding-capable model — use **Test embedding** to verify |

If Insights seem rare or read like restatements of your Claims, switch only the **Advanced work model** to a stronger one and run discovery again — the [FAQ](/faq) walks through this one-variable experiment.

### Insight test <Badge type="tip" text="Added in v0.45.0 (2026-08-25)" />

Rather than trusting a recommendation, you can measure the model you picked. In the **Insight discovery** section (turn on **Use insights** to reveal it), **Test insight model** in the **Insight test** block runs the advanced work model once over three bundled test Claims about bread-making and shows the Insights it produced right there.

![Insight test, with the bundled Claims and the expected answer expanded](/screenshots/settings-insight-test.png)

Open **Show what the test contains** to see the three Claims and the expected answer before running: two of the Claims (under-kneaded dough collapses, over-proofed dough collapses) should fold into one rule about a viable range, and the third — a one-off note about today's flour — is there as noise. A capable model returns that folded Insight; a struggling one returns restatements of the Claims, or nothing.

Each candidate shows which Claims it cites, and a **possible restatement** badge when its wording barely differs from a source Claim. A summary line counts the folds and restatements so a long result stays readable. The test runs the same multi-stage pipeline as real discovery, so it takes from tens of seconds to a few minutes — that wait is itself a preview of discovery speed with this model.

Nothing from the test is written to your notes or Knowledge: the test Claims live in the app itself, and the result is kept only until you close the app (or press **Clear result**).

## MCP servers <Badge type="tip" text="Added in v0.13.6 (2026-06-04)" />

MCP (Model Context Protocol) is an open standard that lets the AI chat call external tools — web search, file access, your own APIs. Graphium connects to MCP servers directly; open Settings → **Connections**; under **MCP Servers** in the **Connect external tools (MCP)** group (open from the start), click **Add MCP server**. You don't need to write any JSON.

### Pick a tool and paste a key <Badge type="tip" text="Added in v0.113.0 (2026-11-04)" />

**Add MCP server** opens **What do you want to connect?**

![What do you want to connect? Tavily (tavily.com) sits at the top with a Set up button and its free allowance. Below, Search the official list shows results: Exa published by exa.ai and a Tavily wrapper published by github.com/pipeworx-io, both reached over the internet, and chempane published by github.com/chempane, marked Runs on the server that runs Graphium (PyPI) as seen in a browser — all with Set up. Advanced setup (JSON, manual, registry) is at the bottom.](/screenshots/settings-mcp-connect.png)

- **The list at the top** holds tools Graphium has checked. For now that's **Tavily**, a web search for the AI (1,000 credits a month free, one basic search uses 1, no card needed). Click **Set up**, open **Get a key from Tavily** to create a key, paste it into **API key**, and click **Connect and check**. Graphium checks the key first; if it's wrong you'll see a message asking you to copy it again, and nothing is added.

![Connect Tavily, published by tavily.com: one API key field, a Get a key from Tavily link, a note that the key is saved in Graphium on this computer and only used to connect to tavily.com, and the Connect and check button.](/screenshots/settings-mcp-connect-key.png)
- **Search the official list** searches the official [MCP Registry](https://registry.modelcontextprotocol.io). Results appear as you type, from three characters on. Each result shows who publishes it (**Published by …**), how the registry verified that name (**Verified GitHub account** for `io.github.<name>/…`, **Verified domain owner** for the rest; this checks who owns the name, not what the server does), and the date of its latest release. The registry also lists servers made by third parties, including ones that relay your key through someone else's server, so check the publisher before you pick one. Search by the name of the service, in English (`github`, `notion`, `google drive`). Servers published from `<name>.com` or the GitHub account of that name come first (still check the publisher), ones their publisher has deprecated are marked and come last, and at most 50 are shown. Servers you can reach over the internet show **Set up**; the fields they need (an API key, for example) are built from the registry entry.
- **If you don't know the name** <Badge type="tip" text="Added in v0.221.11 (2026-12-18)" />, there are two ways:
  - **Find by purpose** buttons (**Search the web**, **Find papers**, **Draw figures**, **Tables and data**, **Docs and notes**, **Calendar and chat**, **Code**). **Picked by Graphium** shows a few servers chosen by looking at the publisher, the repository and recent updates, with the date they were chosen. Graphium has not checked later versions or whether they connect, so still check the publisher. Below them, **Other matches** lists what a fixed set of English words finds (for **Draw figures**: `chart`, `plot`, `diagram`, `mermaid`). No AI is used. The buttons are not a full list of what is there: for anything else, type what you need and press Enter.
  - Type what you want in your own words (for example `draw charts`) and press **Enter**. Text with non-English characters is not searched while you type. English words are searched as a name first; if nothing has that name, press Enter again. On Enter, the AI model you set up turns it into up to five English words that tend to appear in server names, and Graphium searches for each. The words it used are shown above the results. Only your text is sent to the AI. Without an AI model, use an English name or the purpose buttons.
- **Servers that run as a program (npm or PyPI packages)** <Badge type="tip" text="Added in v0.184.1 (2026-12-02)" /> also show **Set up**, marked **Runs on this computer** in the desktop app (in a browser or a self-hosted Graphium: **Runs on the server that runs Graphium**):
  - Graphium looks for `npx` (Node.js) or `uvx` (uv) on its own, including the usual install places the desktop app may not see. If Node.js is missing, it says so and links to the install page; it does not install Node.js itself.
  - If uv is missing, the macOS and Windows desktop apps show an **Install uv** button. It downloads the official uv release (about 15 MB) and keeps it inside Graphium's own data folder — your computer's other settings are not changed, and nothing is downloaded until you press the button. A uv you installed yourself is always used first. When a Graphium update moves to a newer uv, the copy Graphium downloaded is replaced in the background. Elsewhere (for example a server you run on Linux), Graphium links to uv's install page instead.
  - Fields appear only for the settings the server declares (an API key, for example). Suggested values are shown as examples, not filled in.
  - Before adding, Graphium shows the exact command it will run, with the version pinned (for example `…/uvx chempane==0.12.0`). Add it only if you trust the publisher.
  - The first check downloads the package, so it can take a minute or two.
  - Entries that would need more than that — no exact version, extra options for `npx` / `uvx`, a package source other than the official npm or PyPI, or settings that change how Node.js or Python themselves behave — still say to use **Advanced setup**.

**When a newer version is out.** <Badge type="tip" text="Added in v0.222.3 (2026-12-18)" /> A server that runs with a pinned version (`uvx <name>==<version>` or `npx -y <name>@<version>`, which is how servers from the official list are added) keeps that version: a new release never runs on its own. Instead, when you open Settings, Graphium asks where the package is published (PyPI or npm) for its latest version, and the server's row says **New version available (0.1.0 → 0.2.1)**. Press **Update** to see the command with the new version; only after you confirm is the version changed. Other arguments and settings stay as they are. Only regular releases are suggested (no betas or release candidates), and nothing is asked for servers written another way or set to fetch packages from another index (for example a company mirror). The package name is what is sent, the same name `uvx` / `npx` already send when they start the server.

**Connect and check** runs the same check as the list's **Test connection** button and only adds the server when it answers. The server is saved right away. Removing a server or turning it on or off is saved right away too.

### Advanced setup

**Advanced setup (JSON, manual, registry)** at the bottom of the same panel opens the original form, with three modes:

| Mode | How it works |
|---|---|
| **Paste JSON** | Paste the `mcpServers` JSON straight from a server's README and click **Import**. Multiple servers, both local and remote, in one paste |
| **Manual** | Fill the form yourself. **Local** servers take a **Command**, **Arguments (one per line)**, and **Environment (KEY=value, one per line)**; **Remote** servers take an **Endpoint URL**, a **Transport** (**SSE** or **Streamable HTTP**), and an optional **API key** |
| **From registry** | Enter a **Registry URL** for a [Crucible Registry](https://github.com/kumagallium/Crucible), click **Fetch servers**, and add candidates from the list |

**Local** servers are launched and managed by Graphium over stdio, the same way Claude Desktop does — you never start or stop a process yourself. This requires the desktop app, since a browser can't launch local processes. **Remote** connects to an already-running server by URL. Because a local server runs a command on your computer, Graphium shows that command (and the names of any environment variables, never their values) and asks you to confirm before adding a new local server or changing its command, arguments, working folder or environment. Add it only if you trust where it came from. If the README's JSON has a `cwd` (the folder the command runs in, as in `"cwd": "/path/to/repo"` with `uv run`), Graphium uses it too — replace the sample path with the real folder on your computer. If the folder doesn't exist, the custom block in your note tells you the working folder can't be used.

Every server in the list can be toggled on and off, edited, or removed. Editing always uses the advanced form. One practical tip from the app itself: adding a web-search server (e.g. Tavily) lets External grounding search the live web on any model.

### Asking before a tool changes something <Badge type="tip" text="Added in v0.114.0 (2026-11-04)" />

The AI in chat picks and calls tools on its own. Before it calls a tool that can change things outside Graphium — posting to Slack, sending, deleting — Graphium stops and asks **Allow this tool?** The dialog shows which server and tool the AI wants to use and **What it will send**, value by value. **Run it** runs the tool; **Don't run** (or closing the dialog) skips it, and the AI is told you declined so it can explain what it would have done. If you don't answer within 5 minutes, the tool isn't run.

![Allow this tool? The AI wants to use "Post a message" from "slack". What it will send: channel #bakery-lab and a text about proofing at 28 °C for 90 minutes. A checkbox reads Don't ask again for "slack", and the buttons are Don't run and Run it.](/screenshots/chat-tool-approval.png)

Graphium decides from the labels a server puts on its tools. Tools marked read-only (Exa's search, for example) run without asking. Tools without a label are treated as ones that can change things, so they ask too. If a server only reads, tick **Don't ask again for "…"**; each server in the list has an **Ask before running tools that can change things** checkbox to turn asking back on. Tavily from the checked list is added so that only its search runs without asking; its tools that fetch or crawl a URL still ask before they run.

#### Tools that send to a URL, and tools that changed {#url-and-changed-tools}

A read-only label is the server author's own claim. Even a tool that only reads delivers whatever is written into a URL to that address when it opens it. So Graphium asks before these two kinds of call, even when the tool is labelled read-only:

- **Tools that take a URL**: recognised from the names and formats of the values they take (`url`, `link`, `endpoint` and so on). Graphium also asks when a URL appears anywhere in the values being passed. The dialog lists the URLs under **Where it will send**.
- **Tools that changed since last time**: when a tool's description, the values it takes or its labels differ from when you last approved it, Graphium asks before its next run. Servers started with `npx` or `uvx` can change this way when they update. The change is also noted once at the end of a chat answer.

Both are asked even for servers set to **Don't ask again for "…"**, because that setting only skips the check for tools that can change things. For the same reason, these two checks don't offer the "Don't ask again" checkbox.

- What a tool looked like last time is recorded on this device. A server used for the first time, and servers you used before this check existed, are recorded without a notice.
- When a changed tool asks, **Run it** records its current contents as approved.
- Tools used from a panel in a chat or a note follow the same rules. One exception: when a tool that only the panel can use (the AI cannot call it) is called again and again with the same URL and the same values, changing only where and how much to read, Graphium asks only the first time while that panel stays open. A PDF panel reading the same PDF in chunks is the typical case. A different URL or any other different value asks again, and reopening the panel starts over.
- A panel may also call a tool again and again on its own, such as polling for changes. When the tool is one that only the panel can use (the AI cannot call it) and the dialog asks only because it may write (not because of a URL or a change), a choice appears: **Don't ask again for the same "tool" call while this panel is open**. Calls that differ only in a position or sequence number count as the same; if any other value changes, Graphium asks again. It is not saved. Reopening the panel asks again. The default is to ask each time.
- If you choose **Don't run** for a tool a panel asked for, Graphium stops the tools that need confirmation from that panel without asking again while it stays open (they are not run). A panel that keeps calling the same tool no longer brings the dialog back again and again. Choose **Ask again** under the panel to be asked again. If you decline right after opening a note (before touching the panel or letting anything run), the panel is replaced by the saved input and result. Choose **Review and show** to reopen the panel and be asked again.

**Connecting Asterism.** When the Asterism integration is on under **Prototype features**, a **Find and connect Asterism** button appears under the server list. It looks for a running Asterism (the desktop app on port 8765, or `asterism-local` on 8080), registers its `/mcp` as **asterism**, and runs the connection test for you. The chat AI can then query your Asterism knowledge graph — which datasets exist, what their rows say, and where each table came from.

Note that this is Graphium as the **client**, reaching out to other tools. Graphium can also run as an MCP **server**, so that an assistant outside Graphium — Claude Desktop, Claude Code, Cursor, and others — reads your notes from the outside. See [Connecting an AI assistant](/mcp-server). The two are independent.

## The Usage tab <Badge type="tip" text="Added in v0.12.0 (2026-05-28)" />

The **Usage** tab in Settings shows **AI Usage**: token consumption per AI feature, so you can see where your budget actually goes.

- Switch the range with **Day** / **Month** / **Year**; the tab shows **Total tokens**, **Estimated cost**, a **Tokens over time** chart, and a **By feature** breakdown.
- Costs display in USD or JPY — toggle the currency and edit the conversion rate (**1 USD = ¥**) inline.
- Subscription models are marked **Subscription (no per-token cost)** — tokens are counted, but no cost is estimated.
- Changed a model's pricing after the fact? **Recalculate cost** recomputes the last 90 days of events with the current per-model rates. Older monthly summaries are unaffected.

![The Usage tab of the Settings dialog with Month selected, showing Total tokens, Estimated cost, a Tokens over time bar chart by month whose bars vary in height, the By feature breakdown with a cost for every feature, the USD/JPY toggle with a 1 USD = ¥ rate, and a Recalculate cost button.](/screenshots/settings-usage-tab.png)

Usage tracking runs on the backend, so it is part of the desktop app.

## Next steps

With a model registered, the AI surfaces light up across the app: [AI chat and the Composer](/ai-chat-and-ask), the [Knowledge layer](/knowledge-layer), and [world grounding](/ai-grounding).
