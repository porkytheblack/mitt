/** What people say when they are about to do something. */
const PROMISES = /\b(one (moment|sec(ond)?)|(a|just a) (moment|sec(ond)?)|let me (check|look|find|get|pull|ask)|i['’]?(ll| will) (check|look into|look up|find out|get (that|it|you)|pass|ask|see to|have mitt|take care|set|start)|i['’]?m (on it|passing|checking|looking|having)|passing (that|it|this) on|checking (that|it)|looking (that|it|into|up)|right away|hold on|bear with me|give me a (sec(ond)?|moment|minute))\b/i;

/**
 * An answer that only promises: it said that something is being seen to, and
 * called nothing that does it. Quick models do that now and then, and the
 * person waits for nothing. It is told in English alone, as the words are;
 * in any other language there is what the prompt says of it.
 */
export const promisedOnly = ({ said, called }: { readonly said: string; readonly called: ReadonlyArray<string> }): string | undefined =>
  called.length === 0 && PROMISES.test(said) ? "You said that you are seeing to it, and called no tool, so nobody is. If there is something to do, call the tool for it now and write nothing else. If there isn't, write nothing." : undefined;
