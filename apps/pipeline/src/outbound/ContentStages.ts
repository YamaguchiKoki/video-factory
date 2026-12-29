import { ClaudeClientLive } from "@vf/adapters/Claude/ClaudeClientLive";
import { ClaudeWriter } from "@vf/adapters/Claude/ClaudeWriter";
import { ContentNewsroom } from "@vf/adapters/ContentNewsroom";
import { FetchHttp } from "@vf/adapters/FetchHttp";
import * as Layer from "effect/Layer";
import { PackRegistryLive } from "../pipeline/packs.ts";
import { SourcePluginsLive } from "./sourcePlugins.ts";
import { StubChannel, StubStudio } from "./StubStages.ts";

/** 外部へ出す User-Agent。個人を特定できる情報は入れない。 */
const USER_AGENT = "video-factory/0.2";

const Http = FetchHttp({ userAgent: USER_AGENT });

/** Newsroom は本物（サブプロジェクト2）、Studio と Channel は stub のまま。 */
const NewsroomLive = ContentNewsroom.pipe(
  Layer.provide(
    Layer.mergeAll(
      ClaudeWriter.pipe(Layer.provide(Layer.mergeAll(ClaudeClientLive, Http))),
      Http,
      SourcePluginsLive,
      PackRegistryLive,
    ),
  ),
);

export const ContentStages = Layer.mergeAll(NewsroomLive, StubStudio, StubChannel);
