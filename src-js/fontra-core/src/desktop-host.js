import { applyDesktopSettingsPatch } from "./desktop-settings.js";
import { wireDesktopClose } from "./desktop-close.js";

// Transport to the Fontra Pak desktop host, which injects window.fontraDesktopExpected before page scripts. In a browser getDesktopHost() returns null.

export const PROTOCOL_VERSION = 1;
export const REQUEST_TIMEOUT = 10000;
const HELLO_TIMEOUT = 10000;
const MAX_REQUEST_ID_LENGTH = 64;

export class DesktopHostError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = "DesktopHostError";
    this.code = code;
  }
}

function isEnvelope(message) {
  return (
    message !== null &&
    typeof message === "object" &&
    !Array.isArray(message) &&
    typeof message.pageId === "string" &&
    Number.isInteger(message.generation) &&
    typeof message.requestId === "string" &&
    message.requestId.length > 0 &&
    message.requestId.length <= MAX_REQUEST_ID_LENGTH &&
    typeof message.type === "string" &&
    message.payload !== null &&
    typeof message.payload === "object" &&
    !Array.isArray(message.payload)
  );
}

export function createDesktopHost({
  pageId,
  generation,
  send,
  timeout = REQUEST_TIMEOUT,
  hostRequestTypes = [],
  hostNotificationTypes = [],
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const requestTypes = new Set(hostRequestTypes);
  const notificationTypes = new Set(hostNotificationTypes);
  const pending = new Map();
  const handlers = new Map();
  let counter = 0;
  let disposed = false;

  function envelope(requestId, type, payload) {
    return { version: PROTOCOL_VERSION, pageId, generation, requestId, type, payload };
  }

  function request(type, payload = {}) {
    if (disposed) {
      return Promise.reject(new DesktopHostError("page-disposed"));
    }
    const requestId = `p${++counter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimer(() => {
        if (pending.delete(requestId)) {
          reject(new DesktopHostError("operation-failed", `${type} timed out`));
        }
      }, timeout);
      pending.set(requestId, { resolve, reject, timer });
      try {
        send(envelope(requestId, type, payload));
      } catch (error) {
        pending.delete(requestId);
        clearTimer(timer);
        reject(error);
      }
    });
  }

  function notify(type, payload = {}) {
    if (!disposed) {
      send(envelope(`n${++counter}`, type, payload));
    }
  }

  function on(type, handler) {
    handlers.set(type, handler);
    return () => {
      if (handlers.get(type) === handler) {
        handlers.delete(type);
      }
    };
  }

  function settle(message) {
    const entry = pending.get(message.requestId);
    if (!entry) {
      return false;
    }
    pending.delete(message.requestId);
    clearTimer(entry.timer);
    const { ok, result, error } = message.payload;
    if (ok === true) {
      entry.resolve(result ?? {});
    } else {
      entry.reject(
        new DesktopHostError(
          error?.code ?? "operation-failed",
          error?.message ?? error?.code
        )
      );
    }
    return true;
  }

  async function answer(message) {
    const { requestId, type, payload } = message;
    let reply;
    try {
      const handler = handlers.get(type);
      if (!handler) {
        throw new DesktopHostError("operation-failed", `no handler for ${type}`);
      }
      reply = { ok: true, result: (await handler(payload, message)) ?? {} };
    } catch (error) {
      reply = {
        ok: false,
        error: { code: error.code ?? "operation-failed", message: error.message },
      };
    }
    if (!disposed) {
      send(envelope(requestId, "response", reply));
    }
  }

  function receive(message) {
    if (
      disposed ||
      !isEnvelope(message) ||
      message.version !== PROTOCOL_VERSION ||
      message.pageId !== pageId ||
      message.generation !== generation
    ) {
      return false;
    }
    if (message.type === "response") {
      return settle(message);
    }
    if (requestTypes.has(message.type)) {
      answer(message);
      return true;
    }
    if (notificationTypes.has(message.type)) {
      handlers.get(message.type)?.(message.payload, message);
      return true;
    }
    return false;
  }

  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const { reject, timer } of pending.values()) {
      clearTimer(timer);
      reject(new DesktopHostError("page-disposed"));
    }
    pending.clear();
    handlers.clear();
  }

  return {
    pageId,
    generation,
    capabilities: [],
    receive,
    request,
    notify,
    on,
    dispose,
  };
}

export async function connectDesktopHost(
  { pageId, transport },
  { timeout = HELLO_TIMEOUT, ...hostOptions } = {}
) {
  await transport.ready;
  return await new Promise((resolve, reject) => {
    let host = null;
    const fail = (error) => {
      clearTimeout(timer);
      unlisten();
      reject(error);
    };
    const timer = setTimeout(
      () => fail(new DesktopHostError("operation-failed", "no hostHello")),
      timeout
    );
    const unlisten = transport.addListener((message) => {
      if (host) {
        host.receive(message);
        return;
      }
      if (
        !isEnvelope(message) ||
        message.type !== "hostHello" ||
        message.pageId !== pageId
      ) {
        return;
      }
      if (message.version !== PROTOCOL_VERSION) {
        fail(new DesktopHostError("unsupported-version"));
        return;
      }
      clearTimeout(timer);
      host = createDesktopHost({
        pageId,
        generation: message.generation,
        send: (envelope) => transport.post(envelope),
        ...hostOptions,
      });
      const { capabilities, reservedShortcuts, settings } = message.payload;
      host.capabilities = Array.isArray(capabilities) ? capabilities : [];
      host.reservedShortcuts = Array.isArray(reservedShortcuts)
        ? reservedShortcuts
        : [];
      // Hydrates durable preferences before any storage-reading module is imported.
      host.settingsSnapshot =
        settings !== null && typeof settings === "object" ? settings : {};
      const dispose = host.dispose;
      host.dispose = () => {
        unlisten();
        dispose();
      };
      resolve(host);
    });
    try {
      transport.post({
        version: PROTOCOL_VERSION,
        pageId,
        generation: 0,
        requestId: "hello",
        type: "clientHello",
        payload: {},
      });
    } catch (error) {
      fail(error);
    }
  });
}

export async function startDesktopView({ create, host, kind, projectIdentifier }) {
  let controller, error;
  try {
    controller = await create();
    error = controller.startupError;
  } catch (e) {
    error = e;
  }
  await host
    ?.request("pageReady", {
      ok: !error,
      kind,
      projectIdentifier: projectIdentifier ?? null,
      error: error ? (error.message ?? String(error)) : null,
    })
    .catch((e) => console.log("pageReady report failed", e));
  if (host?.on) {
    wireDesktopClose(host, controller?.desktopCloseSession);
  }
  host?.refreshMenus?.();
  if (!controller) {
    throw error;
  }
  return controller;
}

const hostPromises = new WeakMap();

export function getDesktopHost(win = globalThis.window) {
  const expected = win?.fontraDesktopExpected;
  if (!expected) {
    return Promise.resolve(null);
  }
  let promise = hostPromises.get(win);
  if (!promise) {
    promise = connectDesktopHost(expected, {
      hostRequestTypes: ["invokeCommand", "prepareClose"],
      hostNotificationTypes: [
        "refreshMenu",
        "settingsPatch",
        "resumeClose",
        "commitClose",
        "showView",
      ],
    }).then((host) => {
      host.on("settingsPatch", (payload) => applyDesktopSettingsPatch(payload.changes));
      wireDesktopClose(host, undefined); // until the view's controller exists
      win.fontraDesktopHost = host;
      win.addEventListener?.("pagehide", () => host.dispose(), { once: true });
      return host;
    });
    hostPromises.set(win, promise);
  }
  return promise;
}
