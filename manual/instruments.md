# Runs from instruments and robots <Badge type="tip" text="Added in v0.223.0 (2026-12-21)" />

A furnace, a plate reader or a robot arm produces results whether or not anyone writes them down. With this feature, the instrument's control software sends each run to Graphium as it finishes, and you take the runs into a note with one click.

- **The instrument only sends.** It cannot read your notes, create a note or change one.
- **Nothing enters a note until you press Import.** Runs wait on the **Bring in** screen for as long as you leave them.
- **One note per series.** Runs sent under the same series name collect in one note, one row per run, so you can compare conditions side by side.

![A series note: a table with one row per run and one column per parameter, then the first run's result table and its CSV file](/screenshots/instrument-series-note.png)

It works with the [desktop app](/desktop-app) and with a self-hosted server. The desktop app only accepts runs from software on the same computer; a self-hosted server accepts them from wherever the server itself can be reached.

## Register an instrument

1. Open **Settings → Connections**, expand **Send from your phone or browser**, and find **Receive from instruments and robots**.
2. Type a name for the instrument (for example the furnace's name) and press **Register**.
3. A token for that instrument appears, hidden behind dots. **Copy it now; it is not shown again.**
4. Copy the address under **Send to (POST)**. The control software sends runs there.

![The settings section: the address to send to, the registered instruments, and a field to register another](/screenshots/instrument-settings.png)

Each instrument has its own token, so the import screen can always say which instrument a run came from. You can register up to 50 instruments.

**If you lose a token,** delete the instrument and register it again. Deleting makes the token stop working and removes that instrument's runs that are still waiting. The instrument registered again counts as a new one: its series start new notes, even under the same names, and the notes made so far stay as they are.

## Send a run

The control software sends one request per run. Any language that can make an HTTP request works; this is the shape with `curl`:

```bash
curl -X POST http://127.0.0.1:3001/api/instrument/runs \
  -H "Content-Type: application/json" \
  -H "X-Graphium-Instrument-Token: <the token>" \
  -d '{
    "series": "Rye bake temperature sweep",
    "title": "230 °C, 40 min",
    "status": "succeeded",
    "idempotencyKey": "rye-1",
    "parameters": { "temp_C": 230, "time_min": 40, "steam": true },
    "results": { "table": "minute,oven_C,core_C\n0,230,24\n10,228,61\n", "note": "" }
  }'
```

| Field | What it is |
|---|---|
| `series` | Required. The name the runs are gathered under. It becomes the note's title. Two instruments using the same name get separate notes |
| `title` | A short name for this run |
| `status` | `queued`, `running`, `succeeded`, `failed` or `aborted`, in lowercase. Left out or spelled any other way, the run shows as **No status** and counts as finished |
| `startedAt`, `endedAt` | Times, in ISO 8601 |
| `parameters` | The conditions of the run, as up to 50 names and values (text, numbers, true/false; nested values are dropped). Each name becomes a column |
| `results.table` | The result as CSV or TSV text, up to 500,000 characters |
| `results.note` | A short remark, shown in the run's row |
| `idempotencyKey` | A name for this run that is unique for the instrument: 1 to 128 characters from letters, digits and `. _ : -`. Use it; see below |

Only `series` is required. A whole request can be up to 1 MB.

**With a key, sending the same run again is safe.** A run sent again with the same `idempotencyKey` while it is still waiting replaces the earlier one instead of adding a second. This is also how to report progress: send the run with `"status": "running"` when it starts, then send it again with the same key and the result when it ends. Without a key, every request is a new run.

**Send the final result before it is imported.** Once a run is in a note, sending it again does not change the note. The run sent again shows up on the import screen, and pressing **Import** only clears it, with the message **These runs were already imported, so they were removed from the inbox**. To correct an imported run, edit the note, or send the correction under a new key.

## Import the runs

Open **Bring in**. Waiting runs are listed under **Runs from instruments**, one line per series, with the instrument's name, how many runs there are and how they ended.

![Runs from instruments on the Bring in screen: a series with running, succeeded and failed runs, and a series that has not finished](/screenshots/instrument-inbox.png)

- **Import** takes the finished runs of that series into its note. The first import creates the note in the folder **Instrument runs / the instrument's name**; later imports add rows to the same note.
- Runs that are still **Queued** or **Running** stay on the list until the instrument sends their result.
- **Dismiss** removes the runs without putting anything in a note.

If the series note is open in the editor, close it (open another note) before importing; Graphium does not write into a note you are editing.

## What the note holds

- **A table of runs**: one row per run with its status, times, one column per parameter, and the remark. A new parameter adds a column. You can add, remove or reorder columns; the next import picks each column by its heading. A removed column is not filled again (only the remark column is recreated).
- **A section per run that sent a result**: the result as a table, and the same data as a CSV file.
- **History**: each import is recorded with the instrument as the writer, so the note's history tells the instrument's imports apart from your own edits.

The note is an ordinary note. You can write under the tables, [chart](/notes-and-editor#the-time-series-table-and-charts) a result, and link to it from other notes with `@`.

## Limits and safety

| | |
|---|---|
| Large results | A result becomes a table up to 500 rows, 100 columns and 5,000 cells, and one import makes tables up to 50,000 cells in total. Beyond that the result is kept as the CSV file, with a line saying so. A result over 500,000 characters is refused when it is sent |
| Many parameters | The table of runs has up to 100 parameter columns. Further parameters go into the remark as `name=value` |
| Waiting runs | Up to 1,000 runs and 50 MB per instrument. Beyond that the instrument is told the inbox is full; import or dismiss to make room |
| Formulas | A cell that a spreadsheet would run as a formula (starting with `=`, `+`, `-` or `@`) gets a leading `'`, in the note and in the CSV file. Numbers are left as they are |
| Where it listens | The desktop app accepts runs only from the same computer. A web page on another site cannot send runs, even with the token |

Not available yet: sending files such as photos, receiving in the desktop app from another computer on the network, and reading anything back from Graphium.
