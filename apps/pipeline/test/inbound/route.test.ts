import { describe, expect, it } from "@effect/vitest";
import { route } from "../../src/inbound/route.ts";

describe("route", () => {
  it("/api とその下は運用 API", () => {
    expect(route("/api", "GET")).toEqual({ _tag: "Api" });
    expect(route("/api/x", "POST")).toEqual({ _tag: "Api" });
    expect(route("https://w.example.com/api/openapi.json?x=1", "GET")).toEqual({ _tag: "Api" });
  });

  it("大文字や二重スラッシュ、似た接頭辞は運用 API にしない", () => {
    expect(route("/API", "GET")).toEqual({ _tag: "NotFound" });
    expect(route("//api/x", "GET")).toEqual({ _tag: "NotFound" });
    expect(route("https://w.example.com//api/x", "GET")).toEqual({ _tag: "NotFound" });
    expect(route("/apix", "GET")).toEqual({ _tag: "NotFound" });
  });

  it("/jobs/callback は POST だけ受け付け、ほかは Allow: POST で 405", () => {
    expect(route("/jobs/callback", "POST")).toEqual({ _tag: "JobCallback" });
    expect(route("/jobs/callback", "GET")).toEqual({ _tag: "MethodNotAllowed", allow: "POST" });
    expect(route("/jobs/callback/", "POST")).toEqual({ _tag: "NotFound" });
  });

  it("それ以外は 404", () => {
    expect(route("/", "GET")).toEqual({ _tag: "NotFound" });
    expect(route("/jobs", "POST")).toEqual({ _tag: "NotFound" });
  });
});
