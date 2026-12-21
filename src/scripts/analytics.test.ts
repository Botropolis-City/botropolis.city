import { describe, expect, it, vi } from "vitest";
import type { CaptureResult } from "posthog-js";
import { POSTHOG_HOST, posthogOptions, scrubEvent, startAnalytics } from "./analytics.ts";

const ORIGIN = "https://botropolis.city";
const SECRET = "Zq9xR2mKp7LwT4vYb8NcF3hJd6GsA1eU5oIkWl0nQy";

function pageview(path: string, extra: Record<string, unknown> = {}): CaptureResult {
  const url = new URL(path, ORIGIN);
  return {
    uuid: "019b3d2c-1e0f-7a8b-9c7d-6e5f4a3b2c1d",
    event: "$pageview",
    properties: {
      $current_url: url.toString(),
      $host: url.host,
      $pathname: url.pathname,
      $referrer: `https://mail.example.com/inbox/${SECRET}?u=someone@example.com`,
      $referring_domain: "mail.example.com",
      title: "Not found: Botropolis",
      $title: "Not found: Botropolis",
      $el_text: "Back to the city.",
      $elements_chain: 'a:text="Back to the city."',
      $raw_user_agent: "Mozilla/5.0 someone@example.com",
      ...extra,
    },
    $set_once: {
      $initial_current_url: url.toString(),
      $initial_pathname: url.pathname,
      $initial_referrer: `${ORIGIN}/${SECRET}?u=someone@example.com`,
    },
  };
}

const URL_KEY = /url|referrer|pathname|href/i;
const CONTENT_KEY = /title|^\$el_text$|^\$elements(_chain)?$/i;

function collect(event: CaptureResult, pick: (key: string, value: unknown) => string | null): string[] {
  const found: string[] = [];
  const walk = (node: unknown, key = ""): void => {
    const hit = pick(key, node);
    if (hit !== null) found.push(hit);
    if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, k);
  };
  walk(event);
  return found;
}

const urlValues = (e: CaptureResult) => collect(e, (k, v) => (typeof v === "string" && URL_KEY.test(k) ? v : null));
const contentKeys = (e: CaptureResult) => collect(e, (k) => (CONTENT_KEY.test(k) ? k : null));
const allStrings = (e: CaptureResult) => collect(e, (_, v) => (typeof v === "string" ? v : null));

describe("scrubEvent", () => {
  describe("when the event is a pageview of a marked page", () => {
    const visits: [string, "/" | "/404", string][] = [
      ["the home page", "/", "/?ref=x#frag"],
      ["the 404 page at an unknown path", "/404", `/reset/${SECRET}/someone@example.com?token=${SECRET}#frag`],
      ["the 404 page under the module path", "/404", "/botropolis/not/a/package"],
    ];

    for (const [name, page, path] of visits) {
      describe(`and it is ${name}`, () => {
        const scrubbed = scrubEvent(pageview(path), page);

        it("should keep the event", () => {
          expect(scrubbed).not.toBeNull();
        });

        it("should report the page's own template as the pathname", () => {
          expect(scrubbed?.properties.$pathname).toBe(page);
        });

        it("should report the current url as the origin and the page's template only", () => {
          expect(scrubbed?.properties.$current_url).toBe(`${ORIGIN}${page}`);
        });

        it("should report the initial url as the origin and the page's template only", () => {
          expect(scrubbed?.$set_once?.$initial_current_url).toBe(`${ORIGIN}${page}`);
        });

        it("should leave no query string or fragment in any url property", () => {
          expect(urlValues(scrubbed!).filter((v) => /[?#]/.test(v))).toEqual([]);
        });

        it("should carry no page title or element text", () => {
          expect(contentKeys(scrubbed!)).toEqual([]);
        });

        it("should leave no email address anywhere", () => {
          expect(allStrings(scrubbed!).filter((v) => v.includes("@"))).toEqual([]);
        });

        it("should leave no token-shaped segment in any url property", () => {
          expect(urlValues(scrubbed!).filter((v) => /[A-Za-z0-9_-]{24,}/.test(v))).toEqual([]);
        });

        it("should reduce an external referrer to its origin", () => {
          expect(scrubbed?.properties.$referrer).toBe("https://mail.example.com");
        });

        it("should reduce a same-site referrer to the origin", () => {
          expect(scrubbed?.$set_once?.$initial_referrer).toBe(ORIGIN);
        });
      });
    }
  });

  describe("when a relative url reaches a property other than the pathname", () => {
    const scrubbed = scrubEvent(pageview("/", { $referrer: `/${SECRET}` }), "/");

    it("should empty it", () => {
      expect(scrubbed?.properties.$referrer).toBe("");
    });
  });

  describe("when the page carries no template or an unknown one", () => {
    for (const page of [undefined, "", "/botropolis", "/botropolis/cmd/botropolis", "/anything"]) {
      describe(`and it is ${JSON.stringify(page)}`, () => {
        it("should drop the event", () => {
          expect(scrubEvent(pageview("/"), page)).toBeNull();
        });
      });
    }
  });

  describe("when the event is anything but a pageview", () => {
    for (const name of ["$autocapture", "$pageleave", "$exception", "$rageclick", "$web_vitals", "custom"]) {
      describe(`and it is ${name} on a marked page`, () => {
        it("should drop the event", () => {
          expect(scrubEvent({ ...pageview("/"), event: name }, "/")).toBeNull();
        });
      });
    }
  });

  describe("when a kept event carries a timestamp", () => {
    const timestamp = new Date("2026-12-21T07:00:00.000Z");
    const scrubbed = scrubEvent({ ...pageview("/"), timestamp }, "/");

    it("should keep the same timestamp", () => {
      expect(scrubbed?.timestamp).toEqual(timestamp);
    });
  });

  describe("when a kept event carries a non-plain object", () => {
    class Holder {
      constructor(readonly owner: string) {}
    }
    const scrubbed = scrubEvent(
      pageview("/", { holder: new Holder("someone@example.com"), holders: [new Holder("someone@example.com")] }),
      "/",
    );

    it("should not carry it as a property", () => {
      expect(scrubbed?.properties).not.toHaveProperty("holder");
    });

    it("should not carry it in an array", () => {
      expect(scrubbed?.properties.holders).toEqual([null]);
    });
  });

  describe("when the event is not a plain object", () => {
    it("should drop the event", () => {
      const event = Object.assign(Object.create(null), pageview("/")) as CaptureResult;
      expect(scrubEvent(event, "/")).toBeNull();
    });
  });

  describe("when the event is null", () => {
    it("should stay null", () => {
      expect(scrubEvent(null, "/")).toBeNull();
    });
  });
});

describe("posthogOptions", () => {
  const options = posthogOptions("/404");

  const expected: [string, unknown][] = [
    ["api_host", POSTHOG_HOST],
    ["cookieless_mode", "always"],
    ["person_profiles", "identified_only"],
    ["persistence", "memory"],
    ["autocapture", false],
    ["capture_pageview", true],
    ["capture_pageleave", false],
    ["capture_dead_clicks", false],
    ["capture_exceptions", false],
    ["capture_heatmaps", false],
    ["rageclick", false],
    ["disable_session_recording", true],
    ["disable_surveys", true],
    ["disable_web_experiments", true],
    ["advanced_disable_flags", true],
    ["disable_external_dependency_loading", true],
    ["save_referrer", false],
    ["save_campaign_params", false],
    ["mask_personal_data_properties", true],
  ];

  for (const [key, value] of expected) {
    describe(`when ${key} is read`, () => {
      it(`should be ${JSON.stringify(value)}`, () => {
        expect(options[key as keyof typeof options]).toBe(value);
      });
    });
  }

  describe("when the host is read", () => {
    it("should be PostHog's US ingestion host", () => {
      expect(POSTHOG_HOST).toBe("https://us.i.posthog.com");
    });
  });

  describe("when an event passes before_send", () => {
    it("should be scrubbed against the page's template", () => {
      const before = options.before_send as (e: CaptureResult | null) => CaptureResult | null;
      expect(before(pageview(`/x/${SECRET}`))?.properties.$pathname).toBe("/404");
    });
  });
});

describe("startAnalytics", () => {
  const cases: [string, string, string | undefined, number][] = [
    ["a key and a marked page", "phc_example", "/", 1],
    ["no key", "", "/", 0],
    ["a page with no template", "phc_example", undefined, 0],
    ["a page with an unknown template", "phc_example", "/botropolis", 0],
  ];

  for (const [name, key, page, calls] of cases) {
    describe(`when it starts with ${name}`, () => {
      it(`should start PostHog ${calls} time(s)`, () => {
        const client = { init: vi.fn() };
        startAnalytics(client, key, page);
        expect(client.init).toHaveBeenCalledTimes(calls);
      });
    });
  }
});
