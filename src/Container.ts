import Axios from "axios";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { html as inlineHtml } from "web-resource-inliner";
import { RevealServer } from "./RevealServer";
import { RevealSlides } from "./RevealSlides";

export class Container {
  private revealSlides: RevealSlides;
  private server: RevealServer;
  private webviewPanel?: vscode.WebviewPanel;
  private logger: (line: string) => void;
  private disposables: vscode.Disposable[] = [];
  constructor(context: vscode.ExtensionContext, editor: vscode.TextEditor, logger: (line: string) => void) {
    this.logger = logger;
    this.revealSlides = new RevealSlides(editor);
    const remoteControlEnabled = vscode.workspace
      .getConfiguration("asciiDocPresentation.remoteControl")
      .get<boolean>("enabled", false);
    this.server = new RevealServer(context.extensionPath, this.revealSlides, logger, remoteControlEnabled);
    this.disposables.push(vscode.workspace.onDidSaveTextDocument((e) => this.onDidSaveTextDocument(e)));
    this.disposables.push(vscode.workspace.onDidCloseTextDocument((e) => this.onDidCloseTextDocument(e)));
  }

  public onDidSaveTextDocument(e: vscode.TextDocument) {
    if (e.languageId !== "asciidoc") {
      return;
    }
    this.revealSlides.update();
    this.server.syncCurrentSlideInBrowser(this.revealSlides.currentSlideId);
    this.refreshWebview();
    this.logger("currentSlideId [" + this.revealSlides.currentSlideId + "]");
  }

  public onDidCloseTextDocument(e: vscode.TextDocument) {
    if (e !== this.revealSlides.editor.document) {
      return;
    }

    this.disposables.forEach((d) => d.dispose());
    this.server.shutdown();
    this.logger("container disposed");
  }

  public async exportAsHtml(targetFile: string) {
    await this.server.ready;
    if (this.server.exportUrl) {
      try {
        const resp = await Axios.get(this.server.exportUrl);
        fs.writeFileSync(targetFile, resp.data);
        vscode.window.showInformationMessage(`Exported slides as HTML to file: ${targetFile}`);
        return targetFile;
      } catch (e: any) {
        vscode.window.showErrorMessage(`Error while exporting: ${e.message}`);
      }
    }
  }

  public async exportAsInlinedHtml(targetFile: string) {
    await this.server.ready;
    if (this.server.exportInlinedUrl) {
      try {
        const resp = await Axios.get(this.server.exportInlinedUrl);
        const inlinedHtml = await this.inline(resp.data);
        fs.writeFileSync(targetFile, inlinedHtml);
        vscode.window.showInformationMessage(`Exported slides as inlined HTML to file: ${targetFile}`);
      } catch (e: any) {
        vscode.window.showErrorMessage(`Error while exporting: ${e.message}`);
      }
    }
  }

  private inline(html: string) {
    return new Promise<string>((resolve, reject) => {
      inlineHtml(
        {
          fileContent: html,
          // The inliner strips a leading slash before resolving local paths.
          relativeTo: path.parse(process.cwd()).root,
          images: true,
          svgs: true,
          scripts: true,
        },
        (error, result) => {
          if (error) {
            reject(error);
          }
          resolve(result);
        },
      );
    });
  }

  public hasWebviewPanel() {
    return this.webviewPanel !== undefined;
  }

  public setWebviewPanel(webviewPanel?: vscode.WebviewPanel) {
    this.webviewPanel = webviewPanel;
    if (webviewPanel) {
      webviewPanel.onDidDispose(() => {
        this.setWebviewPanel(undefined);
      });
      this.refreshWebview();
    }
  }

  public async getBrowserUrl() {
    await this.server.ready;
    return `${this.server.previewUrl}${this.revealSlides.currentSlideId}`;
  }

  public get presentationTitle() {
    return this.revealSlides.configuration.title;
  }

  private async refreshWebview() {
    if (this.webviewPanel) {
      const browserUrl = await this.getBrowserUrl();
      this.webviewPanel.webview.html = "";
      this.webviewPanel.webview.html = `
                <style>html, body, iframe { height: 100% }</style>
                <iframe src="${browserUrl}" frameBorder="0" style="width: 100%; height: 100%" />`;
    }
  }
}
