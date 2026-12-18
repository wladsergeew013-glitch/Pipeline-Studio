# Assets and dependencies

The standalone HTML uses browser APIs. The optional Python server uses Python's standard library.

Russian spelling uses the original ru_RU.dic and ru_RU.aff from the LibreOffice dict-ru extension, copyright (c) 1997–2008 Alexander I. Lebedev. Both files are packed without changes in app/static/ru-dictionary.js. This file and each generated editor HTML include the original copyright, redistribution conditions and disclaimer. To regenerate the data run `python3 tools/pack_ru_dictionary.py PATH_TO_DICT_RU`. The JavaScript lookup and typography checks are implemented in Pipeline Studio.

The Windows and Linux desktop packages bundle Electron 44.5.1, including Chromium and Node.js. Electron's license is included as `LICENSE.electron.txt` and Chromium's third-party notices as `LICENSES.chromium.html` beside the extracted application. The editor uses an isolated preload and does not expose Node.js to diagram pages. electron-builder 26.15.3 is a build dependency; versions are pinned in `desktop/package-lock.json`.

The desktop packages include LibreOffice 26.8.3 from The Document Foundation for offline previews. LibreOffice is distributed under the Mozilla Public License 2.0 and includes components under their respective licenses. The distribution includes upstream notices in `resources/libreoffice/`. See the [LibreOffice licensing information](https://www.libreoffice.org/licenses/) and [source code for this release](https://downloadarchive.documentfoundation.org/libreoffice/old/26.8.3.1/src/).

The Windows package includes the x64 Microsoft Visual C++ redistributable DLLs from the LibreOffice installer alongside the LibreOffice executable.

The included PNG emoji illustrations were rasterized from the system-installed **Noto Color Emoji** font (Google / Noto contributors). Additional emoji entered by a user can be rasterized locally by that user's browser. Glyph appearance depends on the glyphs available on that system.

`build_assets.py` regenerates optional assets using dependencies listed in [requirements.txt](requirements.txt) and an installed font. No Twemoji assets are included.

Tests use optional development tools: Playwright, Chromium, FFmpeg (fixture generation) and PyMuPDF (PDF visual inspection). The server can optionally invoke a locally installed LibreOffice for static previews of office documents. These programs are not bundled in the ZIP.


Russian hyphenation patterns: vendored from Pyphen 0.18.1. Original dictionary, upstream licensing notices and license texts are included in licenses/. The JavaScript Liang matcher is implemented in this project.

PDF selections use the browser and worker modules of Mozilla PDF.js 5.7.284 (pdfjs-dist), distributed under Apache-2.0. See [the license](licenses/PDFJS-LICENSE). The unmodified modules are compressed for offline use by tools/pack_pdfjs.py.
