import * as Domain from "@alchemy.run/domain";

/** 台本のレビュー待ちではない。 */
export class NotAwaitingReview extends Domain.Rejection("NotAwaitingReview") {}
