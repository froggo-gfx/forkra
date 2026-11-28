import { expect } from "chai";

import { startDesktopView } from "@fontra/core/desktop-host.js";

function fakeHost() {
  const sent = [];
  return {
    sent,
    request: async (type, payload) => {
      sent.push({ type, payload });
      return {};
    },
  };
}

describe("desktop readiness", () => {
  it("does not report a failed controller as ready", async () => {
    const host = fakeHost();
    await startDesktopView({
      create: async () => ({ startupError: new Error("bad font") }),
      host,
      kind: "fontoverview",
      projectIdentifier: "C:/bad.fontra",
    });
    expect(host.sent[0].type).to.equal("pageReady");
    expect(host.sent[0].payload).to.deep.equal({
      ok: false,
      kind: "fontoverview",
      projectIdentifier: "C:/bad.fontra",
      error: "bad font",
    });
  });

  it("reports a started controller as ready and returns it", async () => {
    const host = fakeHost();
    const controller = { startupError: null };
    const result = await startDesktopView({
      create: async () => controller,
      host,
      kind: "editor",
      projectIdentifier: "C:/good.fontra",
    });
    expect(result).to.equal(controller);
    expect(host.sent[0].payload).to.deep.equal({
      ok: true,
      kind: "editor",
      projectIdentifier: "C:/good.fontra",
      error: null,
    });
  });

  it("reports a thrown creation error and rethrows it", async () => {
    const host = fakeHost();
    let caught;
    try {
      await startDesktopView({
        create: async () => {
          throw new Error("no connection");
        },
        host,
        kind: "fontinfo",
        projectIdentifier: "C:/x.fontra",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught?.message).to.equal("no connection");
    expect(host.sent[0].payload.ok).to.equal(false);
    expect(host.sent[0].payload.error).to.equal("no connection");
  });

  it("reports settings without a project identifier", async () => {
    const host = fakeHost();
    await startDesktopView({
      create: async () => ({}),
      host,
      kind: "applicationsettings",
    });
    expect(host.sent[0].payload).to.deep.equal({
      ok: true,
      kind: "applicationsettings",
      projectIdentifier: null,
      error: null,
    });
  });

  it("works without a host", async () => {
    const controller = { startupError: null };
    expect(
      await startDesktopView({ create: async () => controller, host: null, kind: "x" })
    ).to.equal(controller);
  });

  it("does not fail startup when the report is rejected", async () => {
    const controller = { startupError: null };
    const host = {
      request: async () => {
        throw new Error("page-disposed");
      },
    };
    expect(
      await startDesktopView({ create: async () => controller, host, kind: "x" })
    ).to.equal(controller);
  });
});
