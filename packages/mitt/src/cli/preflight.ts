import type { Project } from "../client/project.js";

/*
 * What a session needs before it is worth making one, as the daemon says of
 * the project: on another computer, the config there is what counts.
 */

/** The model a session in this project uses; fails when none can be used. */
export function requireModel({ summary: { model, modelProblem } }: Pick<Project, "summary">): string {
  if (model) return model;
  throw new Error(modelProblem ?? "Mitt has no model.");
}

/** The models that review for auto mode; fails when they can't be used. */
export function requireReviewer({ summary: { reviewer, reviewerProblem } }: Pick<Project, "summary">): string {
  if (reviewer) return reviewer;
  throw new Error(reviewerProblem ?? "Auto mode has no reviewer.");
}
