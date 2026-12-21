import { expect, test } from "@playwright/test";

test.describe("when the site is built without a PostHog key", () => {
  test.skip(!!process.env.BASE_URL, "the live site is built with the key");

  for (const path of ["/", "/no-such-plot"]) {
    test(`and ${path} is loaded, it should send nothing to PostHog`, async ({ page }) => {
      const sent: string[] = [];
      page.on("request", (req) => {
        if (/posthog/i.test(new URL(req.url()).host)) sent.push(req.url());
      });
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(sent).toEqual([]);
    });
  }
});
