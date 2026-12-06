import * as assert from "assert";
import * as ejs from "ejs";
import * as fs from "fs";
import * as http from "http";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import * as vm from "vm";
import * as vscode from "vscode";
import { WebSocket as ClientWebSocket } from "ws";
import { Container } from "../Container";
import {
  isAllowedWebSocketOrigin,
  parseNavigateMessage,
  parsePresenterHighlightMessage,
  parsePresenterStateMessage,
  parseSlideChangedMessage,
  RevealServer,
} from "../RevealServer";

function inlineScript(html: string): string | undefined {
  const lower = html.toLowerCase();
  const start = lower.indexOf("<script>");
  const end = lower.indexOf("</script>", start);
  return start < 0 || end < 0 ? undefined : html.slice(start + "<script>".length, end);
}

function textContent(html: string): string {
  let text = "";
  let inTag = false;
  for (const character of html) {
    if (character === "<") {
      inTag = true;
    } else if (character === ">" && inTag) {
      inTag = false;
    } else if (!inTag) {
      text += character;
    }
  }
  return text;
}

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

  test("binds a loopback preview and a separate configured remote listener", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const slides = new RevealSlides(editor);
    const local = new RevealServer(extension.extensionPath, slides, () => undefined);
    try {
      await local.ready;
      const localUrl = local.serverUrl;
      assert.ok(localUrl);
      assert.match(localUrl, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
      assert.strictEqual((await fetch(localUrl)).status, 200);
    } finally {
      local.shutdown();
    }

    const reservation = net.createServer();
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    assert.ok(address && typeof address !== "string");
    await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));

    const server = new RevealServer(extension.extensionPath, slides, () => undefined, `0.0.0.0:${address.port}`);
    try {
      await server.ready;
      const bound = server["remoteServer"]?.address();
      assert.ok(bound && typeof bound !== "string");
      assert.strictEqual(bound.address, "0.0.0.0");
      assert.strictEqual(bound.port, address.port);
      const localUrl = server.serverUrl;
      assert.ok(localUrl);
      assert.match(localUrl, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
      assert.notStrictEqual(localUrl, `http://127.0.0.1:${address.port}`);
      assert.strictEqual((await fetch(localUrl)).status, 200);
      assert.strictEqual((await fetch(`http://127.0.0.1:${address.port}`)).status, 200);
      const conflict = new RevealServer(extension.extensionPath, slides, () => undefined, `0.0.0.0:${address.port}`);
      try {
        await assert.rejects(conflict.ready, (error: NodeJS.ErrnoException) => error.code === "EADDRINUSE");
      } finally {
        conflict.shutdown();
      }
      const localClosed = new Promise<void>((resolve) => server["server"].once("close", resolve));
      const remote = server["remoteServer"];
      assert.ok(remote);
      const remoteClosed = new Promise<void>((resolve) => remote.once("close", resolve));
      server.shutdown();
      await Promise.all([
        localClosed,
        remoteClosed,
      ]);
      await assert.rejects(fetch(localUrl));
      await assert.rejects(fetch(`http://127.0.0.1:${address.port}`));
    } finally {
      server.shutdown();
    }
  });

  test("rejects malformed configuration instead of starting a listener", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    for (const value of [
      true,
      " ",
      ":3000",
      "localhost",
      "localhost:0",
      "localhost:65536",
      "localhost:-1",
      "localhost:1.5",
      "localhost:3000/path",
      "localhost:3000\n",
      "http://localhost:3000",
      "::1:3000",
      "[localhost]:3000",
      "[fe80::1%lo]:3000",
    ]) {
      const server = new RevealServer(extension.extensionPath, new RevealSlides(editor), () => undefined, value);
      try {
        await assert.rejects(server.ready, /remoteControl\.listen/);
        assert.strictEqual(server.serverUrl, null);
      } finally {
        server.shutdown();
      }
    }
  });

  test("reports binding failures for an unavailable interface", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const server = new RevealServer(
      extension.extensionPath,
      new RevealSlides(editor),
      () => undefined,
      "192.0.2.1:3000",
    );
    try {
      await assert.rejects(server.ready, (error: NodeJS.ErrnoException) => error.code === "EADDRNOTAVAIL");
      assert.strictEqual(server.serverUrl, null);
    } finally {
      server.shutdown();
    }
  });

  test("settles readiness when shut down before listening", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const server = new RevealServer(extension.extensionPath, new RevealSlides(editor), () => undefined);
    const ready = assert.rejects(server.ready, /shut down before starting/);
    server.shutdown();
    server.shutdown();
    await ready;
    assert.strictEqual(server.serverUrl, null);

    const reservation = net.createServer();
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    assert.ok(address && typeof address !== "string");
    await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
    const configured = new RevealServer(
      extension.extensionPath,
      new RevealSlides(editor),
      () => undefined,
      `127.0.0.1:${address.port}`,
    );
    const configuredReady = assert.rejects(configured.ready, /shut down before starting/);
    configured.shutdown();
    await configuredReady;
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(address.port, "127.0.0.1", resolve);
    });
    await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
  });

  test("closes active HTTP and unresponsive WebSocket connections on shutdown", async function () {
    this.timeout(8000);
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const server = new RevealServer(extension.extensionPath, new RevealSlides(editor), () => undefined);
    server["app"].get("/pending-test", (_request, response) => {
      response.write("pending");
    });
    await server.ready;
    const base = server.serverUrl;
    assert.ok(base);
    const client = new ClientWebSocket(`${base}/refresh`, {
      origin: base,
    });
    let request: http.ClientRequest | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        client.once("open", resolve);
        client.once("error", reject);
      });
      client.pause();
      await new Promise<void>((resolve, reject) => {
        request = http.get(`${base}/pending-test`, (response) => {
          response.once("data", () => resolve());
          response.on("error", () => undefined);
        });
        request.on("error", reject);
      });
      const closed = new Promise<void>((resolve) => server["server"].once("close", resolve));
      server.shutdown();
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          closed,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error("Server did not close active connections")), 3000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    } finally {
      request?.destroy();
      client.resume();
      client.terminate();
      server.shutdown();
    }
  });

  test("binds a bracketed IPv6 listener", async function () {
    const reservation = net.createServer();
    try {
      await new Promise<void>((resolve, reject) => {
        reservation.once("error", reject);
        reservation.listen(0, "::1", resolve);
      });
    } catch (error) {
      if (
        [
          "EAFNOSUPPORT",
          "EADDRNOTAVAIL",
        ].includes((error as NodeJS.ErrnoException).code ?? "")
      ) {
        this.skip();
        return;
      }
      throw error;
    }
    const address = reservation.address();
    assert.ok(address && typeof address !== "string");
    await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const server = new RevealServer(
      extension.extensionPath,
      new RevealSlides(editor),
      () => undefined,
      `[::1]:${address.port}`,
    );
    try {
      await server.ready;
      assert.match(server.serverUrl ?? "", /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
      assert.strictEqual((await fetch(`http://[::1]:${address.port}`)).status, 200);
    } finally {
      server.shutdown();
    }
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

  test("parses bounded highlight coordinates and rejects invalid positions", () => {
    const highlight = {
      cmd: "highlight",
      slide_h: 2,
      slide_v: 1,
      fragment: -1,
      x: 0,
      y: 1,
    };
    assert.deepStrictEqual(parsePresenterHighlightMessage(JSON.stringify(highlight)), highlight);
    for (const invalid of [
      "{",
      JSON.stringify({
        ...highlight,
        cmd: "navigate",
      }),
      JSON.stringify({
        ...highlight,
        slide_h: -1,
      }),
      JSON.stringify({
        ...highlight,
        slide_v: 1.5,
      }),
      JSON.stringify({
        ...highlight,
        fragment: -2,
      }),
      JSON.stringify({
        ...highlight,
        x: -0.01,
      }),
      JSON.stringify({
        ...highlight,
        x: 1.01,
      }),
      JSON.stringify({
        ...highlight,
        y: Number.POSITIVE_INFINITY,
      }),
      JSON.stringify({
        ...highlight,
        x: undefined,
      }),
      `${JSON.stringify(highlight)}${" ".repeat(257)}`,
    ]) {
      assert.strictEqual(parsePresenterHighlightMessage(invalid), undefined);
    }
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

  test("validates presenter state and navigation messages", () => {
    const state = {
      index: 0,
      total: 2,
      fragment: -1,
      slide_h: 0,
      slide_v: 0,
      revealState: {
        indexh: 0,
        indexv: 0,
        indexf: -1,
        paused: false,
      },
      routes: {
        prev: false,
        next: true,
        up: false,
        down: true,
      },
      title: "A",
      notes: "n",
      next: {
        title: "B",
        notes: "x",
        slide_h: 1,
        slide_v: 0,
      },
    };
    assert.deepStrictEqual(
      parsePresenterStateMessage(
        JSON.stringify({
          cmd: "presenterState",
          state,
        }),
      ),
      {
        ...state,
        next: {
          title: "B",
          notes: "x",
          slide_h: 1,
          slide_v: 0,
        },
      },
    );
    assert.strictEqual(
      parsePresenterStateMessage(
        JSON.stringify({
          cmd: "presenterState",
          state: {
            ...state,
            index: 2,
          },
        }),
      ),
      undefined,
    );
    assert.strictEqual(
      parsePresenterStateMessage(
        JSON.stringify({
          cmd: "presenterState",
          state: {
            ...state,
            revealState: {
              ...state.revealState,
              indexf: "invalid",
            },
          },
        }),
      ),
      undefined,
    );
    assert.strictEqual(
      parsePresenterStateMessage(
        JSON.stringify({
          cmd: "presenterState",
          state: {
            ...state,
            routes: {
              ...state.routes,
              up: "false",
            },
          },
        }),
      ),
      undefined,
    );
    assert.strictEqual(
      parsePresenterStateMessage(
        JSON.stringify({
          cmd: "presenterState",
          state: {
            ...state,
            notes: 1,
          },
        }),
      ),
      undefined,
    );
    assert.strictEqual(
      parsePresenterStateMessage(
        JSON.stringify({
          cmd: "presenterState",
          state: {
            ...state,
            slide_h: -1,
          },
        }),
      ),
      undefined,
    );
    assert.strictEqual(parseNavigateMessage('{"cmd":"navigate","action":"next"}'), "next");
    assert.strictEqual(parseNavigateMessage('{"cmd":"navigate","action":"up"}'), "up");
    assert.strictEqual(parseNavigateMessage('{"cmd":"navigate","action":"down"}'), "down");
    assert.strictEqual(parseNavigateMessage('{"cmd":"navigate","action":"reload"}'), undefined);
  });

  test("manages audience display wake locks and reports failures", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const template = await fs.promises.readFile(
      path.join(extension.extensionPath, "views", "screen-wake-lock.ejs"),
      "utf8",
    );
    const script = inlineScript(
      ejs.render(template, {
        isPreview: true,
      }),
    );
    assert.ok(script);

    type Element = {
      hidden: boolean;
      textContent: string;
      style: {
        cssText: string;
        marginLeft: string;
      };
      children: Element[];
      click?: () => void;
      setAttribute: () => void;
      appendChild: (element: Element) => void;
      addEventListener: (event: string, handler: () => void) => void;
    };
    const element = (): Element => ({
      hidden: false,
      textContent: "",
      style: {
        cssText: "",
        marginLeft: "",
      },
      children: [],
      setAttribute: () => undefined,
      appendChild(child) {
        this.children.push(child);
      },
      addEventListener(_event, handler) {
        this.click = handler;
      },
    });
    const body = element();
    const documentEvents: Record<string, () => void> = {};
    const windowEvents: Record<string, () => void> = {};
    const document = {
      body,
      createElement: element,
      visibilityState: "visible",
      addEventListener: (event: string, handler: () => void) => {
        documentEvents[event] = handler;
      },
    };
    const window: {
      parent?: unknown;
      location: {
        href: string;
      };
      isSecureContext: boolean;
      addEventListener: (event: string, handler: () => void) => void;
    } = {
      location: {
        href: "http://localhost:3000/",
      },
      isSecureContext: true,
      addEventListener: (event, handler) => {
        windowEvents[event] = handler;
      },
    };
    window.parent = window;
    let requests = 0;
    let releases = 0;
    let reject = false;
    let defer = false;
    let resume: (() => void) | undefined;
    let onRelease: () => void = () => undefined;
    const navigator = {
      wakeLock: {
        request: async () => {
          requests++;
          if (reject) {
            throw new Error("denied");
          }
          if (defer) {
            await new Promise<void>((resolve) => {
              resume = resolve;
            });
          }
          return {
            release: async () => {
              releases++;
            },
            addEventListener: (_event: string, handler: () => void) => {
              onRelease = handler;
            },
          };
        },
      },
    };
    const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
    vm.runInNewContext(script, {
      window,
      document,
      navigator,
      URL,
    });
    await flush();
    assert.strictEqual(requests, 1);
    assert.strictEqual(body.children[0].hidden, true);

    onRelease();
    assert.match(body.children[0].children[0].textContent, /released/i);
    assert.strictEqual(body.children[0].hidden, false);
    reject = true;
    body.children[0].children[1].click?.();
    await flush();
    assert.match(body.children[0].children[0].textContent, /denied/i);

    reject = false;
    document.visibilityState = "hidden";
    documentEvents.visibilitychange();
    document.visibilityState = "visible";
    documentEvents.visibilitychange();
    await flush();
    assert.strictEqual(requests, 3);
    assert.strictEqual(body.children[0].hidden, true);
    windowEvents.pagehide();
    await flush();
    assert.strictEqual(releases, 1);
    windowEvents.pageshow();
    await flush();
    assert.strictEqual(requests, 4);
    document.visibilityState = "hidden";
    documentEvents.visibilitychange();
    await flush();
    assert.strictEqual(releases, 2);
    document.visibilityState = "visible";
    documentEvents.visibilitychange();
    await flush();
    assert.strictEqual(requests, 5);
    document.visibilityState = "hidden";
    documentEvents.visibilitychange();
    defer = true;
    document.visibilityState = "visible";
    documentEvents.visibilitychange();
    await flush();
    assert.strictEqual(requests, 6);
    document.visibilityState = "hidden";
    documentEvents.visibilitychange();
    document.visibilityState = "visible";
    documentEvents.visibilitychange();
    defer = false;
    assert.ok(resume);
    resume();
    await flush();
    assert.strictEqual(requests, 7);
    assert.strictEqual(releases, 4);

    const otherBody = element();
    window.parent = {};
    vm.runInNewContext(script, {
      window,
      document: {
        ...document,
        body: otherBody,
      },
      navigator,
      URL,
    });
    assert.strictEqual(otherBody.children.length, 0);
    window.location.href = "http://localhost:3000/?presentationPreview=1";
    vm.runInNewContext(script, {
      window,
      document: {
        ...document,
        body: otherBody,
      },
      navigator,
      URL,
    });
    await flush();
    assert.strictEqual(requests, 7);
    assert.strictEqual(otherBody.children.length, 0);
    const insecureBody = element();
    window.parent = window;
    window.isSecureContext = false;
    vm.runInNewContext(script, {
      window,
      document: {
        ...document,
        body: insecureBody,
      },
      navigator,
      URL,
    });
    assert.match(insecureBody.children[0].children[0].textContent, /secure context/i);
    assert.strictEqual(requests, 7);
  });

  test("defers remote slide synchronization until Reveal is ready", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const template = await fs.promises.readFile(
      path.join(extension.extensionPath, "views", "browser-refresh-script.ejs"),
      "utf8",
    );
    const html = ejs.render(template, {
      isPreview: true,
      websocketPath: "/refresh",
    });
    const script = inlineScript(html);
    assert.ok(script);

    const events: Record<string, () => void> = {};
    const navigations: Array<number[] | string> = [];
    const sockets: Array<{
      onmessage?: (event: { data: string }) => void;
      readyState: number;
    }> = [];
    const fakeWindow: {
      parent?: unknown;
      location: {
        protocol: string;
        host: string;
        pathname: string;
        hash: string;
        reload: () => void;
      };
      setTimeout: () => number;
      clearTimeout: () => undefined;
    } = {
      location: {
        protocol: "http:",
        host: "localhost:3000",
        pathname: "/slides",
        hash: "",
        reload: () => navigations.push("reload"),
      },
      setTimeout: () => 1,
      clearTimeout: () => undefined,
    };
    fakeWindow.parent = fakeWindow;
    class FakeWebSocket {
      static OPEN = 1;
      onmessage?: (event: { data: string }) => void;
      readyState = 0;
      constructor(_url: string) {
        sockets.push(this);
      }
      close() {}
      send(_message: string) {}
    }
    const reveal = {
      isReady: () => false,
      getConfig: () => ({
        rtl: false,
      }),
      addEventListener: (event: string, callback: () => void) => {
        events[event] = callback;
      },
      getIndices: () => ({
        h: 0,
        v: 0,
        f: -1,
      }),
      getState: () => ({
        paused: false,
      }),
      slide: (h: number, v: number, f: number) =>
        navigations.push([
          h,
          v,
          f,
        ]),
      right: () => navigations.push("right"),
    };

    vm.runInNewContext(script, {
      window: fakeWindow,
      location: fakeWindow.location,
      WebSocket: FakeWebSocket,
      Reveal: reveal,
      document: {
        head: {
          appendChild: () => undefined,
        },
        createElement: () => ({
          textContent: "",
        }),
      },
      URL,
    });
    assert.strictEqual(sockets.length, 1);
    sockets[0].onmessage?.({
      data: JSON.stringify({
        cmd: "syncSlide",
        slide_h: 11,
        slide_v: 1,
        fragment: -1,
      }),
    });
    sockets[0].onmessage?.({
      data: JSON.stringify({
        cmd: "navigate",
        action: "next",
      }),
    });
    assert.deepStrictEqual(navigations, []);

    events.ready();
    assert.deepStrictEqual(navigations, [
      [
        11,
        1,
        -1,
      ],
      "right",
    ]);
    sockets[0].onmessage?.({
      data: JSON.stringify({
        cmd: "goto",
        slide: "section",
      }),
    });
    assert.strictEqual(fakeWindow.location.pathname, "/slides");
    assert.strictEqual(fakeWindow.location.hash, "/section");
    assert.strictEqual(navigations[navigations.length - 1], "reload");
  });

  test("publishes Reveal state and the next vertical slide", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const template = await fs.promises.readFile(
      path.join(extension.extensionPath, "views", "browser-refresh-script.ejs"),
      "utf8",
    );
    const html = ejs.render(template, {
      isPreview: true,
      websocketPath: "/refresh",
    });
    const script = inlineScript(html);
    assert.ok(script);

    const makeSlide = (title: string, h: number, v: number) => ({
      nodeName: "SECTION",
      textContent: title,
      classList: {
        contains: () => false,
      },
      hasAttribute: (_name: string) => false,
      getAttribute: (_name: string): string | null => null,
      querySelector: (_selector: string): unknown => null,
      querySelectorAll: () => [],
      cloneNode: () => ({
        textContent: title,
        querySelectorAll: () => [],
      }),
      position: {
        h,
        v,
        f: -1,
      },
    });
    const previousSlide = makeSlide("Previous", 0, 0);
    const currentSlide = makeSlide("Current vertical slide", 1, 1);
    currentSlide.hasAttribute = () => true;
    currentSlide.getAttribute = () => "Slide note";
    currentSlide.querySelector = (selector: string) => {
      if (selector !== ".current-fragment") {
        return null;
      }
      return {
        hasAttribute: () => false,
        getAttribute: () => null,
        querySelector: () => ({
          innerHTML: "<ul><li>One</li><li>Two</li></ul>",
        }),
      };
    };
    const followingVertical = makeSlide("Following vertical slide", 1, 2);
    const nextHorizontal = makeSlide("Next horizontal slide", 2, 0);
    const nextStack = {
      classList: {
        contains: (name: string) => name === "stack",
      },
      children: [
        nextHorizontal,
      ],
    };
    const messages: string[] = [];
    const timeouts: Array<() => void> = [];
    const events: Record<string, () => void> = {};
    let hasVerticalNext = true;
    let fragmentNext = false;
    const sockets: Array<{
      onopen?: () => void;
      onclose?: () => void;
      readyState: number;
    }> = [];
    const fakeWindow: {
      parent?: unknown;
      location: {
        protocol: string;
        host: string;
      };
      setTimeout: (callback: () => void) => number;
      clearTimeout: () => undefined;
    } = {
      location: {
        protocol: "http:",
        host: "localhost:3000",
      },
      setTimeout: (callback) => {
        timeouts.push(callback);
        return timeouts.length;
      },
      clearTimeout: () => undefined,
    };
    fakeWindow.parent = fakeWindow;
    class FakeWebSocket {
      static OPEN = 1;
      onopen?: () => void;
      onclose?: () => void;
      readyState = 1;
      constructor(_url: string) {
        sockets.push(this);
      }
      send(message: string) {
        messages.push(message);
      }
    }
    const reveal = {
      isReady: () => true,
      addEventListener: (event: string, callback: () => void) => {
        events[event] = callback;
      },
      getConfig: () => ({
        rtl: false,
        loop: false,
      }),
      getIndices: (slide?: typeof currentSlide) => {
        if (slide === nextHorizontal) {
          return {
            h: 2,
          };
        }
        return slide ? slide.position : currentSlide.position;
      },
      getSlides: () => [
        previousSlide,
        currentSlide,
        followingVertical,
        nextHorizontal,
      ],
      getHorizontalSlides: () => [
        previousSlide,
        {
          classList: {
            contains: () => true,
          },
        },
        nextStack,
      ],
      getCurrentSlide: () => currentSlide,
      getState: () => ({
        paused: false,
      }),
      availableFragments: () => ({
        next: fragmentNext,
      }),
      availableRoutes: () => ({
        left: true,
        right: true,
        up: true,
        down: hasVerticalNext,
      }),
    };
    class FakeDOMParser {
      parseFromString(html: string) {
        return {
          body: {
            textContent: textContent(html),
          },
        };
      }
    }

    vm.runInNewContext(script, {
      window: fakeWindow,
      location: fakeWindow.location,
      WebSocket: FakeWebSocket,
      Reveal: reveal,
      document: {
        head: {
          appendChild: () => undefined,
        },
        createElement: () => ({
          textContent: "",
        }),
      },
      URL,
      DOMParser: FakeDOMParser,
    });
    sockets[0].onopen?.();
    timeouts[timeouts.length - 1]();
    assert.strictEqual(messages.length, 2);
    assert.deepStrictEqual(JSON.parse(messages[0]), {
      cmd: "slideChanged",
      slide_h: 1,
      slide_v: 1,
      fragment: -1,
    });
    const state = JSON.parse(messages[1]).state;
    assert.strictEqual(state.title, "Current vertical slide");
    assert.strictEqual(state.notes, "\u2022 One\n\u2022 Two");
    assert.deepStrictEqual(state.revealState, {
      indexh: 1,
      indexv: 1,
      indexf: -1,
      paused: false,
    });
    assert.deepStrictEqual(state.routes, {
      prev: true,
      next: true,
      up: true,
      down: true,
    });
    assert.deepStrictEqual(state.next, {
      title: "Following vertical slide",
      notes: "",
      slide_h: 1,
      slide_v: 2,
    });

    hasVerticalNext = false;
    events.slidechanged();
    timeouts[timeouts.length - 1]();
    const horizontalState = JSON.parse(messages[messages.length - 1]).state;
    assert.deepStrictEqual(horizontalState.next, {
      title: "Next horizontal slide",
      notes: "",
      slide_h: 2,
      slide_v: 0,
    });

    fragmentNext = true;
    events.slidechanged();
    timeouts[timeouts.length - 1]();
    const fragmentState = JSON.parse(messages[messages.length - 1]).state;
    assert.strictEqual(fragmentState.routes.down, true);
    assert.strictEqual(fragmentState.routes.next, true);

    sockets[0].onclose?.();
    timeouts[timeouts.length - 1]();
    assert.strictEqual(sockets.length, 2);
    sockets[1].onopen?.();
    timeouts[timeouts.length - 1]();
    assert.deepStrictEqual(JSON.parse(messages[messages.length - 2]), {
      cmd: "slideChanged",
      slide_h: 1,
      slide_v: 1,
      fragment: -1,
    });
    assert.strictEqual(JSON.parse(messages[messages.length - 1]).cmd, "presenterState");
  });

  test("keeps slide previews loaded and disables unavailable navigation buttons", async () => {
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const template = await fs.promises.readFile(path.join(extension.extensionPath, "views", "presenter.ejs"), "utf8");
    const html = ejs.render(template, {
      websocketPath: "/refresh",
    });
    const script = inlineScript(html);
    assert.ok(script);

    const sentToFrames: string[][] = [
      [],
      [],
    ];
    const sentFromPresenter: string[] = [];
    let activeIndices = {
      h: 1,
      v: 1,
      f: -1,
    };
    const activeSlideRect = {
      left: 0,
      top: 0,
      width: 1600,
      height: 900,
    };
    class FakeFrame {
      private source: string | null = null;
      contentWindow: {
        postMessage: (message: string, targetOrigin: string) => void;
        document?: object;
        innerWidth?: number;
        innerHeight?: number;
        Reveal?: {
          isReady: () => boolean;
          getIndices: () => typeof activeIndices;
          getCurrentSlide: () => {
            getBoundingClientRect: () => typeof activeSlideRect;
          };
        };
      };
      constructor(index: number) {
        this.contentWindow = {
          postMessage: (message) => sentToFrames[index].push(message),
          ...(index === 0
            ? {
                document: {},
                innerWidth: 1600,
                innerHeight: 900,
                Reveal: {
                  isReady: () => true,
                  getIndices: () => activeIndices,
                  getCurrentSlide: () => ({
                    getBoundingClientRect: () => activeSlideRect,
                  }),
                },
              }
            : {}),
        };
      }
      getBoundingClientRect() {
        return {
          left: 10,
          top: 20,
          width: 160,
          height: 90,
        };
      }
      get src() {
        return this.source || "";
      }
      set src(value: string) {
        this.source = value;
      }
      getAttribute(name: string) {
        return name === "src" ? this.source : null;
      }
      removeAttribute(name: string) {
        if (name === "src") {
          this.source = null;
        }
      }
    }
    const currentFrame = new FakeFrame(0);
    const nextFrame = new FakeFrame(1);
    const makePreviewContainer = (frame: FakeFrame) => {
      const eventHandlers = new Map<string, (event: Record<string, unknown>) => void>();
      return {
        ...makeElement(),
        querySelector: () => frame,
        addEventListener: (event: string, handler: (event: Record<string, unknown>) => void) => {
          eventHandlers.set(event, handler);
        },
        dispatchEvent: (event: string, data: Record<string, unknown>) => eventHandlers.get(event)?.(data),
        hasEventListener: (event: string) => eventHandlers.has(event),
      };
    };
    const makeElement = () => ({
      textContent: "",
      className: "",
      hidden: false,
      disabled: false,
    });
    const currentContainer = makePreviewContainer(currentFrame);
    const nextContainer = makePreviewContainer(nextFrame);
    const elements: Record<string, object> = {
      clock: makeElement(),
      timer: makeElement(),
      status: makeElement(),
      position: makeElement(),
      title: makeElement(),
      notes: makeElement(),
      next: makeElement(),
      "current-preview": currentContainer,
      "next-preview": nextContainer,
    };
    type MockButton = {
      disabled: boolean;
      onclick?: () => void;
      getAttribute: (name: string) => string | null;
    };
    const buttons: MockButton[] = [
      "prev",
      "next",
      "up",
      "down",
    ].map((action) => ({
      disabled: true,
      getAttribute: (name) => (name === "data-action" ? action : null),
    }));
    const document = {
      getElementById: (id: string) => elements[id],
      querySelectorAll: () => buttons,
    };
    const messageListeners: Array<(event: { origin: string; source: unknown; data: string }) => void> = [];
    const location = {
      origin: "http://localhost:3000",
      protocol: "http:",
      host: "localhost:3000",
    };
    const fakeWindow = {
      location,
      addEventListener: (
        event: string,
        listener: (event: { origin: string; source: unknown; data: string }) => void,
      ) => {
        if (event === "message") {
          messageListeners.push(listener);
        }
      },
    };
    const sockets: Array<{
      readyState: number;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
    }> = [];
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 0;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      constructor(_url: string) {
        sockets.push(this);
      }
      send(message: string) {
        sentFromPresenter.push(message);
      }
      close() {}
    }

    vm.runInNewContext(script, {
      window: fakeWindow,
      document,
      location,
      WebSocket: FakeWebSocket,
      URL,
      setInterval: () => 1,
      setTimeout: () => 1,
      clearTimeout: () => undefined,
    });
    sockets[0].readyState = FakeWebSocket.OPEN;
    sockets[0].onopen?.();
    const state = {
      index: 1,
      total: 4,
      fragment: -1,
      slide_h: 1,
      slide_v: 1,
      revealState: {
        indexh: 1,
        indexv: 1,
        indexf: -1,
        paused: false,
      },
      title: "Current",
      notes: "Notes",
      routes: {
        prev: true,
        next: true,
        up: true,
        down: false,
      },
      next: {
        title: "Next",
        notes: "",
        slide_h: 2,
        slide_v: 0,
      },
    };
    sockets[0].onmessage?.({
      data: JSON.stringify({
        cmd: "presenterState",
        state,
      }),
    });
    const firstCurrentSource = currentFrame.src;
    const firstNextSource = nextFrame.src;
    assert.strictEqual(new URL(firstCurrentSource).pathname, "/slides");
    assert.strictEqual(new URL(firstNextSource).pathname, "/slides");
    assert.match(firstCurrentSource, /#\/1\/1$/);
    assert.match(firstNextSource, /#\/1\/1$/);
    assert.deepStrictEqual(
      buttons.map((button) => button.disabled),
      [
        false,
        false,
        false,
        true,
      ],
    );

    messageListeners[0]({
      origin: location.origin,
      source: currentFrame.contentWindow,
      data: JSON.stringify({
        namespace: "reveal",
        eventName: "ready",
      }),
    });
    assert.deepStrictEqual(JSON.parse(sentToFrames[0][0]), {
      method: "setState",
      args: [
        state.revealState,
      ],
    });
    messageListeners[0]({
      origin: location.origin,
      source: nextFrame.contentWindow,
      data: JSON.stringify({
        namespace: "reveal",
        eventName: "ready",
      }),
    });
    assert.deepStrictEqual(JSON.parse(sentToFrames[1][0]), {
      method: "setState",
      args: [
        state.revealState,
      ],
    });
    assert.deepStrictEqual(JSON.parse(sentToFrames[1][1]), {
      method: "next",
    });

    sockets[0].onmessage?.({
      data: JSON.stringify({
        cmd: "presenterState",
        state: null,
      }),
    });
    assert.strictEqual(currentFrame.src, firstCurrentSource);
    assert.strictEqual(nextFrame.src, firstNextSource);

    const updatedState = {
      ...state,
      slide_v: 2,
      revealState: {
        ...state.revealState,
        indexv: 2,
      },
      title: "Updated",
    };
    sockets[0].onmessage?.({
      data: JSON.stringify({
        cmd: "presenterState",
        state: updatedState,
      }),
    });
    assert.strictEqual(currentFrame.src, firstCurrentSource);
    assert.strictEqual(nextFrame.src, firstNextSource);
    assert.deepStrictEqual(JSON.parse(sentToFrames[0][1]), {
      method: "setState",
      args: [
        updatedState.revealState,
      ],
    });
    assert.deepStrictEqual(JSON.parse(sentToFrames[1][2]), {
      method: "setState",
      args: [
        updatedState.revealState,
      ],
    });
    assert.deepStrictEqual(JSON.parse(sentToFrames[1][3]), {
      method: "next",
    });

    activeIndices = {
      h: 1,
      v: 2,
      f: -1,
    };
    const dispatchTap = (downX: number, upX = downX, downY = 65, upY = downY) => {
      currentContainer.dispatchEvent("pointerdown", {
        isPrimary: true,
        button: 0,
        pointerId: 1,
        clientX: downX,
        clientY: downY,
      });
      currentContainer.dispatchEvent("pointerup", {
        pointerId: 1,
        clientX: upX,
        clientY: upY,
      });
    };
    const sentBeforeTap = sentFromPresenter.length;
    dispatchTap(90);
    assert.deepStrictEqual(JSON.parse(sentFromPresenter[sentBeforeTap]), {
      cmd: "highlight",
      slide_h: 1,
      slide_v: 2,
      fragment: -1,
      x: 0.5,
      y: 0.5,
    });
    dispatchTap(90, 104);
    assert.strictEqual(sentFromPresenter.length, sentBeforeTap + 1, "swipes do not send highlights");
    activeIndices = {
      h: 1,
      v: 2,
      f: 0,
    };
    dispatchTap(90);
    assert.strictEqual(sentFromPresenter.length, sentBeforeTap + 1, "stale fragment previews are ignored");
    activeIndices = {
      h: 1,
      v: 2,
      f: -1,
    };
    activeSlideRect.left = 400;
    activeSlideRect.width = 800;
    dispatchTap(30);
    assert.strictEqual(sentFromPresenter.length, sentBeforeTap + 1, "letterbox taps are ignored");
    dispatchTap(90);
    assert.deepStrictEqual(JSON.parse(sentFromPresenter[sentBeforeTap + 1]), {
      cmd: "highlight",
      slide_h: 1,
      slide_v: 2,
      fragment: -1,
      x: 0.5,
      y: 0.5,
    });
    assert.strictEqual(nextContainer.hasEventListener("pointerdown"), false);
  });

  test("serves a presenter page and relays state and navigation without mirroring slides", async function () {
    this.timeout(10000);
    const extension = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(extension);
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n\n== Slide\n\nContent\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const reservation = net.createServer();
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    assert.ok(address && typeof address !== "string");
    await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
    const remoteUrl = `http://127.0.0.1:${address.port}`;
    const server = new RevealServer(
      extension.extensionPath,
      new RevealSlides(editor),
      () => undefined,
      `127.0.0.1:${address.port}`,
    );
    const clients: ClientWebSocket[] = [];

    try {
      await server.ready;
      const serverUrl = server.serverUrl;
      assert.ok(serverUrl);
      const localPage = await (await fetch(serverUrl)).text();
      assert.match(localPage, /class="reveal"/);
      assert.doesNotMatch(localPage, /Current slide preview/);
      const page = await (await fetch(remoteUrl)).text();
      assert.strictEqual((await fetch(`${remoteUrl}/presenter`)).status, 404);
      assert.strictEqual((await fetch(`${serverUrl}/presenter`)).status, 404);
      const remoteSlides = await (await fetch(`${remoteUrl}/slides`)).text();
      const localSlides = await (await fetch(`${serverUrl}/slides`)).text();
      assert.match(remoteSlides, /class="reveal"/);
      assert.match(localSlides, /class="reveal"/);
      assert.doesNotMatch(remoteSlides, /Current slide preview/);
      assert.match(page, /name="viewport"/);
      assert.match(page, /Current slide preview/);
      assert.match(page, /Next slide preview/);
      assert.match(page, /toLocaleTimeString/);
      assert.match(page, /data-action="up"/);
      assert.match(page, /data-action="down"/);
      assert.match(page, /data-action="prev"[^>]*disabled/);
      assert.match(page, /pointer-events: none/);
      assert.match(page, /touch-action: none/);
      assert.match(remoteSlides, /asciidoc-pointer-pulse/);
      const exported = await (await fetch(`${serverUrl}/export`)).text();
      assert.doesNotMatch(exported, /asciidoc-pointer-pulse/);

      const open = async (url: string) => {
        const client = new ClientWebSocket(`${url}/refresh`, {
          origin: url,
        });
        clients.push(client);
        const messages: any[] = [];
        client.on("message", (message) => messages.push(JSON.parse(message.toString())));
        await new Promise<void>((resolve, reject) => {
          client.once("open", resolve);
          client.once("error", reject);
        });
        return messages;
      };
      const until = async (messages: any[], count: number) => {
        for (let attempt = 0; attempt < 100 && messages.length < count; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.ok(messages.length >= count, `expected ${count} messages, got ${JSON.stringify(messages)}`);
      };

      const audienceMessages = await open(serverUrl);
      const audience = clients[0];
      const state = {
        index: 1,
        total: 3,
        fragment: -1,
        slide_h: 1,
        slide_v: 0,
        revealState: {
          indexh: 1,
          indexv: 0,
          indexf: -1,
          paused: false,
        },
        routes: {
          prev: true,
          next: true,
          up: false,
          down: false,
        },
        title: "<b>T</b>",
        notes: "",
        next: null,
      };
      audience.send(
        JSON.stringify({
          cmd: "presenterState",
          state,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 100));

      const presenterMessages = await open(remoteUrl);
      const presenter = clients[1];
      presenter.send(
        JSON.stringify({
          cmd: "hello",
          role: "presenter",
        }),
      );
      await until(presenterMessages, 1);
      assert.deepStrictEqual(presenterMessages[0], {
        cmd: "presenterState",
        state,
      });

      audience.send(
        JSON.stringify({
          cmd: "slideChanged",
          slide_h: 1,
          slide_v: 0,
        }),
      );
      presenter.send(
        JSON.stringify({
          cmd: "navigate",
          action: "next",
        }),
      );
      await until(audienceMessages, 1);
      assert.deepStrictEqual(audienceMessages[0], {
        cmd: "navigate",
        action: "next",
      });
      presenter.send(
        JSON.stringify({
          cmd: "navigate",
          action: "up",
        }),
      );
      await until(audienceMessages, 2);
      assert.deepStrictEqual(audienceMessages[1], {
        cmd: "navigate",
        action: "up",
      });
      presenter.send(
        JSON.stringify({
          cmd: "navigate",
          action: "down",
        }),
      );
      await until(audienceMessages, 3);
      assert.deepStrictEqual(audienceMessages[2], {
        cmd: "navigate",
        action: "down",
      });
      assert.strictEqual(presenterMessages.length, 1, "presenter must not receive audience slide sync");

      const secondAudienceMessages = await open(serverUrl);
      const secondAudience = clients[clients.length - 1];
      await until(secondAudienceMessages, 1);
      assert.deepStrictEqual(secondAudienceMessages[0], {
        cmd: "syncSlide",
        slide_h: 1,
        slide_v: 0,
      });
      const highlight = {
        cmd: "highlight",
        slide_h: 1,
        slide_v: 0,
        fragment: -1,
        x: 0.25,
        y: 0.75,
      };
      audience.send(JSON.stringify(highlight));
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.strictEqual(audienceMessages.length, 3, "audiences cannot send presenter highlights");
      assert.strictEqual(secondAudienceMessages.length, 1);

      secondAudience.send(
        JSON.stringify({
          cmd: "slideChanged",
          slide_h: 1,
          slide_v: 0,
          fragment: 0,
        }),
      );
      await until(audienceMessages, 4);
      assert.deepStrictEqual(audienceMessages[3], {
        cmd: "syncSlide",
        slide_h: 1,
        slide_v: 0,
        fragment: 0,
      });
      presenter.send(JSON.stringify(highlight));
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.strictEqual(audienceMessages.length, 4, "stale fragment positions are not highlighted");
      assert.strictEqual(secondAudienceMessages.length, 1);

      audience.send(
        JSON.stringify({
          cmd: "slideChanged",
          slide_h: 1,
          slide_v: 0,
          fragment: -1,
        }),
      );
      await until(secondAudienceMessages, 2);
      presenter.send(JSON.stringify(highlight));
      await until(audienceMessages, 5);
      await until(secondAudienceMessages, 3);
      assert.deepStrictEqual(audienceMessages[4], highlight);
      assert.deepStrictEqual(secondAudienceMessages[2], highlight);
      presenter.send(
        JSON.stringify({
          ...highlight,
          fragment: 2,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.strictEqual(audienceMessages.length, 5, "stale presenter state is rejected");
      audience.send(
        JSON.stringify({
          cmd: "presenterState",
          state: {
            ...state,
            fragment: 0,
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      presenter.send(JSON.stringify(highlight));
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.strictEqual(audienceMessages.length, 5, "inconsistent presenter fragment state is rejected");
      audience.send(
        JSON.stringify({
          cmd: "presenterState",
          state,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));

      const disconnectingPresenterMessages = await open(remoteUrl);
      const disconnectingPresenter = clients[clients.length - 1];
      disconnectingPresenter.send(
        JSON.stringify({
          cmd: "hello",
          role: "presenter",
        }),
      );
      await until(disconnectingPresenterMessages, 1);
      disconnectingPresenter.send(JSON.stringify(highlight));
      await until(audienceMessages, 6);
      await until(secondAudienceMessages, 4);
      disconnectingPresenter.close();
      await until(audienceMessages, 7);
      await until(secondAudienceMessages, 5);
      assert.deepStrictEqual(audienceMessages[6], {
        cmd: "clearHighlight",
      });
      assert.deepStrictEqual(secondAudienceMessages[4], {
        cmd: "clearHighlight",
      });

      audience.close();
      secondAudience.close();
      await until(presenterMessages, 4);
      assert.deepStrictEqual(presenterMessages[3], {
        cmd: "presenterState",
        state: null,
      });
    } finally {
      clients.forEach((client) => client.terminate());
      server.shutdown();
    }
  });
});
