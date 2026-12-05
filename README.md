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

Remote access is off by default; the preview uses a dynamic port on `127.0.0.1`. To allow another device to view and control a presentation, set `asciiDocPresentation.remoteControl.listen` to the host interface and fixed port, for example `192.168.1.10:3000`. Use `[::1]:3000` for IPv6 or `0.0.0.0:3000` / `[::]:3000` to listen on all interfaces. Open `http://192.168.1.10:3000/` on the other device; slide navigation is synchronized between connected browsers. Hostnames may be used if they resolve to a local interface. The server reports startup and errors in the `asciiDocPresentation` output channel.

#### Phone presenter view

Open `http://192.168.1.10:3000/presenter` on a phone while the presentation is open in a browser (the audience view, `/`) on the presenting computer. The phone shows the current local clock and an elapsed presentation timer that starts automatically when the presenter page opens, current and upcoming Reveal.js slide previews, slide position and speaker notes (shown as plain text), and touch-friendly navigation. **◀**/**Next ▶** move between horizontal slides; **▲**/**▼** move within vertical subslides (level 3 headings). All four controls step through fragments first, like Reveal.js keyboard navigation. Buttons are disabled when their direction is unavailable. The audience view is not mirrored as a page; the previews render the current and upcoming slides separately. Without a connected audience browser the phone shows a waiting message; the last slide shows "End of presentation."; slides without notes show "No notes for this slide."

The configured listener serves the presentation and files in its document directory **without authentication or encryption**. Anyone who can reach it can view and control the presentation; use it only on a trusted network and clear the setting when finished. WebSocket connections require the page origin to match the request host, but this is not authentication. Settings apply when a presentation server is created; close and reopen the document to apply changes. A fixed port can be used by only one presentation server at a time; a conflicting or invalid address prevents that server from starting.

The visible audience presentation attempts to keep its computer's display awake using the browser's Screen Wake Lock API; the phone presenter and its slide thumbnails do not keep the presentation computer awake. A warning appears on the audience view if the request is unsupported, denied, or released. Wake locks require a secure context: HTTP LAN addresses are not secure contexts, while loopback addresses such as `localhost` normally are. The server must actually listen on loopback for that URL to work; binding only to a private LAN address does not do so. VS Code's embedded preview may also block the API through its webview permissions. If a lock cannot be acquired, adjust the presentation computer's power settings instead. A browser screen wake lock is not a guarantee against OS sleep, manual locking, battery restrictions, or other system policies. It is released when the presentation is hidden or closed and requested again when visible.

### Export to reveal.js html file

Export your slides into a html file which will work locally on your computer (containing links to all required resources as scripts, styles and images).

![demo export html](https://github.com/bzzzil/vscode-asciidoc-presentation/raw/master/media/ExportSlidesHtml.gif)

### Export to inlined (shareable) reveal.js html file

Export your slides into an inlined html file which will work everywhere (containing all required scripts, styles and images).

Presentations with `:icons: font` use the bundled Font Awesome 7.3.1 icons and v4 compatibility shims, including in inlined exports.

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
