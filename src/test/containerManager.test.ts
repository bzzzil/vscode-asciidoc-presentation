import * as assert from "assert";
import * as net from "net";
import * as vscode from "vscode";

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
      assert.match(await container.getBrowserUrl(), new RegExp(`^http://127\\.0\\.0\\.1:${address.port}/#/`));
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
});
