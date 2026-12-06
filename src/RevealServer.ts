import * as http from "http";
import * as net from "net";

import express = require("express");

import * as ejs from "ejs";
import { NextFunction, Request, Response } from "express";

import favicon = require("serve-favicon");

import * as path from "path";
import slash from "slash";
import { WebSocket, WebSocketServer } from "ws";
import { RevealSlides } from "./RevealSlides";

type SlideChangedMessage = {
  cmd: "slideChanged";
  slide_h: number;
  slide_v: number;
  fragment?: number;
};

export type PresenterHighlightMessage = {
  cmd: "highlight";
  slide_h: number;
  slide_v: number;
  fragment: number;
  x: number;
  y: number;
};

export type PresenterSlideInfo = {
  title: string;
  notes: string;
};

export type PresenterSlide = PresenterSlideInfo & {
  slide_h: number;
  slide_v: number;
};

export type PresenterRoutes = {
  prev: boolean;
  next: boolean;
  up: boolean;
  down: boolean;
};

export type PresenterRevealState = {
  indexh: number;
  indexv: number;
  indexf: number;
  paused: boolean;
};

export type PresenterState = {
  index: number;
  total: number;
  fragment: number;
  revealState: PresenterRevealState;
  routes: PresenterRoutes;
  slide_h: number;
  slide_v: number;
  title: string;
  notes: string;
  next: PresenterSlide | null;
};

export const navigateActions = [
  "next",
  "prev",
  "up",
  "down",
  "left",
  "right",
] as const;
export type NavigateAction = (typeof navigateActions)[number];

const maxTitleLength = 200;
const maxNotesLength = 8000;
const maxHighlightMessageLength = 256;

function parseSlideInfo(value: unknown): PresenterSlideInfo | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const data = value as Record<string, unknown>;
  if (typeof data.title !== "string" || typeof data.notes !== "string") {
    return undefined;
  }
  return {
    title: data.title.slice(0, maxTitleLength),
    notes: data.notes.slice(0, maxNotesLength),
  };
}

function parsePresenterSlide(value: unknown): PresenterSlide | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const data = value as Record<string, unknown>;
  const slideInfo = parseSlideInfo(data);
  if (
    !slideInfo ||
    typeof data.slide_h !== "number" ||
    !Number.isSafeInteger(data.slide_h) ||
    data.slide_h < 0 ||
    typeof data.slide_v !== "number" ||
    !Number.isSafeInteger(data.slide_v) ||
    data.slide_v < 0
  ) {
    return undefined;
  }
  return {
    ...slideInfo,
    slide_h: data.slide_h,
    slide_v: data.slide_v,
  };
}

function parsePresenterRoutes(value: unknown): PresenterRoutes | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const data = value as Record<string, unknown>;
  if (
    typeof data.prev !== "boolean" ||
    typeof data.next !== "boolean" ||
    typeof data.up !== "boolean" ||
    typeof data.down !== "boolean"
  ) {
    return undefined;
  }
  return {
    prev: data.prev,
    next: data.next,
    up: data.up,
    down: data.down,
  };
}

function parsePresenterRevealState(value: unknown): PresenterRevealState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const data = value as Record<string, unknown>;
  if (
    typeof data.indexh !== "number" ||
    !Number.isSafeInteger(data.indexh) ||
    data.indexh < 0 ||
    typeof data.indexv !== "number" ||
    !Number.isSafeInteger(data.indexv) ||
    data.indexv < 0 ||
    typeof data.indexf !== "number" ||
    !Number.isSafeInteger(data.indexf) ||
    data.indexf < -1 ||
    typeof data.paused !== "boolean"
  ) {
    return undefined;
  }
  return {
    indexh: data.indexh,
    indexv: data.indexv,
    indexf: data.indexf,
    paused: data.paused,
  };
}

export function parsePresenterStateMessage(message: string): PresenterState | undefined {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const data = value as Record<string, unknown>;
  const state = data.state as Record<string, unknown> | null | undefined;
  if (data.cmd !== "presenterState" || !state || typeof state !== "object" || Array.isArray(state)) {
    return undefined;
  }
  const current = parsePresenterSlide(state);
  const next = state.next === null ? null : parsePresenterSlide(state.next);
  const routes = parsePresenterRoutes(state.routes);
  const revealState = parsePresenterRevealState(state.revealState);
  const { index, total, fragment } = state;
  if (
    !current ||
    next === undefined ||
    !routes ||
    !revealState ||
    typeof index !== "number" ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    typeof total !== "number" ||
    !Number.isSafeInteger(total) ||
    total < 1 ||
    index >= total ||
    typeof fragment !== "number" ||
    !Number.isSafeInteger(fragment) ||
    fragment < -1
  ) {
    return undefined;
  }
  return {
    index,
    total,
    fragment,
    revealState,
    routes,
    ...current,
    next,
  };
}

export function parseNavigateMessage(message: string): NavigateAction | undefined {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const data = value as Record<string, unknown>;
  return data.cmd === "navigate" && navigateActions.includes(data.action as NavigateAction)
    ? (data.action as NavigateAction)
    : undefined;
}

function parseHelloRole(message: string): "presenter" | "audience" | undefined {
  try {
    const data = JSON.parse(message);
    if (data?.cmd === "hello" && (data.role === "presenter" || data.role === "audience")) {
      return data.role;
    }
  } catch {
    // ignored
  }
  return undefined;
}

function parseListenAddress(value: unknown):
  | {
      host: string;
      port: number;
    }
  | undefined {
  if (value === "") {
    return undefined;
  }
  const invalid = () =>
    new Error("Invalid asciiDocPresentation.remoteControl.listen; expected host:port with a port from 1 to 65535.");
  if (typeof value !== "string") {
    throw invalid();
  }
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(value);
  if (!match || match[0] !== value) {
    throw invalid();
  }
  const host = match[1] ?? match[2];
  const port = Number(match[3]);
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (match[1] !== undefined && (net.isIP(host) !== 6 || host.includes("%")))
  ) {
    throw invalid();
  }
  return {
    host,
    port,
  };
}

export function isAllowedWebSocketOrigin(origin: string | undefined, host: string | undefined) {
  if (!origin || !host) {
    return false;
  }

  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(`http://${host}`);
    return originUrl.protocol === "http:" && originUrl.origin === requestUrl.origin;
  } catch {
    return false;
  }
}

export function parseSlideChangedMessage(message: string): SlideChangedMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return undefined;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const data = value as Record<string, unknown>;
  const slideH = data.slide_h;
  const slideV = data.slide_v;
  const fragment = data.fragment;
  if (
    data.cmd !== "slideChanged" ||
    typeof slideH !== "number" ||
    !Number.isSafeInteger(slideH) ||
    slideH < 0 ||
    typeof slideV !== "number" ||
    !Number.isSafeInteger(slideV) ||
    slideV < 0 ||
    (fragment !== undefined && (typeof fragment !== "number" || !Number.isSafeInteger(fragment) || fragment < -1))
  ) {
    return undefined;
  }

  return {
    cmd: "slideChanged",
    slide_h: slideH,
    slide_v: slideV,
    ...(fragment === undefined
      ? {}
      : {
          fragment,
        }),
  };
}

export function parsePresenterHighlightMessage(message: string): PresenterHighlightMessage | undefined {
  if (message.length > maxHighlightMessageLength) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return undefined;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const data = value as Record<string, unknown>;
  if (
    data.cmd !== "highlight" ||
    typeof data.slide_h !== "number" ||
    !Number.isSafeInteger(data.slide_h) ||
    data.slide_h < 0 ||
    typeof data.slide_v !== "number" ||
    !Number.isSafeInteger(data.slide_v) ||
    data.slide_v < 0 ||
    typeof data.fragment !== "number" ||
    !Number.isSafeInteger(data.fragment) ||
    data.fragment < -1 ||
    typeof data.x !== "number" ||
    !Number.isFinite(data.x) ||
    data.x < 0 ||
    data.x > 1 ||
    typeof data.y !== "number" ||
    !Number.isFinite(data.y) ||
    data.y < 0 ||
    data.y > 1
  ) {
    return undefined;
  }

  return {
    cmd: "highlight",
    slide_h: data.slide_h,
    slide_v: data.slide_v,
    fragment: data.fragment,
    x: data.x,
    y: data.y,
  };
}

export class RevealServer {
  private readonly app: express.Express;
  private readonly ejs: typeof ejs;
  private readonly extensionPath: string;
  private readonly server: http.Server;
  private remoteServer?: http.Server;
  private readonly websocketServer: WebSocketServer;
  private readonly websocketPath: string = "/refresh";
  private readonly _ready: Promise<void>;
  private rejectStartup?: (error: Error) => void;
  private stopped = false;
  private logger: (line: string) => void;
  private revealSlides: RevealSlides;
  private currentSlide?: SlideChangedMessage;
  private presenterState?: PresenterState;
  private audienceClients: WebSocket[] = [];
  private audienceSlidePositions = new Map<WebSocket, SlideChangedMessage>();
  private presenterClients = new Set<WebSocket>();

  constructor(
    extensionPath: string,
    revealSlides: RevealSlides,
    logger: (line: string) => void,
    remoteControlListen: unknown = "",
  ) {
    this.revealSlides = revealSlides;
    this.extensionPath = extensionPath;
    this.logger = logger;
    this.app = express();
    this.ejs = ejs;

    // Set up EJS view engine
    this.app.set("views", path.resolve(this.extensionPath, "views"));
    this.app.engine("ejs", require("ejs").__express);
    this.app.set("view engine", "ejs");
    this.app.set("view cache", false);

    this.app.use(favicon(path.join(this.extensionPath, "media/favicon.png")));

    // Static files
    this.app.use("/libs", express.static(path.join(this.extensionPath, "libs")));

    // WebSocket server
    this.server = http.createServer(this.app);
    this.websocketServer = new WebSocketServer({
      noServer: true,
      maxPayload: 64 * 1024,
    });
    const handleUpgrades = (server: http.Server) => {
      server.on("upgrade", (request, socket, head) => {
        let requestUrl: URL;
        try {
          requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
        } catch {
          socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
          return;
        }

        if (
          requestUrl.pathname !== this.websocketPath ||
          requestUrl.search !== "" ||
          !isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)
        ) {
          socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
          return;
        }

        this.websocketServer.handleUpgrade(request, socket, head, (ws) => {
          this.websocketServer.emit("connection", ws, request);
        });
      });
    };
    handleUpgrades(this.server);

    this.websocketServer.on("connection", (ws) => {
      logger("WebSocket client connected");
      this.audienceClients.push(ws);
      if (this.currentSlide) {
        this.audienceSlidePositions.set(ws, this.currentSlide);
        ws.send(
          JSON.stringify({
            ...this.currentSlide,
            cmd: "syncSlide",
          }),
        );
      }
      ws.on("close", () => {
        logger("WebSocket client disconnected");
        this.audienceClients = this.audienceClients.filter((client) => client !== ws);
        const wasPresenter = this.presenterClients.delete(ws);
        this.audienceSlidePositions.delete(ws);
        if (wasPresenter) {
          this.clearPresenterHighlights();
        }
        if (this.audienceClients.length === 0) {
          this.presenterState = undefined;
          this.broadcastPresenterState();
        }
      });

      ws.on("message", (message) => {
        const text = message.toString();
        const role = parseHelloRole(text);
        if (role === "presenter") {
          this.audienceClients = this.audienceClients.filter((client) => client !== ws);
          this.audienceSlidePositions.delete(ws);
          this.presenterClients.add(ws);
          this.sendPresenterState(ws);
          return;
        }
        if (role === "audience") {
          return;
        }

        if (this.presenterClients.has(ws)) {
          const action = parseNavigateMessage(text);
          const highlight = parsePresenterHighlightMessage(text);
          // Only the newest audience browser executes the command; the others follow through slide sync.
          const target = this.audienceClients[this.audienceClients.length - 1];
          if (action && target?.readyState === WebSocket.OPEN) {
            target.send(
              JSON.stringify({
                cmd: "navigate",
                action,
              }),
            );
          } else if (highlight) {
            const presenterState = this.presenterState;
            const state = presenterState?.revealState;
            if (
              !presenterState ||
              presenterState.slide_h !== highlight.slide_h ||
              presenterState.slide_v !== highlight.slide_v ||
              presenterState.fragment !== highlight.fragment ||
              !state ||
              state.indexh !== highlight.slide_h ||
              state.indexv !== highlight.slide_v ||
              state.indexf !== highlight.fragment
            ) {
              logger("Ignored stale presenter highlight");
              return;
            }
            this.audienceClients.forEach((client) => {
              const position = this.audienceSlidePositions.get(client);
              if (
                client.readyState === WebSocket.OPEN &&
                position?.slide_h === highlight.slide_h &&
                position.slide_v === highlight.slide_v &&
                (position.fragment ?? -1) === highlight.fragment
              ) {
                client.send(text);
              }
            });
          } else if (!action) {
            logger("Ignored invalid presenter message");
          }
          return;
        }

        const presenterState = parsePresenterStateMessage(text);
        if (presenterState) {
          this.presenterState = presenterState;
          this.broadcastPresenterState();
          return;
        }

        const data = parseSlideChangedMessage(text);
        if (!data) {
          logger("Ignored invalid WebSocket message");
          return;
        }

        this.currentSlide = data;
        this.audienceSlidePositions.set(ws, data);
        this.audienceClients.forEach((client) => {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            this.audienceSlidePositions.set(client, data);
            client.send(
              JSON.stringify({
                ...data,
                cmd: "syncSlide",
              }),
            );
          }
        });
      });
    });
    // Routes
    this.app.get(this.websocketPath, (req, res) => {
      res.sendStatus(200); // WebSocket handled separately
    });

    this.app.get("/export-inlined", async (req, res) => {
      res.render("reveal", await this.getExportRenderConfig(true));
    });

    this.app.get("/export", async (req, res) => {
      res.render("reveal", await this.getExportRenderConfig(false));
    });

    const renderPresenter = (_req: Request, res: Response) => {
      res.render("presenter", {
        websocketPath: this.websocketPath,
      });
    };
    const renderSlides = async (_req: Request, res: Response) => {
      res.render("reveal", await this.getRenderConfig());
    };
    this.app.get("/slides", renderSlides);

    this.app.get("/", async (req, res) => {
      if (req.socket.server === this.remoteServer) {
        renderPresenter(req, res);
      } else {
        await renderSlides(req, res);
      }
    });

    // Serve other static files from the document directory
    this.app.use(express.static(this.revealSlides.absoluteDocumentDirectory));
    logger(`asciidoc presentation server static from ${this.revealSlides.absoluteDocumentDirectory}`);

    // Error handling
    this.app.use((err: any, req: Request, res: Response, next: NextFunction) => {
      console.error(err);
      res.status(500).send("Internal Server Error");
    });

    this._ready = new Promise((resolve, reject) => {
      this.rejectStartup = reject;
      const listenAddress = parseListenAddress(remoteControlListen);
      const onStartupError = (error: Error) => {
        this.rejectStartup = undefined;
        reject(error);
        this.shutdown();
      };
      const startLocal = () => {
        if (this.stopped) {
          return;
        }
        this.server.once("error", onStartupError);
        this.server.listen(0, "127.0.0.1", () => {
          if (this.stopped) {
            this.server.close();
            return;
          }
          this.server.off("error", onStartupError);
          this.rejectStartup = undefined;
          logger(`asciidoc presentation server started at ${this.serverUrl}`);
          resolve();
        });
      };
      if (listenAddress) {
        this.remoteServer = http.createServer(this.app);
        handleUpgrades(this.remoteServer);
        this.remoteServer.once("error", onStartupError);
        this.remoteServer.listen(listenAddress.port, listenAddress.host, () => {
          if (this.stopped) {
            this.remoteServer?.close();
            return;
          }
          this.remoteServer?.off("error", onStartupError);
          logger(`Remote listener configured at ${remoteControlListen}. Access is not authenticated.`);
          if (listenAddress.host === "0.0.0.0" || listenAddress.host === "::") {
            logger(`Use a reachable address of this host with port ${listenAddress.port} for remote access.`);
          }
          startLocal();
        });
      } else {
        startLocal();
      }
    });
  }

  private sendPresenterState(ws: WebSocket) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          cmd: "presenterState",
          state: this.presenterState ?? null,
        }),
      );
    }
  }

  private broadcastPresenterState() {
    this.presenterClients.forEach((client) => this.sendPresenterState(client));
  }

  private clearPresenterHighlights() {
    const message = JSON.stringify({
      cmd: "clearHighlight",
    });
    this.audienceClients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  }

  public get ready() {
    return this._ready;
  }

  public async getExportRenderConfig(isInlined: boolean) {
    return {
      slides: await this.revealSlides.getSlidesHtmlForExport(isInlined),
      ...this.revealSlides.configuration,
      documentPath: slash(this.revealSlides.absoluteDocumentDirectory) + "/",
      absolutePath: slash(this.extensionPath) + "/",
      isInlined,
      isPreview: false,
    };
  }

  public async getRenderConfig() {
    return {
      slides: await this.revealSlides.revealJsSlidesHtml,
      ...this.revealSlides.configuration,
      websocketPath: this.websocketPath,
      isPreview: true,
    };
  }

  public syncCurrentSlideInBrowser(slideId: string) {
    this.currentSlide = undefined;
    this.websocketServer.clients.forEach(function each(client) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(
          JSON.stringify({
            cmd: "goto",
            slide: slideId,
          }),
        );
      }
    });
  }

  public get serverUrl() {
    const addr = this.server.address();
    if (!addr) {
      return null;
    }
    if (typeof addr === "string") {
      return addr;
    }
    if (addr.address === "::") {
      return `http://[::1]:${addr.port}`;
    }
    if (addr.address === "0.0.0.0") {
      return `http://127.0.0.1:${addr.port}`;
    }

    if (addr.family === "IPv6") {
      return `http://[${addr.address}]:${addr.port}`;
    }

    return `http://${addr.address}:${addr.port}`;
  }

  public get previewUrl() {
    return `${this.serverUrl}/#/`;
  }

  public get exportUrl() {
    return `${this.serverUrl}/export`;
  }

  public get exportInlinedUrl() {
    return `${this.serverUrl}/export-inlined`;
  }

  public shutdown() {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.rejectStartup?.(new Error("Presentation server shut down before starting."));
    this.rejectStartup = undefined;
    this.logger("asciidoc presentation server shutdown");
    this.websocketServer.clients.forEach((client) => client.terminate());
    this.websocketServer.close();
    this.server.close();
    this.server.closeAllConnections();
    this.remoteServer?.close();
    this.remoteServer?.closeAllConnections();
  }
}
