import { type SourcePlugin, SourcePlugins } from "@vf/domain/Content/ports";
import { pdfIndexPlugin } from "@vf/source-html-pdf-index/pdfIndex";
import { rssPlugin } from "@vf/source-rss/rss";
import * as Layer from "effect/Layer";

/** 使えるソースのプラグイン。新しい kind はここに足す。 */
export const sourcePlugins: ReadonlyArray<SourcePlugin> = [rssPlugin, pdfIndexPlugin];

export const SourcePluginsLive = Layer.succeed(SourcePlugins, sourcePlugins);
