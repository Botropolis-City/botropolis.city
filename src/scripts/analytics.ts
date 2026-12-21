import type { CaptureResult, PostHogConfig } from "posthog-js";

export const POSTHOG_HOST = "https://us.i.posthog.com";

const PAGES = new Set(["/", "/404"]);
const ALLOWED_EVENTS = new Set(["$pageview"]);
const URL_KEY = /url|referrer|pathname|href/i;
const PAGE_KEY = /^\$(initial_)?(current_url|pathname)$/;
const CONTENT_KEY = /title|^\$el_text$|^\$elements(_chain)?$/i;
const PLACEHOLDER_ORIGIN = "https://placeholder.invalid";
const DROP = Symbol("drop");

export interface AnalyticsClient {
  init(key: string, options: Partial<PostHogConfig>): unknown;
}

function isPlainObject(node: unknown): node is Record<string, unknown> {
  return typeof node === "object" && node !== null && Object.getPrototypeOf(node) === Object.prototype;
}

function parse(value: string): URL | null {
  if (!value.startsWith("/") && !/^https?:\/\//i.test(value)) return null;
  try {
    return new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return null;
  }
}

function scrubUrl(value: string, key: string, page: string): string {
  const url = parse(value);
  if (!url) return "";
  const relative = url.origin === PLACEHOLDER_ORIGIN;
  if (PAGE_KEY.test(key)) return relative ? page : `${url.origin}${page}`;
  return relative ? "" : url.origin;
}

function scrub(node: unknown, key: string, page: string): unknown {
  if (typeof node === "string") {
    if (URL_KEY.test(key)) return scrubUrl(node, key, page);
    return node.includes("@") ? "" : node;
  }
  if (node instanceof Date) return node;
  if (Array.isArray(node)) {
    return node.map((item) => {
      const value = scrub(item, key, page);
      return value === DROP ? null : value;
    });
  }
  if (isPlainObject(node)) {
    return Object.fromEntries(
      Object.entries(node)
        .filter(([k]) => !CONTENT_KEY.test(k))
        .map(([k, v]) => [k, scrub(v, k, page)] as const)
        .filter(([, v]) => v !== DROP),
    );
  }
  if (typeof node === "object" && node !== null) return DROP;
  return node;
}

export function scrubEvent(event: CaptureResult | null, page: string | undefined): CaptureResult | null {
  if (!event || !page || !PAGES.has(page) || !ALLOWED_EVENTS.has(event.event)) return null;
  const out = scrub(event, "", page);
  return out === DROP || !isPlainObject(out) ? null : (out as unknown as CaptureResult);
}

export function posthogOptions(page: string): Partial<PostHogConfig> {
  return {
    api_host: POSTHOG_HOST,
    cookieless_mode: "always",
    person_profiles: "identified_only",
    persistence: "memory",
    autocapture: false,
    capture_pageview: true,
    capture_pageleave: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_heatmaps: false,
    rageclick: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_web_experiments: true,
    advanced_disable_flags: true,
    disable_external_dependency_loading: true,
    save_referrer: false,
    save_campaign_params: false,
    mask_personal_data_properties: true,
    before_send: (event) => scrubEvent(event, page),
  };
}

export function startAnalytics(client: AnalyticsClient, key: string, page: string | undefined): void {
  if (!key || !page || !PAGES.has(page)) return;
  client.init(key, posthogOptions(page));
}
