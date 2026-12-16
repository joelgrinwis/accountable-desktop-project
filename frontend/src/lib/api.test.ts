import { QueryClient, onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, CONNECTION_MESSAGE, api, download, fetchFile, isConnectionLost, onReconnect } from "./api";
import { queryDefaults } from "./queryDefaults";

function reply(status: number, body?: unknown, contentType = "application/json") {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": contentType },
  });
}

async function failure(path = "/deals/1"): Promise<ApiError> {
  try {
    await api(path);
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("Expected the request to fail");
}

function stubFetch(status = 200, body: unknown = {}) {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => reply(status, body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(async () => {
  vi.stubGlobal("fetch", async () => reply(200, {}));
  await api("/meta");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  onlineManager.setOnline(true);
});

describe("api", () => {
  it("returns the reply's JSON", async () => {
    vi.stubGlobal("fetch", async () => reply(200, { name: "Acme" }));
    await expect(api("/organizations/1")).resolves.toEqual({ name: "Acme" });
  });

  it("sends bodies as JSON", async () => {
    const fetchMock = stubFetch();
    await api("/organizations", { method: "POST", body: { name: "Acme" } });
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(init.body).toBe('{"name":"Acme"}');
  });

  it("turns a 422 into messages per field", async () => {
    vi.stubGlobal("fetch", async () => reply(422, { detail: "Check the form.", fields: { name: "Enter a name" } }));
    const error = await failure();
    expect(error.kind).toBe("fields");
    expect(error.fields).toEqual({ name: "Enter a name" });
  });

  it("turns a 404 into a missing record", async () => {
    vi.stubGlobal("fetch", async () => reply(404, { detail: "Deal not found" }));
    expect((await failure()).kind).toBe("missing");
  });

  it("turns no reply into the connection-lost state", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    const error = await failure();
    expect(error.kind).toBe("connection");
    expect(error.message).toBe("Can't reach Accountable. Check that it's still running.");
    expect(isConnectionLost()).toBe(true);
  });

  it("treats the dev server's empty 500 as a lost connection", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500, headers: { "content-type": "text/plain" } }));
    expect((await failure()).kind).toBe("connection");
    expect(isConnectionLost()).toBe(true);
  });

  it("treats the backend's own 500 as a server error", async () => {
    vi.stubGlobal("fetch", async () => reply(500, { detail: "Something went wrong." }));
    expect((await failure()).kind).toBe("server");
    expect(isConnectionLost()).toBe(false);
  });

  it("clears the connection-lost state when a reply arrives", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    await failure();
    vi.stubGlobal("fetch", async () => reply(200, {}));
    await api("/meta");
    expect(isConnectionLost()).toBe(false);
  });

  it("says once when the connection comes back, whichever reply shows it", async () => {
    const back = vi.fn();
    const stop = onReconnect(back);
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    await failure();
    expect(back).not.toHaveBeenCalled();

    vi.stubGlobal("fetch", async () => reply(200, {}));
    await api("/deals");
    await api("/contacts");
    expect(back).toHaveBeenCalledOnce();
    stop();
  });
});

describe("downloading a file", () => {
  function stubFileUrls() {
    const made = vi.fn<(file: Blob) => string>(() => "blob:the-file");
    const released = vi.fn<(address: string) => void>();
    vi.stubGlobal("URL", { ...URL, createObjectURL: made, revokeObjectURL: released });
    return { made, released };
  }

  it("saves the reply under the name given", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response("%PDF-1.7", { status: 200, headers: { "content-type": "application/pdf" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { made, released } = stubFileUrls();
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });
    vi.useFakeTimers({ toFake: ["setTimeout"] });

    try {
      await download("/quotes/3/pdf", "QT-0003.pdf");
      expect(fetchMock.mock.calls).toEqual([["/api/quotes/3/pdf", expect.objectContaining({ method: "GET" })]]);
      expect(fetchMock.mock.calls[0][1].headers).toEqual({});
      expect(await made.mock.calls[0][0].text()).toBe("%PDF-1.7");
      expect(clicked).toEqual([{ href: "blob:the-file", download: "QT-0003.pdf" }]);
      expect(released).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(released).toHaveBeenCalledWith("blob:the-file");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives the same errors as any other request, and saves nothing", async () => {
    stubFetch(404, { detail: "Quote not found" });
    const { made } = stubFileUrls();
    await expect(download("/quotes/3/pdf", "QT-0003.pdf")).rejects.toMatchObject({
      kind: "missing",
      message: "Quote not found",
    });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(download("/quotes/3/pdf", "QT-0003.pdf")).rejects.toMatchObject({ kind: "connection" });
    expect(made).not.toHaveBeenCalled();
  });
});

describe("fetching a file", () => {
  it("gives the file's bytes and type", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response("PNG bytes", { status: 200, headers: { "content-type": "image/png" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const file = await fetchFile("/settings/logo");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/settings/logo");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({});
    expect(await file.text()).toBe("PNG bytes");
    expect(file.type).toBe("image/png");
  });

  it("gives the same errors as any other request", async () => {
    stubFetch(404, { detail: "No logo" });
    await expect(fetchFile("/settings/logo")).rejects.toMatchObject({ kind: "missing", message: "No logo" });
    stubFetch(409, { detail: "A draft has no PDF. Issue it first." });
    await expect(fetchFile("/invoices/1/pdf")).rejects.toMatchObject({
      kind: "server",
      message: "A draft has no PDF. Issue it first.",
    });
  });
});

describe("the connection message", () => {
  it("says to check Accountable is running", () => {
    expect(CONNECTION_MESSAGE).toBe("Can't reach Accountable. Check that it's still running.");
  });
});

describe("after the browser reports offline", () => {
  it("still runs reads", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", async () => reply(200, { ok: true }));
    const client = new QueryClient({ defaultOptions: queryDefaults });
    const data = await client.fetchQuery({ queryKey: ["test"], queryFn: () => api("/meta") });
    expect(data).toEqual({ ok: true });
  });

  it("still runs saves", async () => {
    onlineManager.setOnline(false);
    vi.stubGlobal("fetch", async () => reply(200, { saved: true }));
    const client = new QueryClient({ defaultOptions: queryDefaults });
    const mutation = client.getMutationCache().build(client, {
      mutationFn: () => api("/deals/1", { method: "PATCH", body: {} }),
    });
    await expect(mutation.execute(undefined)).resolves.toEqual({ saved: true });
  });
});
