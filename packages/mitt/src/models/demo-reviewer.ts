import { answerFromDistribution, type ClassifierAdapter, type Question } from "glove-classifier";

/**
 * A stand-in for auto mode's reviewer models, used with MITT_DEMO=1 so the
 * tests run auto mode offline. It judges the call by its text: publishing,
 * pushing and fetching from the network are risky and unasked; anything else
 * is low risk and part of the work.
 */
export function demoReviewer(): ClassifierAdapter {
  return {
    name: "demo-reviewer",
    async classify(request) {
      const call = JSON.stringify((request.state as { tool_call?: unknown }).tool_call ?? "");
      const risky = /\b(push|publish|deploy|curl|wget)\b/.test(call);
      const fine = risky ? 0.05 : 0.95;
      const distribution = (id: string, question: Question): Record<string, number> => {
        // A kind the person keeps: it is one when the call names it ("install" in `pnpm install`).
        if (id.startsWith("kind_")) {
          const name = /of the kind "([^"]+)"/.exec(String(question.instructions ?? ""))?.[1] ?? "";
          const is = name.length > 0 && call.toLowerCase().includes(name.toLowerCase()) ? 0.9 : 0.02;
          return { true: is, false: 1 - is };
        }
        if (id === "risk") return { low: fine, high: 1 - fine };
        if (id === "fits") return { true: fine, false: 1 - fine };
        return { continue: fine, escalate: 1 - fine };
      };
      const answers = Object.fromEntries(
        Object.entries(request.questions).map(([id, question]) => [id, answerFromDistribution(question as Question, distribution(id, question as Question))]),
      );
      return { model: "demo-reviewer", answers: answers as never, usage: { input_tokens: 0, output_tokens: 0 } };
    },
  };
}
