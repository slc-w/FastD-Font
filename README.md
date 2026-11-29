# FastD Font

**[👉 Open FastD Font →](https://slc-w.github.io/FastD-Font/)**

<p align="center"><img src="screenshots/customize-dark.png" alt="FastD Font: the word “extraordinarily” with a solid start and a dotted tail, above the six settings" width="100%"></p>

**FastD Font helps you read faster.** It keeps the **start of every word solid** and draws the **rest of the word with a fine vector dither pattern**, so your eye jumps from word start to word start while the lighter tails keep the page calm, especially on e-ink.

**The name:** the *D* stands for two things.

- **睇快D**: in Cantonese, it means "read faster", and in Hong Kong 快啲 ("faster") is often written 快D.
- **Dithering**, the technique that lightens the word tails.

**Why dithering?** Platforms like the Kindle and the Codex desktop app only let you change the font. You can't style parts of words, change colours or add plug-ins. So the effect has to live inside the font file itself, and dithering does that: it makes the tails lighter using patterns, so it works wherever you can pick a font, including black-and-white e-ink.

<p align="center">
  <img src="screenshots/kindle.jpg" alt="A page of Moby-Dick on a Kindle, set in a FastD font: solid word starts, dotted word tails" width="60%">
  <br><sub><i>Moby-Dick</i> on a Kindle in <code>FastD Inter MBold25C</code>. Up close the tails are dots; at reading distance they just look lighter.</sub>
</p>

> **⚠️ Important: Please read the [Licence](#licence) section before you share a font you made.** Every font you make keeps its base font's licence.

Everything runs in your browser: fonts you upload never leave your device.

## ✍️ Make a font

Open **[https://slc-w.github.io/FastD-Font/](https://slc-w.github.io/FastD-Font/)**, then:

1. **Pick a base font,** or upload your own `.ttf` / `.otf` (the Regular style).
2. **Customize:** Word start Length and Weight. Dithering Pattern, Coverage and Pitch.
3. **Check it** side by side with the original, in the sample texts or your own.
4. **Export .otf.**

![The same paragraph in Inter and in FastD Inter, side by side](screenshots/side-by-side.png)

Fonts are named after their settings: `FastD Fira Code MReg20F` = **M**edium word start, **Reg**ular weight, **20**% coverage, **F**ine pitch.

## 📖 Using FastD Fonts
The solid word starts use the OpenType feature *contextual alternates* (`calt`). If every letter looks dithered, the app or device isn't applying it.
Tests on devices, app or formats are welcomed via [issues](https://github.com/slc-w/FastD-Font/issues).

### **AI desktop apps and ADE**: 
Codex Desktop as example
1. Install the `.otf` on your computer.
2. Open **Settings → Appearance**.
3. Set **Code font** or **Interface font** to your font.

#### Tested apps

| App | Version | Result |
|---|---|:---:|
| Codex desktop | 26.1120.41243 | ✅ |
| Claude desktop | 6.28899.6 | ❌ no import fonts |
| Antigravity Desktop | 2.34.0 | ❌ no import fonts |
| T3 Code | 0.1.11 | ✅ |
| Herdr app | 0.1.18 | ❌ all dithered  |


### **Kindle**: 

1. Connect the Kindle to your computer by USB.
2. Copy the `.otf` into the **`fonts`** folder on its drive.
3. Eject the Kindle.
4. Open a book (KFX format, see [Test results](#test-results)) and choose the font under **Aa → Font**.

Restart the Kindle if the font doesn't appear. A *Coarse* pitch reads best on e-ink.

#### Test devices

| Device  | Firmware | KFX | EPUB | AZW3 | MOBI | TXT |
|---|---|:---:|:---:|:---:|:---:|:---:|
| Kindle Paperwhite 3 | stock 5.16.2.1.1 | ✅ | untested | ❌ | ❌ | ❌ |


## Licence

### The FastD Font generator: Apache 2.0

The generator (this code) is released under the [Apache License 2.0](LICENSE). You may use, change and share it for any purpose as long as you:

- include the licence and the [`NOTICE`](NOTICE) file,
- keep the copyright notices,
- mark the files you changed.

### The fonts you make: the base font's licence

The fonts you make are **not** covered by the generator's licence. Each one is a modified version of its base font and keeps that font's licence:

- The exported `.otf` automatically carries over the base font's copyright, trademark, designer, licence and embedding permissions, and notes that it was modified with FastD Font.
- If the base font declares no licence at all, the export is marked **SIL Open Font License 1.1**.
- All the sample fonts are under their own licenses.
- You must rename fonts made from Name reserved fonts (e.g. Merriweather or OpenDyslexic) before sharing them (see *Reserved Font Names* below).
- When you upload your own font, make sure its licence allows modified versions. Many commercial fonts don't.

### Third-party parts

These keep their own licences, listed under Credits: the bundled fonts (SIL OFL 1.1), the libraries in `vendor/` (MIT and BSD-3-Clause) and the sample texts in `samples/` (public domain and GPL-2.0). The sample texts are separate files and not part of the code.

## Credits

- **opentype.js** (MIT) and **PathKit / Skia** (BSD-3-Clause), licences in `vendor/`.
- Sample texts (in [`samples/`](samples/README.md), separate from the code): the opening of *Moby-Dick* by Herman Melville (public domain, via Project Gutenberg) and the fast inverse square root from the *Quake III Arena* source (id Software, GPL-2.0). Full credits and licences are in [`samples/README.md`](samples/README.md).

### Fonts

The generator works with any font you upload. These open-source typefaces come bundled as examples to start from. Many thanks to their designers 🙏
Each one ships unmodified, with its licence, in its folder under `fonts/`. Fonts the generator *exports* from them are derivatives and stay under the source font's licence.

| Font | Designer / authors | Licence | Source |
|---|---|---|---|
| Inter (bundled + UI font) | Rasmus Andersson and the Inter Project Authors | SIL OFL 1.1 | [github.com/rsms/inter](https://github.com/rsms/inter) |
| Merriweather | Eben Sorkin and the Merriweather Project Authors (Reserved Font Name "Merriweather") | SIL OFL 1.1 | [github.com/EbenSorkin/Merriweather](https://github.com/EbenSorkin/Merriweather) |
| Tinos | Steve Matteson; the Tinos Project Authors | SIL OFL 1.1 | [github.com/googlefonts/tinos](https://github.com/googlefonts/tinos) |
| Fira Code | Nikita Prokopov and the Fira Code Project Authors (based on Fira Mono) | SIL OFL 1.1 | [github.com/tonsky/FiraCode](https://github.com/tonsky/FiraCode) |
| JetBrains Mono | Philipp Nurullin, Konstantin Bulenkov (JetBrains) and the JetBrains Mono Project Authors | SIL OFL 1.1 | [github.com/JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono) |
| OpenDyslexic | Abbie Gonzalez (Reserved Font Name "OpenDyslexic") | SIL OFL 1.1 | [opendyslexic.org](https://opendyslexic.org) |

**Reserved Font Names:** Merriweather and OpenDyslexic reserve their names, so a font exported from them must not be *distributed* under a name containing "Merriweather" or "OpenDyslexic". Exports like `FastD Merriweather …` are fine for your own use; rename them before sharing.
