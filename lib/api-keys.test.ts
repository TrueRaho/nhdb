import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

vi.mock("server-only", () => ({}));
const { findUnique, upsert, deleteMany } = vi.hoisted(() => ({
  findUnique: vi.fn<(args: unknown) => Promise<unknown>>(async () => null),
  upsert: vi.fn<(args: { create: { keyEnc: string }; update: { keyEnc: string } }) => Promise<unknown>>(async () => ({})),
  deleteMany: vi.fn<(args: unknown) => Promise<{ count: number }>>(async () => ({ count: 0 })),
}));
vi.mock("./db", () => ({ prisma: { apiKey: { findUnique, upsert, deleteMany } } }));

import { open, seal } from "./secret-box";
import { ApiKeyError, hasApiKey, readApiKey, saveApiKey } from "./api-keys";

const USER = "alice";
const KEY = { userId_source: { userId: USER, source: "nhentai" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SCRAPER_CRED_KEY", randomBytes(32).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("saveApiKey", () => {
  it("stores the key encrypted, never as typed, under the caller and nhentai", async () => {
    expect(await saveApiKey(USER, "  nh-key-0001  ")).toBe(true);
    const args = upsert.mock.calls[0][0] as unknown as { where: unknown; create: { userId: string; source: string; keyEnc: string } };
    expect(args.where).toEqual(KEY);
    expect(args.create).toMatchObject({ userId: USER, source: "nhentai" });
    expect(args.create.keyEnc).not.toContain("nh-key-0001");
    expect(open(args.create.keyEnc)).toBe("nh-key-0001");
  });

  it("removes the key on an empty string", async () => {
    expect(await saveApiKey(USER, "")).toBe(false);
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: USER, source: "nhentai" } });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses text that cannot be a key, before anything is written", async () => {
    await expect(saveApiKey(USER, "two words")).rejects.toThrow(ApiKeyError);
    await expect(saveApiKey(USER, "   ")).rejects.toThrow(ApiKeyError);
    expect(upsert).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it("says why when secret storage is not configured", async () => {
    vi.stubEnv("SCRAPER_CRED_KEY", "");
    await expect(saveApiKey(USER, "nh-key-0001")).rejects.toThrow(/SCRAPER_CRED_KEY/);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe("reading the key back", () => {
  it("reports only whether one is saved", async () => {
    findUnique.mockResolvedValueOnce({ userId: USER });
    expect(await hasApiKey(USER)).toBe(true);
    expect(findUnique).toHaveBeenCalledWith({ where: KEY, select: { userId: true } });
    expect(await hasApiKey(USER)).toBe(false);
  });

  it("decrypts it for the scrape route", async () => {
    findUnique.mockResolvedValueOnce({ keyEnc: seal("nh-key-0001") });
    expect(await readApiKey(USER)).toBe("nh-key-0001");
    expect(await readApiKey(USER)).toBeNull();
  });

  it("scrapes without a key that will not decrypt, rather than failing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    findUnique.mockResolvedValueOnce({ keyEnc: seal("nh-key-0001") });
    vi.stubEnv("SCRAPER_CRED_KEY", randomBytes(32).toString("base64"));
    expect(await readApiKey(USER)).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    expect(String(error.mock.calls[0][0])).not.toContain("nh-key-0001");
    error.mockRestore();
  });
});
