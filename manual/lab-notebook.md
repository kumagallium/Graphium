# Using Graphium as a lab notebook

A record of something you tried can come back with a question: "since when did this result exist?" It comes up in peer review, research-integrity checks, agreements between collaborators, and when explaining prior use for a patent. It is not only research: recipe and product trials and design work run into the same question.

Paper lab notebooks answered it by dating each page, binding the pages, and making it hard to tear one out. An electronic lab notebook (ELN) does the same job on screen.

This page sets out how far Graphium goes for that use. In short: **you can use it as a research record that you can later show as evidence.** It is **not a regulated electronic lab notebook.**

## What it does and does not do

| What a lab notebook needs | Graphium | Feature |
|---|---|---|
| Records are kept with dates | Yes | Every save stays in the history ([History and versions](/notes-and-editor#history-and-versions)) |
| How something was made is kept | Yes | Steps, inputs and results are linked as provenance (PROV) ([Labels & provenance](/labels-and-provenance)) |
| Milestones can be kept | Yes | **Save version** ([details](/notes-and-editor#version-snapshots)) |
| Changes are detectable | Yes | **Seal as evidence** burns a hash of the content into a seal file ([details](/notes-and-editor#seal-as-evidence)) |
| A third party can check "this existed before this date" | Yes | A sealed point gets two outside timestamp proofs. The exported zip can be checked without Graphium |
| Proves who wrote it | No | The name is self-declared ([Settings](/settings) → **Sharing** → **Your name**). There is no identity check. A handwritten signature does not change that: the name is still the one the signer typed ([Sign a note](#signatures)) |
| Records cannot be deleted | No | The files on your computer can be deleted by their owner. Deleting a seal in the middle shows up as a gap in the chain, but deleting the most recent seal does not |
| A witness signs off | Partly | A note can be signed by hand, with the role "reviewer" or "witness", and on a shared note other people can sign from their own computers ([Sign a note](#signatures)). Whether the signer is who they say is not checked |
| Nothing is missing | Partly | Only the points you seal get outside timestamps. Days you do not seal have none |
| Regulatory compliance (21 CFR Part 11, GLP and so on) | No | Audit trail, electronic signature and access-control requirements are not met, and Graphium does not claim them |

"Proof" here means only **"this content existed before this time."** It does not cover whether the content is correct, whether you came up with it yourself, or whether an AI generated it.

## A suggested routine

1. **Write as usual.** Putting procedures in step blocks and labelling inputs and results makes it easier to explain how you got there later.
2. **Save points at milestones.** When a run is done, when a result comes in, or before you show it to someone, press `⌘⇧S` (`Ctrl+Shift+S` on Windows). A name makes it easier to find later.
3. **Seal the points you may need as evidence.** Press the lock button (**Seal as evidence**) on that row of the history. Only a hash of the content leaves your computer; the text and media are not sent.
4. **Keep the exported zip somewhere else too,** such as a lab NAS or an external disk. Sealed records are files on your computer, so keep a copy in case the computer fails.
5. **Check now and then.** **Check the seal** compares the records with the timestamp proofs inside the app.

Nothing is sent anywhere until you seal. If you do not use Graphium this way, nothing changes as long as you do not press the button.

## Sign a note {#signatures}

You can sign the content of a note by hand, like the "performed by" and "checked by" signatures in a paper notebook.

**How to sign**

1. Choose **Sign** from the note's "…" menu. If you have a shared note open in the shared folder view, press **Sign** under the heading instead.
2. Check your name and pick a role: **author**, **reviewer** or **witness**.
3. Sign by hand in the box and press **Sign**.

The signature takes in the whole note as it is at that moment, and the same content is kept in the history. The signing date is the clock of the device (for reference); the time to rely on is the timestamp proof's. If the two differ by a day or more, the list says so. The note's heading shows **Signatures N**; it opens a list with each signature's handwriting, name and role, date, timestamp proof and current state.

**The timestamp proof**

In the desktop app, only a hash computed from the signature record is sent to the timestamp authority, and the receipt it returns is attached to the signature. The note's text and your name are not sent. This lets you say "this signature and this content existed before this time." If no receipt could be obtained, the list says "pending" and Graphium tries again the next time you open the note. The web app adds no timestamp proof. How it works is the same as in [About the timestamp proofs](#about-the-timestamp-proofs).

**If you change the note after signing**

The signature is not removed or invalidated, because it is tied to the content as it was when signed. The list says **Changed since signing** and the mark in the heading turns to a warning colour. **Open the signed version** (**Open the content as signed** for a signature in the shared folder) opens the note exactly as it was signed.

When it says "unchanged", what is compared is the body, labels and links. The title and other attached information are not included.

**On a shared note**

In the app, a note in a shared folder can only be rewritten by its owner. So each signature is placed in the shared folder as the signer's own record. The owner and other people sign the same way, each from their own computer, under the name in [Settings](/settings) → **Your name**.

- A signature someone else placed also shows in the signature list of the owner's own note
- When the owner signs the local note and the shared copy is known to be current (still as it was when last shared), the same signature on the shared content is also placed in the shared folder. If it is not current, or this cannot be told (for example the owner added text after sharing, or the note was shared by an older version), it is not placed and that signature shows **Not in the shared folder**. Choose **Update shared copy** and sign again for others to see it
- Graphium re-checks signatures placed by other people from their contents. One that does not match is shown as **Problem**; one that could not be read or is too large is shown as **Could not be read**; neither shows a timestamp. At most 200 per shared note are shown, and the rest are reported as "N more are not shown"
- Only the device that placed a signature adds its timestamp proof later
- If the shared folder cannot be written to (no permission, not connected), the reason is shown

**Withdrawing**

You can withdraw your own signature with **Withdraw** in the list. The record is kept and shown as **Withdrawn**. The app does not let you withdraw someone else's signature. But anyone who can write to the shared folder can edit or delete the files in it directly, and the app cannot prevent that.

**What this promises and what it does not**

| | |
|---|---|
| Promises | The signature is tied to the content of the note as it was when signed. With a timestamp proof, this signature and content existed before that time |
| Does not promise | That the signer is who they say. The name is self-declared; anyone who can write to the shared folder can place a signature under someone else's name |
| Does not promise | That a signature record is not deleted or altered. People who can write to the shared folder can change or delete the signature files directly. An alteration shows as "Problem"; a deletion leaves no trace that the signature existed |
| Does not promise | A regulated electronic signature. The requirements of 21 CFR Part 11 and similar are not met |

## Where it fits and where it does not

**Where it fits**

- You want your own or your team's research records kept in a form that can show "this existed before this date"
- You want to hand a record of a point in time to someone before submitting a paper or starting a collaboration
- You want material at hand to explain the timing of an idea or how a prototype came about

**Where it does not**

- Records submitted to regulators, such as drug or medical-device development (Part 11, GLP, GMP)
- Your institution prescribes a specific ELN or an approval procedure (such as a supervisor's countersignature)
- You need to prove the writer's identity

If your institution has rules for research records, those rules come first. Sealing in Graphium does not replace them. Whether it meets what those rules ask for is a question for the people responsible at your institution.

## About the timestamp proofs

A sealed point gets two timestamp proofs of different kinds. Both come from free public services, and neither needs an account or an API key.

| | Proof that arrives at once | Proof confirmed in a few hours |
|---|---|---|
| Service | [FreeTSA](https://freetsa.org/) (an RFC 3161 time-stamping authority) | [OpenTimestamps](https://opentimestamps.org/) (anchored in Bitcoin) |
| What you trust | The authority's signature | The Bitcoin block chain |
| How to check | `openssl ts -verify` | `ots verify`, or opentimestamps.org |

Two proofs are used so that the record does not rest on a single operator. If one service stops, the other proof remains. The steps for checking are in [What is in the evidence zip, and how to check it without Graphium](/notes-and-editor#seal-as-evidence).

**What is sent to the services, and what is not**

| | |
|---|---|
| Sent | Only a hash (SHA-256, 32 bytes) computed from the sealed content. OpenTimestamps gets that hash mixed with a random value, so the records at the two services cannot be matched with each other |
| Not sent | The note's text, title, media, or your name. The content cannot be recovered from the hash |
| Visible to the services | Your IP address and the time (which computer sealed something, and when) |
| When | When you press **Seal as evidence**, when Graphium fetches a pending proof (it only sends back a value the calendar returned earlier), and when you press **Check the seal** (this only fetches Bitcoin block information; no hash is sent) |

See [Privacy](https://github.com/kumagallium/Graphium/blob/main/docs/PRIVACY.md) for details.

::: warning The web app does not add timestamp proofs
Public timestamp services do not accept requests straight from a browser. In the web app you can still seal, and changes are still detectable, but no timestamp proofs are added. Use the [desktop app](/desktop-app) when you need evidence of the time.
:::

## What comes next

I think the biggest gap today is that days you forget to seal get no timestamp proof. Sealing the day's notes together is an idea I am still looking at.
