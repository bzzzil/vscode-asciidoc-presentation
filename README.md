# AsciiDoc Presentations for Visual Studio Code

[![Issues Badge](https://img.shields.io/github/issues-raw/bzzzil/vscode-asciidoc-presentation)](https://github.com/bzzzil/vscode-asciidoc-presentation/issues)
[![Visual Studio Marketplace Version](https://badgen.net/vs-marketplace/v/bzzzil.vscode-asciidoc-presentation)](https://marketplace.visualstudio.com/items?itemName=bzzzil.vscode-asciidoc-presentation)
[![Visual Studio Marketplace Rating](https://badgen.net/vs-marketplace/rating/bzzzil.vscode-asciidoc-presentation)](https://marketplace.visualstudio.com/items?itemName=bzzzil.vscode-asciidoc-presentation)
[![Open VSX version](https://badgen.net/open-vsx/version/bzzzil/vscode-asciidoc-presentation)](https://open-vsx.org/extension/bzzzil/vscode-asciidoc-presentation)
[![Open VSX rating](https://badgen.net/open-vsx/rating/bzzzil/vscode-asciidoc-presentation)](https://open-vsx.org/extension/bzzzil/vscode-asciidoc-presentation)
[![Open VSX license](https://badgen.net/open-vsx/license/bzzzil/vscode-asciidoc-presentation)]()
[![Demo Badge](https://img.shields.io/badge/Demo-here-blue)](https://bzzzil.github.io/vscode-asciidoc-presentation)

Visual Studio Code extension to create [reveal.js](https://github.com/hakimel/reveal.js) slides via AsciiDoc documents.

This is fork of [AsciiDoc Slides Plugin](https://github.com/flobilosaurus/vscode-asciidoc-slides/).

AsciiDoc Presentations requires base extension [AsciiDoc](https://marketplace.visualstudio.com/items?itemName=asciidoctor.asciidoctor-vscode) to run.

## Quickstart

1. Install extension.
2. Download demo [AsciiDoc Presentation](https://raw.githubusercontent.com/bzzzil/vscode-asciidoc-presentation/refs/heads/master/demo.adoc) and open it in Visual Studio Code.
3. Open command palette (View -> Command Palette or `Ctrl/Cmd`+`Shift`+`P`) and run command `AsciiDoc Presentation: Open Presentation in Browser`.

## Features

### Slide Preview Panel 

![demo slide preview panel](https://github.com/bzzzil/vscode-asciidoc-presentation/raw/master/media/PreviewPanel.gif)

- Shows reveal.js slides of asciidoc document beside it.
- Preview is updated on every save of base document.
- Preview is scrolled to the slide of cursor on every save of base document.

### Open in Browser

![demo open in browser](https://github.com/bzzzil/vscode-asciidoc-presentation/raw/master/media/openInBrowser.gif)

- Show reveal.js slides of asciidoc document in browser.
- Website in browser is updated on every save of base document.
- Website in browser is scrolled to the slide of cursor on every save of base document.

### Remote slide control

To open and control the active presentation from another device on your local network, set `asciiDocPresentation.remoteControl.enabled` to `true`. The extension logs remote presentation URLs in the `asciiDocPresentation` output channel. Open the URL for the host's network interface on the other device; slide navigation is synchronized between connected browsers.

Remote access is off by default. When enabled, the presentation server listens on all network interfaces and serves the presentation and files in its document directory. Use this only on a trusted network, and turn it off when remote access is no longer needed. WebSocket connections require the page origin to match the request host, so local DNS hostnames such as `slides.example.test` work without allowing unrelated websites to control slides.

### Export to reveal.js html file

Export your slides into a html file which will work locally on your computer (containing links to all required resources as scripts, styles and images).

![demo export html](https://github.com/bzzzil/vscode-asciidoc-presentation/raw/master/media/ExportSlidesHtml.gif)

### Export to inlined (shareable) reveal.js html file

Export your slides into an inlined html file which will work everywhere (containing all required scripts, styles and images).

Presentations with `:icons: font` use the bundled Font Awesome 5.15.1 icons and v4 compatibility shims, including in inlined exports.

#### restraints

Inlining currently breaks the following plugins:

- notes plugin (reader view)

Inlining currently does not work for:

- Background Images
- Background Videos
- Background IFrames
- Probably a lot more, see [demo.adoc](https://github.com/bzzzil/vscode-asciidoc-presentation/blob/master/demo.adoc)

### [Kroki](https://github.com/Mogztter/asciidoctor-kroki) integration

Draws images out of textual description of diagrams.
Example:

```asciidoc
[graphviz]
....
digraph foo {
  node [style=rounded]
  node1 [shape=box]
  node2 [fillcolor=yellow, style="rounded,filled", shape=diamond]
  node3 [shape=record, label="{ a | b | c }"]

  node1 -> node2 -> node3
}
....
```

### Print Slides / Export as PDF

While slides are **shown in browser** or **exported as html/inlined html** to same computer, they can transformed into a printable format via url parameter `?print-pdf`. The resulting website is printable (or exportable as pdf) via default print menu of chrome/chromium browser (`Ctrl/Cmd` + `P`).
