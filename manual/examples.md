# Example notes

Eight notes that show what you can make in Graphium. For seven of them, a button opens a small sample in your browser, and you can click around in it. It lives in its own storage, so it never mixes with your own notes. The images and numbers are made up for the samples.

Press **Go to my notes** at the top to leave a sample. **Start over** puts it back as it was.

## Open one next to your own note {#in-the-app}

<Badge type="tip" text="Added in v0.234.1 (2026-12-25)" /> In the app, seven of these open beside what you are working on, so you can read an example while you write.

- **In an empty note**: three examples appear under the starter buttons. They go away when you start writing. Press **✕** to stop showing them.
- **On Home**, while you have no records yet: the same three appear.
- **Any time**: open **Templates** in the left nav and choose **Examples** to see all seven.

![An empty note on the left. On the right, the example "Experiment steps: making MS-3" is open at its first step, Weighing, with the materials used, the conditions and what was made](/screenshots/example-beside-note.png)

An example opened this way is read-only. It is not added to your notes, and it does not show up in lists or search. **Try editing it** opens a copy you can change, in your browser.

## Find one by what you want to do

| What you want to do | Example |
|---|---|
| Report an observation with images | [SEM / EDS observation report](#sem-eds) |
| Show measurement data as a chart | [Scan measurement (XRD) report](#xrd-scan) |
| Record how an experiment was done | [Procedure and provenance](#procedure) |
| Calculate inside a note | [Calculation note](#calc) |
| Analyze data with code | [Analysis note](#python) |
| Write equations and draw figures | [Equations and diagrams](#math-diagram) |
| Keep notes on a paper you read | [Paper reading notes](#reading) |
| Add a view specific to your field | [Crystal structure and theoretical density (custom block)](#custom-block) |

## Find one by the block you want to see

| Block or feature | Where it appears | Manual |
|---|---|---|
| Image and annotations | [SEM / EDS](#sem-eds) | [Annotating an image](/notes-and-editor#annotating-an-image) |
| Table | [SEM / EDS](#sem-eds), [Calculation](#calc), [Analysis](#python) | [Working with tables](/notes-and-editor#tables) |
| Chart, annotations and marks | [XRD scan](#xrd-scan) | [Date/time columns and charts](/notes-and-editor#the-time-series-table-and-charts) |
| Step block | [Procedure](#procedure) | [Step blocks](/labels-and-provenance#step-blocks) |
| Inline labels | [Procedure](#procedure) | [Inline labels](/labels-and-provenance#inline-labels) |
| Provenance graph | [Procedure](#procedure) | [The provenance graph panel](/labels-and-provenance#the-provenance-graph-panel) |
| Calculation | [Calculation](#calc) | [Calculations](/notes-and-editor#calculations) |
| Python | [Analysis](#python) | [Python](/notes-and-editor#python) |
| Math | [Equations and diagrams](#math-diagram) | [Math](/notes-and-editor#math) |
| Diagram | [Equations and diagrams](#math-diagram) | [Diagrams](/notes-and-editor#diagrams) |
| Columns | [Equations and diagrams](#math-diagram) | [Columns](/notes-and-editor#columns) |
| Quote and callout | [Paper reading notes](#reading) | [Callout, bookmark, and PDF](/notes-and-editor#callout-bookmark-and-pdf) |
| Check list | [Paper reading notes](#reading) | [Slash menu reference](/notes-and-editor#slash-menu-reference) |
| Collapsing headings | [Paper reading notes](#reading) | [Collapsing headings](/notes-and-editor#collapsing-headings) |
| Custom block | [Crystal structure](#custom-block) | [Using your own HTML](/notes-and-editor#your-own-html) |

## The examples

### SEM / EDS observation report {#sem-eds}

![An SEM image in the sample note, with arrows and white-box labels on particles B and C, and a scale bar with 500 nm at the bottom left](/screenshots/example-sem-eds.png)

A report on a sample seen under an electron microscope. Arrows and labels are drawn right on the images, and the composition sits in a table beside them.

- Uses: [Annotating an image](/notes-and-editor#annotating-an-image), [tables](/notes-and-editor#tables)
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/776fb5ce-a415-45c0-adf5-470adf652280)

### Scan measurement (XRD) report {#xrd-scan}

![The XRD chart in the sample note, with arrows and white-box labels on the peaks ((111), (220), (311), MgO) and a shaded range from 38 to 50°](/screenshots/example-xrd-scan.png)

Diffraction data drawn as a chart. It reads a table brought in from the instrument's CSV, points at the peaks with arrows, and shades the range to compare.

- Uses: [Charts](/notes-and-editor#the-time-series-table-and-charts) with annotations and marks, a [table](/notes-and-editor#tables) brought in from a file
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/16c6d62f-8ccf-415a-ace1-b66e0093eada)

### Procedure and provenance {#procedure}

![Steps in the sample note: the marked materials, tools, conditions and results also appear in the fields under each step title, with the process graph on the right](/screenshots/example-procedure.png)

An experiment written as steps. The marked inputs, tools and outputs also appear in the fields under each step title, and turn the note into a provenance graph.

- Uses: [Step blocks](/labels-and-provenance#step-blocks), [inline labels](/labels-and-provenance#inline-labels), [the provenance graph panel](/labels-and-provenance#the-provenance-graph-panel)
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/472087fa-46bc-4231-8826-c2c70c6a9fb2)

### Calculation note {#calc}

![The calculation block in the sample note: the total mass, and a table that goes from the molar ratio of each material to its mass](/screenshots/example-calc.png)

Values in a table and the calculations that use them, in one place. Change a number and the result follows.

- Uses: [Calculations](/notes-and-editor#calculations), [tables](/notes-and-editor#tables)
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/6d12d5fd-14aa-44b0-9e52-1493afa88b3d)

### Analysis note {#python}

![The Python block in the sample note, finding the lattice constant from the peak positions](/screenshots/example-python.png)

A short Python analysis placed next to a table in the same note (the values are written in the code, because a Python block does not read tables). It runs in an isolated frame, away from your files and the network — see [Python](/notes-and-editor#python). This example opens in the public web demo, which cannot run Python (it shows that it could not reach the isolated page); open it in the desktop app or a server you run yourself to run it.

- Uses: the Python block, [tables](/notes-and-editor#tables)
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/3de56495-837e-43c0-b29d-6da350d04fe6)

### Equations and diagrams {#math-diagram}

![Formulas in the sample note: the figure of merit ZT, and two columns with the symbols and related formulas](/screenshots/example-math-diagram.png)

Equations in the text and in their own lines, a drawn figure, and two columns that put them side by side.

- Uses: [Math](/notes-and-editor#math), [Diagrams](/notes-and-editor#diagrams), [Columns](/notes-and-editor#columns)
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/4bfd65b5-6093-40a1-8f1e-4bff0b65d438)

### Paper reading notes {#reading}

![The reading note sample: a quote, bullet points, a callout and a checklist](/screenshots/example-reading.png)

Notes on one paper. Quotes, callouts for what to remember, a check list of things to follow up, and headings you can fold away.

- Uses: [Callout, bookmark, and PDF](/notes-and-editor#callout-bookmark-and-pdf), [Collapsing headings](/notes-and-editor#collapsing-headings), [Slash menu reference](/notes-and-editor#slash-menu-reference)
- [Open the example](https://kumagallium.github.io/Graphium/app/?demo=examples-en#note/a1d9f0b0-2926-4e70-926a-d71da917d21a)

### Crystal structure and theoretical density (custom block) {#custom-block}

![A custom block in a note: an antifluorite unit cell with Mg and Si / Sn atoms on the left (drag to turn), and the lattice constant 6.349 Å and Sn substitution 0.02 on the right, with the cell volume 255.93 Å³, formula mass 78.507 g/mol and theoretical density 2.038 g/cm³](/screenshots/example-custom-block.png)

A screen for turning the antifluorite unit cell by dragging, while getting the theoretical density from the lattice constant. It is a custom block made from a single HTML file: a way to add views specific to your field to a note. The lattice constant is the one found in the analysis note.

- Uses: [Custom blocks (your own HTML)](/notes-and-editor#your-own-html)
- This one has no button: it cannot be opened in the browser sample, because the page that draws a custom block's frame is served by the desktop app. In the desktop app, a custom block made from an HTML file works as shown

To look at a whole running study instead, see the sample notebooks in [Getting started](/getting-started).
