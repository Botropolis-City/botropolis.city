import { expect, test } from "@playwright/test";

test.describe("when the page is served", () => {
  test("its CSP should allow video from the media host", async ({ request }) => {
    const res = await request.get("/");
    expect(res.headers()["content-security-policy"]).toMatch(/media-src[^;]*https:\/\/media\.botropolis\.city/);
  });

  test("its CSP should allow connections only to the site and PostHog's US ingestion host", async ({ request }) => {
    const res = await request.get("/");
    const csp = res.headers()["content-security-policy"] ?? "";
    expect(csp.split(";").map((d) => d.trim()).filter((d) => d.startsWith("connect-src"))).toEqual([
      "connect-src 'self' https://us.i.posthog.com",
    ]);
  });
});
