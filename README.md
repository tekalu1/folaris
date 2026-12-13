# Folaris

**What changed between two reports written eight years apart?** Give Folaris a stack of PDFs and a question. It reads the collection together, finds passages worth comparing and turns them into a vertical video with the original pages highlighted. You can follow a claim back to the document before you share it.

Folaris draws and encodes its videos with the open-source [xinema](https://github.com/tekalu1/xinema) renderer (MIT). See [License and credits](#license-and-credits).

**Moon demo · 9 NASA volumes · 4,824 pages · 3,605,091 input tokens · 1 full-length Savant request · 289.455 seconds for the read**

The 1963 volume describes a reason to keep the possibility of lunar water open. The 1971 volume reports water vapor detected by two instruments. A search for *detectors* could miss the earlier argument. We wanted the model to discover both ends of the comparison before choosing which pages to show.

![The Research panel with the Moon question, the reading totals and the first verified finding with its two cited pages](docs/media/reading.png)

## How it uses Savant

```text
PDFs → page text and coordinates → one full-collection Savant read
                                        ↓
                           candidate findings and quotes
                                        ↓
                  local search across all pages → short Savant checks
                                        ↓
                 script and review → highlighted pages → vertical MP4
```

1. **Read together.** The app labels the extracted text by document and page and sends the entire bundle to SubQ `subq-savant-1.4`. Retrieval-augmented generation would put a search step before discovery. Selecting the top matching chunks at that point could exclude early terminology, exceptions or evidence from another volume. The app checks the estimated size before sending and reserves 80,000 of the 4 million tokens for output.
2. **Find the actual pages.** Treat page numbers from the model as hints. Search every volume locally, tolerate minor optical character recognition errors, protect numbers and reject ambiguous or missing matches. Use the matched text spans to position highlights on the PDF page.
3. **Check the interpretation.** Short Savant requests compare each proposed claim with the located evidence and surrounding context. These checks only receive excerpts. The Moon run located 10 of 10 quotations and kept 3 of 5 findings with 6 quotations.
4. **Write and render.** Claude Sonnet via OpenRouter drafts the narration and handles revisions. Local checks and short Savant reviews test the wording against its sources. OpenRouter also supplies voice (ElevenLabs, one voice kept for the whole video), music (Lyria) and optional images (Muse). [xinema](https://github.com/tekalu1/xinema) renders the opening, page comparisons, captions and reading totals at 1080 × 1920, 30 frames per second.

<p>
  <img src="docs/media/pages.jpg" width="270" alt="Highlighted passages from the 1963 and 1971 volumes side by side">
  <img src="docs/media/count.png" width="270" alt="Closing frame showing the measured input token count">
</p>

The successful Moon run took **354.531 seconds** through verification, including preparation, 289.455 seconds for reading, 0.477 seconds for matching and 61.262 seconds for checks. Savant reported 3,604,992 cached input tokens. An earlier attempt yielded no accepted findings, so the two attempts together sent the collection twice. Script generation and rendering are timed separately. A separate uncached trial used 3,733,616 input tokens and took 419.73 seconds for its read.

## Try it without keys

Use Node.js 24, pnpm 9.15.4 and FFmpeg with `ffmpeg` and `ffprobe` on your PATH. Run these commands from the repository root with no credentials or `.env` file. The example temporarily serves media on loopback. To choose a free port, set `PORT` in your shell before running it.

```sh
pnpm install --frozen-lockfile
pnpm example --render
```

The command prints the path to `data/projects/<id>/out/video.mp4`. This library-hours example uses two synthetic pages, a prepared script, placeholder pictures and timing tones. It renders the opening and highlighted comparison offline. The closing request count is simulated and the token count is an estimate. Skip `--render` to save just the project and script.

## Read your own PDFs

1. Install dependencies as above. Copy [.env.example](.env.example) to `.env`. Fill in `SUBQ_API_KEY` for reading and verification and `OPENROUTER_API_KEY` for writing and media. Leave `LLM_PROVIDER`, `IMAGE_PROVIDER` and `TTS_PROVIDER` unset for the default live connections. `PORT` and `FOLARIS_DATA_DIR` are optional.
2. Run the following commands and open the local address printed by the server (normally http://127.0.0.1:8787). Keep it on loopback because the editor has no sign-in.

```sh
pnpm build
pnpm start
```

3. Choose **New video** and the short format. Under **Sources**, choose **Choose PDFs**, add all volumes and enter an optional question. Review the estimate and select **Read all pages in one request**.
4. Review the findings and their citations. Choose **Write the script**, check the draft, then **Make with this script**. Review the preview, choose **Go to Export**, then **Export** and **Save**.

Live runs can incur charges. The full extracted text goes to SubQ. Script and media requests can send excerpts and instructions to OpenRouter and its providers. Use documents you have permission to process. Keep local project files and provider responses private.

## Reproduce the comparisons

**Moon.** Download the nine PDFs of NASA’s *Astronautics and Aeronautics* from the NASA History Series below. Save them as `aa-1963.pdf` through `aa-1971.pdf` to retain the year labels. See also the [NASA Technical Reports Server catalog](https://ntrs.nasa.gov/search?q=Astronautics%20and%20Aeronautics) and [1971 record](https://ntrs.nasa.gov/citations/19740006570).

The app and video show PDF page numbers, counting from the first page in your PDF viewer. These can differ from the numbers printed on the scanned pages, as in `aa-1971.pdf`, where PDF page 298 is printed as page 288.

[1963](https://www.nasa.gov/wp-content/uploads/2023/04/sp-4004-1963.pdf) · [1964](https://www.nasa.gov/wp-content/uploads/2023/04/1964.pdf) · [1965](https://www.nasa.gov/wp-content/uploads/2023/04/1965.pdf) · [1966](https://www.nasa.gov/wp-content/uploads/2023/04/1966.pdf) · [1967](https://www.nasa.gov/wp-content/uploads/2023/04/1967.pdf) · [1968](https://www.nasa.gov/wp-content/uploads/2023/04/1968.pdf) · [1969](https://www.nasa.gov/wp-content/uploads/2023/04/1969.pdf) · [1970](https://www.nasa.gov/wp-content/uploads/2023/04/1970.pdf) · [1971](https://www.nasa.gov/wp-content/uploads/2023/04/1971.pdf)

> How did what NASA knew about the Moon change between 1963 and 1971? Pair an early account with a later one.

The illustrated comparison uses NASA, 1963, PDF page 503 and 1971, PDF page 298. The app added the highlights. The reported detection alone cannot establish the origin of the vapor.

**Maintenance.** Download NASA’s [Reliability-Centered Maintenance Guide](https://www.nasa.gov/wp-content/uploads/2023/02/nasa_rcmguide.pdf) and ask where chapters give different thresholds for similar equipment. One read of 472 pages used 174,681 input tokens and took 198.850 seconds. Four of five candidates passed in 257.145 seconds overall. One quotation failed to match. Page 131 discusses notifying a supervisor at a 70 °F rise. Page 343 discusses immediate repair above 80 °F. Putting the chapters side by side lets a reader check which conditions and actions apply.

**Limits.** Source text extraction can lose columns, symbols or scanned pages. The size estimate can be wrong. A verified quotation can still support a narrower claim than the narration makes. Results vary between runs. A person should read the cited pages, choose which comparisons to keep and review the final wording.

## License and credits

- Application code is under the [MIT License](LICENSE). The [xinema renderer](https://github.com/tekalu1/xinema/tree/c23b961cdd8ccdb0923ec2c00ec5f46142ef3411) is MIT licensed, copyright 2026 tekalu1. The [local patch](patches/xinema.patch) adjusts rendering and audio behavior.
- [Bundled fonts and notices](video/public/fonts) cover Noto Sans JP, Noto Serif JP and Zen Maru Gothic under the SIL Open Font License. The editor also uses Fontsource packages for Inter, Instrument Serif and Noto Sans JP.
- PDF.js and unpdf extract documents. Canvas and Sharp process images. React, Vite, Three.js and Hono power the editor and server. FFmpeg handles media encoding. [Dependencies](package.json) retain their respective licenses.
- NASA is the source of the illustrated pages. Works prepared by US federal employees in their official duties are generally public domain in the United States under [17 USC §105](https://www.law.cornell.edu/uscode/text/17/105). Third-party contributions can have separate rights. Follow [NASA’s media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/), including restrictions on identifiers and likenesses. NASA does not endorse this project. Download the source PDFs directly from NASA.
