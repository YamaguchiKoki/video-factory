import * as Domain from "@alchemy.run/domain";
import { ApproveScript } from "../commands/ApproveScript.command.ts";
import {
  ApprovePublish,
  NotAwaitingPublish,
  PublishApproved,
} from "../commands/ApprovePublish.command.ts";
import { BeginPublish, PublishStarted } from "../commands/BeginPublish.command.ts";
import { RunId } from "./Episode.id.ts";
import { EpisodeState, isActive, progressOf } from "./EpisodeState.ts";
import { ExpireJob } from "../commands/ExpireJob.command.ts";
import { ExpireReview } from "../commands/ExpireReview.command.ts";
import { EpisodeFailed, MarkFailed } from "../commands/MarkFailed.command.ts";
import { NotAwaitingReview } from "../rejections/NotAwaitingReview.rejection.ts";
import { RecordJobResult } from "../commands/RecordJobResult.command.ts";
import { EpisodePublished, RecordPublished } from "../commands/RecordPublished.command.ts";
import { RecordStageCompleted, StageCompleted } from "../commands/RecordStageCompleted.command.ts";
import { AlreadyTerminal, NotRequested, RejectEpisode } from "../commands/RejectEpisode.command.ts";
import {
  AlreadyRequested,
  EpisodeRequested,
  RequestEpisode,
} from "../commands/RequestEpisode.command.ts";
import {
  RequestRevision,
  RevisionLimitReached,
  RevisionRequested,
} from "../commands/RequestRevision.command.ts";
import { EpisodeRetried, NotFailed, RetryEpisode } from "../commands/RetryEpisode.command.ts";
import { EpisodeRejected, JobFinished, ScriptApproved } from "../events/SharedEvents.ts";
import { nextStage, STAGES, stagesBefore } from "../values/Stage.ts";
import { StaleRevision } from "../rejections/StaleRevision.rejection.ts";
import { JobStarted, StartJob } from "../commands/StartJob.command.ts";
import {
  PublishApprovalRequested,
  SubmitForPublish,
} from "../commands/SubmitForPublish.command.ts";
import { ScriptSubmittedForReview, SubmitForReview } from "../commands/SubmitForReview.command.ts";

const runningJobMatches = (
  state: EpisodeState,
  cmd: { readonly attempt: number; readonly job: string; readonly jobAttempt: number },
) =>
  state._tag === "InProgress" &&
  state.attempt === cmd.attempt &&
  state.job !== null &&
  state.job.job === cmd.job &&
  state.job.jobAttempt === cmd.jobAttempt;

/**
 * 1本の動画制作。ProduceEpisode Saga の進捗台帳であり、レビュー・ジョブ・公開を
 * めぐる競合（承認とタイムアウト、コールバックと期限切れ）をここで1つに決める。
 */
export class Episode extends Domain.Aggregate("Episode", {
  id: RunId,
  state: EpisodeState,
  initial: { _tag: "New" },
  invariants: {
    RevisionWithinLimit: (s) =>
      s._tag === "New" ||
      s._tag === "Published" ||
      s._tag === "Rejected" ||
      s.revision <= s.settings.review.maxRevisions + 1,
  },
  transitions: {
    PublishedStaysPublished: ({ before, after }) =>
      before._tag !== "Published" || after._tag === "Published",
    RejectedStaysRejected: ({ before, after }) =>
      before._tag !== "Rejected" || after._tag === "Rejected",
    FailedLeavesOnlyByRetryOrReject: ({ before, after, command }) =>
      before._tag !== "Failed" ||
      after._tag === "Failed" ||
      command._tag === "RetryEpisode" ||
      command._tag === "RejectEpisode",
  },
  commands: [
    RequestEpisode,
    RecordStageCompleted,
    SubmitForReview,
    ApproveScript,
    RequestRevision,
    RejectEpisode,
    ExpireReview,
    StartJob,
    RecordJobResult,
    ExpireJob,
    SubmitForPublish,
    ApprovePublish,
    BeginPublish,
    RecordPublished,
    MarkFailed,
    RetryEpisode,
  ],
  keyOf: (command) => command.runId,
  decide: {
    RequestEpisode: (s, cmd) =>
      s._tag !== "New"
        ? new AlreadyRequested()
        : [
            new EpisodeRequested({
              packId: cmd.packId,
              window: cmd.window,
              settings: cmd.settings,
              trigger: cmd.trigger,
            }),
          ],
    RecordStageCompleted: (s, cmd) =>
      s._tag === "InProgress" &&
      s.attempt === cmd.attempt &&
      !s.completed.some((record) => record.stage === cmd.stage)
        ? [new StageCompleted({ attempt: cmd.attempt, stage: cmd.stage, artifacts: cmd.artifacts })]
        : [],
    SubmitForReview: (s, cmd) =>
      s._tag === "InProgress" &&
      s.attempt === cmd.attempt &&
      s.revision === cmd.revision &&
      s.approvedRevision !== cmd.revision
        ? [
            new ScriptSubmittedForReview({
              attempt: s.attempt,
              revision: s.revision,
              candidate: cmd.candidate,
              timeoutMinutes: s.settings.review.timeoutMinutes,
            }),
          ]
        : [],
    ApproveScript: (s, cmd) => {
      if (s._tag !== "AwaitingReview") return new NotAwaitingReview();
      if (s.revision !== cmd.revision) return new StaleRevision({ current: s.revision });
      return [new ScriptApproved({ attempt: s.attempt, revision: s.revision, by: cmd.by })];
    },
    RequestRevision: (s, cmd) => {
      if (s._tag !== "AwaitingReview") return new NotAwaitingReview();
      if (s.revision !== cmd.revision) return new StaleRevision({ current: s.revision });
      if (s.revision > s.settings.review.maxRevisions) {
        return new RevisionLimitReached({ maxRevisions: s.settings.review.maxRevisions });
      }
      return [
        new RevisionRequested({
          attempt: s.attempt,
          revision: s.revision,
          comment: cmd.comment,
          by: cmd.by,
        }),
      ];
    },
    RejectEpisode: (s, cmd) => {
      if (s._tag === "New") return new NotRequested();
      if (s._tag === "Published" || s._tag === "Rejected") return new AlreadyTerminal();
      return [new EpisodeRejected({ attempt: s.attempt, reason: cmd.reason, by: cmd.by })];
    },
    ExpireReview: (s, cmd) => {
      if (s._tag !== "AwaitingReview" || s.attempt !== cmd.attempt || s.revision !== cmd.revision) {
        return [];
      }
      return s.settings.review.onTimeout === "reject"
        ? [new EpisodeRejected({ attempt: s.attempt, reason: "review timed out", by: "timeout" })]
        : [new ScriptApproved({ attempt: s.attempt, revision: s.revision, by: "timeout" })];
    },
    // このサブプロジェクトのジョブは render だけなので、jobAttempt は1系列で数える。
    // 2種類目のジョブを足すときは、ジョブごとに最後の jobAttempt を持つ。
    StartJob: (s, cmd) =>
      s._tag === "InProgress" && s.attempt === cmd.attempt && cmd.jobAttempt > s.lastJobAttempt
        ? [
            new JobStarted({
              attempt: s.attempt,
              job: cmd.job,
              jobAttempt: cmd.jobAttempt,
              deadlineMinutes: s.settings.render.deadlineMinutes,
            }),
          ]
        : [],
    RecordJobResult: (s, cmd) =>
      runningJobMatches(s, cmd)
        ? [
            new JobFinished({
              attempt: cmd.attempt,
              job: cmd.job,
              jobAttempt: cmd.jobAttempt,
              result: cmd.result,
            }),
          ]
        : [],
    ExpireJob: (s, cmd) =>
      runningJobMatches(s, cmd)
        ? [
            new JobFinished({
              attempt: cmd.attempt,
              job: cmd.job,
              jobAttempt: cmd.jobAttempt,
              result: { _tag: "Failed", reason: "deadline exceeded", transient: true },
            }),
          ]
        : [],
    SubmitForPublish: (s, cmd) =>
      s._tag === "InProgress" && s.attempt === cmd.attempt && !s.publishApproved
        ? [new PublishApprovalRequested({ attempt: s.attempt })]
        : [],
    ApprovePublish: (s, cmd) =>
      s._tag !== "AwaitingPublish"
        ? new NotAwaitingPublish()
        : [new PublishApproved({ attempt: s.attempt, by: cmd.by })],
    // 却下と公開の競合をここで決める。再実行されても同じ答えになるよう、状態は変えない。
    BeginPublish: (s, cmd) =>
      s._tag === "InProgress" &&
      s.attempt === cmd.attempt &&
      (!s.settings.publishGate || s.publishApproved)
        ? [new PublishStarted({ attempt: cmd.attempt })]
        : [],
    RecordPublished: (s, cmd) =>
      s._tag === "InProgress" && s.attempt === cmd.attempt
        ? [new EpisodePublished({ attempt: cmd.attempt, videoIds: cmd.videoIds })]
        : [],
    MarkFailed: (s, cmd) =>
      isActive(s) && s.attempt === cmd.attempt
        ? [new EpisodeFailed({ attempt: cmd.attempt, stage: cmd.stage, reason: cmd.reason })]
        : [],
    RetryEpisode: (s, cmd) => {
      if (s._tag !== "Failed") return new NotFailed();
      // 失敗したステージより後からは再開できない（その間のステージが抜けるため）。
      const resumeFrom =
        cmd.fromStage !== null && STAGES.indexOf(cmd.fromStage) < STAGES.indexOf(s.stage)
          ? cmd.fromStage
          : s.stage;
      const reusable = new Set(stagesBefore(resumeFrom));
      return [
        new EpisodeRetried({
          attempt: s.attempt + 1,
          packId: s.packId,
          window: s.window,
          settings: s.settings,
          revision: s.revision,
          resumeFrom,
          completed: s.completed.filter((record) => reusable.has(record.stage)),
        }),
      ];
    },
  },
  evolve: {
    EpisodeRequested: (_, e) => ({
      _tag: "InProgress" as const,
      packId: e.packId,
      window: e.window,
      settings: e.settings,
      attempt: 1,
      revision: 1,
      completed: [],
      job: null,
      approvedRevision: null,
      publishApproved: false,
      lastJobAttempt: 0,
      stage: "collect" as const,
    }),
    StageCompleted: (s, e) =>
      s._tag === "InProgress"
        ? {
            ...s,
            completed: [...s.completed, { stage: e.stage, artifacts: e.artifacts }],
            stage: nextStage(e.stage) ?? e.stage,
          }
        : s,
    ScriptSubmittedForReview: (s, e) =>
      s._tag === "InProgress"
        ? { ...progressOf(s), _tag: "AwaitingReview" as const, candidate: e.candidate }
        : s,
    ScriptApproved: (s) =>
      s._tag === "AwaitingReview"
        ? {
            ...progressOf(s),
            _tag: "InProgress" as const,
            stage: "script" as const,
            approvedRevision: s.revision,
          }
        : s,
    RevisionRequested: (s) =>
      s._tag === "AwaitingReview"
        ? {
            ...progressOf(s),
            _tag: "InProgress" as const,
            stage: "script" as const,
            revision: s.revision + 1,
          }
        : s,
    EpisodeRejected: (_, e) => ({
      _tag: "Rejected" as const,
      attempt: e.attempt,
      reason: e.reason,
      by: e.by,
    }),
    JobStarted: (s, e) =>
      s._tag === "InProgress"
        ? { ...s, job: { job: e.job, jobAttempt: e.jobAttempt }, lastJobAttempt: e.jobAttempt }
        : s,
    JobFinished: (s) => (s._tag === "InProgress" ? { ...s, job: null } : s),
    PublishApprovalRequested: (s) =>
      s._tag === "InProgress" ? { ...progressOf(s), _tag: "AwaitingPublish" as const } : s,
    PublishApproved: (s) =>
      s._tag === "AwaitingPublish"
        ? {
            ...progressOf(s),
            _tag: "InProgress" as const,
            stage: "publish" as const,
            publishApproved: true,
          }
        : s,
    PublishStarted: (s) => s,
    EpisodePublished: (_, e) => ({
      _tag: "Published" as const,
      attempt: e.attempt,
      videoIds: e.videoIds,
    }),
    EpisodeFailed: (s, e) =>
      isActive(s)
        ? { ...progressOf(s), _tag: "Failed" as const, stage: e.stage, reason: e.reason, job: null }
        : s,
    EpisodeRetried: (_, e) => ({
      _tag: "InProgress" as const,
      packId: e.packId,
      window: e.window,
      settings: e.settings,
      attempt: e.attempt,
      revision: e.revision,
      completed: e.completed,
      job: null,
      approvedRevision: null,
      publishApproved: false,
      lastJobAttempt: 0,
      stage: e.resumeFrom,
    }),
  },
}) {}
