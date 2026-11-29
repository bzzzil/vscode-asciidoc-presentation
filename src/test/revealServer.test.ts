import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { WebSocket as ClientWebSocket } from "ws";
import { Container } from "../Container";
import { isAllowedWebSocketOrigin, parseSlideChangedMessage, RevealServer } from "../RevealServer";

suite("RevealServer Tests", () => {
  let RevealSlides: typeof import("../RevealSlides").RevealSlides;

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    if (!extension.isActive) {
      await extension.activate();
    }
    RevealSlides = require("../RevealSlides").RevealSlides;
  });

  test("accepts WebSocket origins that match the request host", () => {
    assert.strictEqual(isAllowedWebSocketOrigin("http://slides.example.test:43000", "slides.example.test:43000"), true);
    assert.strictEqual(isAllowedWebSocketOrigin("http://[::1]:43000", "[::1]:43000"), true);
  });

  test("rejects missing, invalid, or cross-origin WebSocket requests", () => {
    assert.strictEqual(isAllowedWebSocketOrigin(undefined, "slides.example.test:43000"), false);
    assert.strictEqual(isAllowedWebSocketOrigin("http://slides.example.test:43000", undefined), false);
    assert.strictEqual(isAllowedWebSocketOrigin("not-an-origin", "slides.example.test:43000"), false);
    assert.strictEqual(
      isAllowedWebSocketOrigin("https://slides.example.test:43000", "slides.example.test:43000"),
      false,
    );
    assert.strictEqual(isAllowedWebSocketOrigin("http://attacker.example:43000", "slides.example.test:43000"), false);
  });

  test("parses valid slide changes and rejects malformed or out-of-range data", () => {
    assert.deepStrictEqual(parseSlideChangedMessage('{"cmd":"slideChanged","slide_h":2,"slide_v":1,"fragment":-1}'), {
      cmd: "slideChanged",
      slide_h: 2,
      slide_v: 1,
      fragment: -1,
    });
    assert.deepStrictEqual(parseSlideChangedMessage('{"cmd":"slideChanged","slide_h":2,"slide_v":1}'), {
      cmd: "slideChanged",
      slide_h: 2,
      slide_v: 1,
    });
    assert.deepStrictEqual(parseSlideChangedMessage('{"cmd":"slideChanged","slide_h":2,"slide_v":1,"fragment":3}'), {
      cmd: "slideChanged",
      slide_h: 2,
      slide_v: 1,
      fragment: 3,
    });
    assert.strictEqual(parseSlideChangedMessage("{"), undefined);
    assert.strictEqual(parseSlideChangedMessage('{"cmd":"goto","slide_h":2,"slide_v":1}'), undefined);
    assert.strictEqual(parseSlideChangedMessage('{"cmd":"slideChanged","slide_h":-1,"slide_v":1}'), undefined);
    assert.strictEqual(parseSlideChangedMessage('{"cmd":"slideChanged","slide_h":1.5,"slide_v":1}'), undefined);
    assert.strictEqual(
      parseSlideChangedMessage('{"cmd":"slideChanged","slide_h":1,"slide_v":1,"fragment":-2}'),
      undefined,
    );
  });

  test("serves and exports font icons with locally bundled assets", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content:
        "= Presentation\n:icons: font\n\n== Slide\n\nicon:heart[] icon:github[] icon:github[set=fab] icon:calendar-o[]\n\nNOTE: Notice\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const server = new RevealServer(extension.extensionPath, new RevealSlides(editor), () => undefined);
    try {
      await server.ready;
      const base = server.serverUrl;
      assert.ok(base);
      const preview = await (await fetch(base)).text();
      assert.match(preview, /class="fa fa-heart"/);
      assert.match(preview, /class="fa fa-info-circle"/);
      assert.match(preview, /class="fa fa-github"/);
      assert.match(preview, /class="fab fa-github"/);
      assert.match(preview, /class="fa fa-calendar-o"/);
      assert.match(preview, /href="libs\/font-awesome\/css\/all\.min\.css"/);
      assert.match(preview, /href="libs\/font-awesome\/css\/v4-shims\.min\.css"/);

      const cssResponse = await fetch(`${base}/libs/font-awesome/css/all.min.css`);
      assert.strictEqual(cssResponse.status, 200);
      assert.match(await cssResponse.text(), /\.fa-heart\{--fa:/);
      const shimResponse = await fetch(`${base}/libs/font-awesome/css/v4-shims.min.css`);
      assert.strictEqual(shimResponse.status, 200);
      const shim = await shimResponse.text();
      assert.match(shim, /\.fa\.fa-github\{font-family:"Font Awesome 7 Brands"/);
      assert.match(shim, /\.fa\.fa-calendar-o\{/);
      for (const font of [
        "fa-brands-400.woff2",
        "fa-solid-900.woff2",
      ]) {
        const fontResponse: Response = await fetch(`${base}/libs/font-awesome/webfonts/${font}`);
        assert.strictEqual(fontResponse.status, 200);
        assert.ok((await fontResponse.arrayBuffer()).byteLength > 0);
      }

      const exported = await (await fetch(`${base}/export`)).text();
      assert.ok(exported.includes(`${extension.extensionPath.replace(/\\/g, "/")}/libs/font-awesome/css/all.min.css`));
      assert.ok(
        fs.existsSync(path.join(extension.extensionPath, "libs", "font-awesome", "webfonts", "fa-brands-400.woff2")),
      );

      const inlinedSource = await (await fetch(`${base}/export-inlined`)).text();
      const previousDirectory = process.cwd();
      let inlined: string;
      try {
        process.chdir(os.tmpdir());
        inlined = await Container.prototype["inline"](inlinedSource);
      } finally {
        process.chdir(previousDirectory);
      }
      assert.match(inlined, /class="fa fa-heart"/);
      assert.match(inlined, /class="fa fa-github"/);
      assert.match(inlined, /class="fab fa-github"/);
      assert.match(inlined, /class="fa fa-calendar-o"/);
      assert.match(inlined, /\.fa-heart\{--fa:/);
      assert.match(inlined, /\.fa\.fa-github\{font-family:"Font Awesome 7 Brands"/);
      assert.match(inlined, /\.fa\.fa-calendar-o\{/);
      assert.match(inlined, /data:font\/woff2;base64,/);
      assert.doesNotMatch(inlined, /fa-(brands|solid|regular)-\d+\.(woff2?|ttf|eot|svg)/);
    } finally {
      server.shutdown();
    }
  });

  test("does not load font icons when icons are unset or images", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    for (const attribute of [
      "",
      ":icons: image\n",
    ]) {
      const document = await vscode.workspace.openTextDocument({
        language: "asciidoc",
        content: `= Presentation\n${attribute}\n== Slide\n\nicon:heart[]\n`,
      });
      const editor = await vscode.window.showTextDocument(document);
      const server = new RevealServer(extension.extensionPath, new RevealSlides(editor), () => undefined);
      try {
        await server.ready;
        const base = server.serverUrl;
        assert.ok(base);
        for (const route of [
          "",
          "/export",
          "/export-inlined",
        ]) {
          const html = await (await fetch(`${base}${route}`)).text();
          assert.doesNotMatch(html, /libs\/font-awesome/);
          assert.match(html, attribute ? /<img[^>]+heart\.png/ : /\[heart&#93;/);
        }
      } finally {
        server.shutdown();
      }
    }
  });

  test("updates font icon assets when the document attribute changes", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n\n== Slide\n\nicon:heart[]\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const slides = new RevealSlides(editor);
    const server = new RevealServer(extension.extensionPath, slides, () => undefined);
    try {
      await server.ready;
      const base = server.serverUrl;
      assert.ok(base);
      assert.doesNotMatch(await (await fetch(base)).text(), /libs\/font-awesome/);
      assert.ok(await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), ":icons: font\n")));
      slides.update();
      const preview = await (await fetch(base)).text();
      assert.match(preview, /libs\/font-awesome/);
      assert.match(preview, /class="fa fa-heart"/);
    } finally {
      server.shutdown();
    }
  });

  test("synchronizes a browser slide change to other connected browsers", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n\n== Slide\n\nContent\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const revealSlides = new RevealSlides(editor);
    const server = new RevealServer(extension.extensionPath, revealSlides, () => undefined);
    let sender: ClientWebSocket | undefined;
    let receiver: ClientWebSocket | undefined;

    try {
      await server.ready;
      const serverUrl = server.serverUrl;
      assert.ok(serverUrl);
      const websocketUrl = `${serverUrl}/refresh`;
      const connect = (client: ClientWebSocket) =>
        new Promise<void>((resolve, reject) => {
          client.once("open", resolve);
          client.once("error", reject);
        });

      sender = new ClientWebSocket(websocketUrl, {
        origin: serverUrl,
      });
      receiver = new ClientWebSocket(websocketUrl, {
        origin: serverUrl,
      });
      await Promise.all([
        connect(sender),
        connect(receiver),
      ]);

      const synchronizedMessage = new Promise<unknown>((resolve, reject) => {
        receiver?.once("message", (message) => resolve(JSON.parse(message.toString())));
        receiver?.once("error", reject);
      });
      sender.send(
        JSON.stringify({
          cmd: "slideChanged",
          slide_h: 2,
          slide_v: 1,
          fragment: 3,
        }),
      );

      assert.deepStrictEqual(await synchronizedMessage, {
        cmd: "syncSlide",
        slide_h: 2,
        slide_v: 1,
        fragment: 3,
      });

      const hiddenFragmentsMessage = new Promise<unknown>((resolve, reject) => {
        receiver?.once("message", (message) => resolve(JSON.parse(message.toString())));
        receiver?.once("error", reject);
      });
      sender.send(
        JSON.stringify({
          cmd: "slideChanged",
          slide_h: 2,
          slide_v: 1,
          fragment: -1,
        }),
      );

      assert.deepStrictEqual(await hiddenFragmentsMessage, {
        cmd: "syncSlide",
        slide_h: 2,
        slide_v: 1,
        fragment: -1,
      });
    } finally {
      const close = (client: ClientWebSocket | undefined) =>
        client && client.readyState !== ClientWebSocket.CLOSED
          ? new Promise<void>((resolve) => {
              client.once("close", () => resolve());
              client.close();
            })
          : Promise.resolve();
      await Promise.all([
        close(sender),
        close(receiver),
      ]);
      server.shutdown();
    }
  });
});
