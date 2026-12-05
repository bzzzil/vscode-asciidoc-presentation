import * as assert from "assert";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { Container } from "../Container";

suite("ContainerManager Tests", function () {
  this.timeout(20000);

  let containerManager: any;

  suiteSetup(async () => {
    const ext = vscode.extensions.getExtension("bzzzil.vscode-asciidoc-presentation");
    assert.ok(ext, "Extension not found");
    const context = await ext!.activate();
    containerManager = context.containerManager;
  });

  test("checkActiveEditor returns editor when an asciidoc document is active", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Test\n\n== Slide\n",
    });
    await vscode.window.showTextDocument(doc);

    const editor = containerManager.checkActiveEditor();
    assert.ok(editor, "Expected editor to be returned for asciidoc document");
    assert.strictEqual(editor.document.languageId, "asciidoc");
  });

  test("checkActiveEditor returns undefined when a non-asciidoc document is active", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "plaintext",
      content: "plain text",
    });
    await vscode.window.showTextDocument(doc);

    const editor = containerManager.checkActiveEditor();
    assert.strictEqual(editor, undefined, "Expected undefined for non-asciidoc document");
  });

  test("getOrCreateContainer creates and returns a container", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Test\n\n== Slide\n",
    });
    const editor = await vscode.window.showTextDocument(doc);

    const container = containerManager.getOrCreateContainer(editor);
    assert.ok(container, "Expected container to be created");
  });

  test("getOrCreateContainer returns the same container for the same document URI", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Test\n\n== Slide\n",
    });
    const editor = await vscode.window.showTextDocument(doc);

    const container1 = containerManager.getOrCreateContainer(editor);
    const container2 = containerManager.getOrCreateContainer(editor);
    assert.strictEqual(container1, container2, "Expected same container for same editor URI");
  });

  test("container has no webview panel immediately after creation", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Fresh\n\n== New Slide\n",
    });
    const editor = await vscode.window.showTextDocument(doc);

    const container = containerManager.getOrCreateContainer(editor);
    assert.strictEqual(container.hasWebviewPanel(), false, "Expected no webview panel on freshly created container");
  });

  test("uses the configured listener and applies changes after the document is closed", async () => {
    const config = vscode.workspace.getConfiguration("asciiDocPresentation.remoteControl");
    const previous = config.inspect<string>("listen")?.globalValue;
    const reservation = net.createServer();
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    assert.ok(address && typeof address !== "string");
    await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));

    const doc = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Listener\n",
    });
    const editor = await vscode.window.showTextDocument(doc);
    let container: import("../Container").Container | undefined;
    try {
      await config.update("listen", `127.0.0.1:${address.port}`, vscode.ConfigurationTarget.Global);
      container = containerManager.getOrCreateContainer(editor);
      assert.ok(container);
      const localUrl = await container.getBrowserUrl();
      assert.match(localUrl, /^http:\/\/127\.0\.0\.1:\d+\/#\//);
      assert.notStrictEqual(new URL(localUrl).port, String(address.port));
      assert.strictEqual((await fetch(`http://127.0.0.1:${address.port}`)).status, 200);
      container.onDidCloseTextDocument(doc);

      await config.update("listen", "", vscode.ConfigurationTarget.Global);
      const replacement = containerManager.getOrCreateContainer(editor);
      assert.notStrictEqual(replacement, container);
      container = replacement;
      assert.ok(container);
      assert.match(await container.getBrowserUrl(), /^http:\/\/127\.0\.0\.1:\d+\/#\//);
    } finally {
      container?.onDidCloseTextDocument(doc);
      await config.update("listen", previous, vscode.ConfigurationTarget.Global);
    }
  });

  test("closes the server and preview, then creates a new container when a file is reopened", async () => {
    const previousDirectory = process.cwd();
    const file = path.join(os.tmpdir(), `asciidoc-dispose-${randomUUID()}.adoc`);
    fs.writeFileSync(file, "= Lifecycle\n\n== Slide\n");
    const document = await vscode.workspace.openTextDocument(file);
    let editor = await vscode.window.showTextDocument(document);
    let container: Container | undefined = containerManager.getOrCreateContainer(editor);
    assert.ok(container);
    try {
      const oldUrl = await container.getBrowserUrl();
      await vscode.window.showTextDocument(document, vscode.ViewColumn.Two);
      const panel = vscode.window.createWebviewPanel("dispose-test", "Dispose test", vscode.ViewColumn.Three, {});
      const panelDisposed = new Promise<void>((resolve) => panel.onDidDispose(resolve));
      container.setWebviewPanel(panel);
      const serverClosed = new Promise<void>((resolve) => container?.["server"]["server"].once("close", resolve));
      await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
      const tabs = vscode.window.tabGroups.all.flatMap((group) =>
        group.tabs.filter(
          (tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === document.uri.toString(),
        ),
      );
      assert.strictEqual(tabs.length, 2);
      assert.strictEqual(await vscode.window.tabGroups.close(tabs[0]), true);
      assert.strictEqual(containerManager.getOrCreateContainer(editor), container);
      assert.strictEqual(container["server"]["server"].listening, true);
      assert.strictEqual(await vscode.window.tabGroups.close(tabs[1]), true);
      const withTimeout = (event: Promise<void>, name: string) =>
        Promise.race([
          event,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${name} did not fire`)), 5000)),
        ]);
      await Promise.all([
        withTimeout(panelDisposed, "panel disposal"),
        withTimeout(serverClosed, "server close"),
      ]);
      await assert.rejects(fetch(oldUrl));
      const reopened = await vscode.workspace.openTextDocument(file);
      editor = await vscode.window.showTextDocument(reopened);
      const replacement: Container = containerManager.getOrCreateContainer(editor);
      assert.notStrictEqual(replacement, container);
      container = replacement;
      assert.strictEqual((await fetch(await replacement.getBrowserUrl())).status, 200);
      replacement.onDidCloseTextDocument(reopened);
      container = undefined;
      await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    } finally {
      container?.onDidCloseTextDocument(document);
      process.chdir(previousDirectory);
      fs.unlinkSync(file);
    }
  });

  test("removes a container after a port conflict so it can be retried", async () => {
    const config = vscode.workspace.getConfiguration("asciiDocPresentation.remoteControl");
    const previous = config.inspect<string>("listen")?.globalValue;
    const blocker = net.createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once("error", reject);
      blocker.listen(0, "127.0.0.1", resolve);
    });
    const address = blocker.address();
    assert.ok(address && typeof address !== "string");
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Retry\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    let blockerOpen = true;
    let replacement: Container | undefined;
    try {
      await config.update("listen", `127.0.0.1:${address.port}`, vscode.ConfigurationTarget.Global);
      const failed: Container = containerManager.getOrCreateContainer(editor);
      await assert.rejects(failed.getBrowserUrl(), (error: NodeJS.ErrnoException) => error.code === "EADDRINUSE");
      await new Promise<void>((resolve, reject) => blocker.close((error) => (error ? reject(error) : resolve())));
      blockerOpen = false;
      replacement = containerManager.getOrCreateContainer(editor);
      assert.ok(replacement);
      assert.notStrictEqual(replacement, failed);
      const localUrl = await replacement.getBrowserUrl();
      assert.match(localUrl, /^http:\/\/127\.0\.0\.1:\d+\/#\//);
      assert.notStrictEqual(new URL(localUrl).port, String(address.port));
      assert.strictEqual((await fetch(`http://127.0.0.1:${address.port}`)).status, 200);
    } finally {
      replacement?.onDidCloseTextDocument(document);
      if (blockerOpen) {
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
      }
      await config.update("listen", previous, vscode.ConfigurationTarget.Global);
    }
  });

  test("does not report a startup failure after a container is disposed", async () => {
    const config = vscode.workspace.getConfiguration("asciiDocPresentation.remoteControl");
    const previous = config.inspect<string>("listen")?.globalValue;
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Cancel\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const messages: string[] = [];
    let disposeCount = 0;
    try {
      await config.update("listen", "localhost:0", vscode.ConfigurationTarget.Global);
      const container = new Container(
        containerManager["context"],
        editor,
        (message) => messages.push(message),
        () => disposeCount++,
      );
      const ready = assert.rejects(container.getBrowserUrl(), /remoteControl\.listen/);
      container.onDidCloseTextDocument(document);
      container.onDidCloseTextDocument(document);
      await ready;
      assert.strictEqual(disposeCount, 1);
      assert.ok(!messages.some((message) => message.includes("Failed to start")));
    } finally {
      await config.update("listen", previous, vscode.ConfigurationTarget.Global);
    }
  });

  test("refreshes the webview after a slide edit even when the preview URL is unchanged", async () => {
    const document = await vscode.workspace.openTextDocument({
      language: "asciidoc",
      content: "= Presentation\n\n== Slide\n\nBefore\n",
    });
    const editor = await vscode.window.showTextDocument(document);
    const container: Container = containerManager.getOrCreateContainer(editor);
    const panel = vscode.window.createWebviewPanel("refresh-test", "Refresh test", vscode.ViewColumn.Beside, {});
    try {
      await container.getBrowserUrl();
      container.setWebviewPanel(panel);
      await container["refreshWebview"]();
      const originalHtml = panel.webview.html;
      assert.match(originalHtml, /<iframe/);

      const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(panel.webview), "html");
      assert.ok(descriptor?.get && descriptor.set);
      const writes: string[] = [];
      Object.defineProperty(panel.webview, "html", {
        configurable: true,
        get: () => descriptor.get?.call(panel.webview),
        set: (value: string) => {
          writes.push(value);
          descriptor.set?.call(panel.webview, value);
        },
      });
      assert.ok(await editor.edit((edit) => edit.insert(new vscode.Position(4, 0), "Updated\n")));
      container.onDidSaveTextDocument(document);
      await container["refreshWebview"]();

      assert.deepStrictEqual(writes.slice(0, 2), [
        "",
        originalHtml,
      ]);
      const preview = await (await fetch(await container.getBrowserUrl())).text();
      assert.match(preview, /Updated/);
    } finally {
      container.onDidCloseTextDocument(document);
    }
  });
});
