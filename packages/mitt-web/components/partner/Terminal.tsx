"use client";

import { createTerminalView, type TerminalParts } from "glove-react/terminals";
import { isEmoji, type TabView, type TerminalWords } from "glove-terminals/client";
import { Markdown } from "../chat/Markdown";
import { Icon, isIcon } from "../ui/Icon";

/*
 * What Mitt's own cards, buttons and icons make of a terminal: something the
 * agent describes for the person to look at, choose from or fill in. Glove
 * reads it, keeps it as it is now and sends the answer; what isn't here are
 * its plain elements, which app/styles/terminals.css dresses.
 */

/** It stands in the conversation, not behind a link somebody sent. */
const WORDS: Partial<TerminalWords> = { nothing_more: "This isn't there any more." };

const Glyph: TerminalParts["Icon"] = ({ name }) => {
  if (isIcon(name)) return <Icon name={name} />;
  return isEmoji(name) ? <span aria-hidden>{name}</span> : null;
};

/** Beside another option its button is one of several, and alone it is the one to press. */
const isAlone = ({ buttons }: TabView, tabs: number): boolean => tabs === 1 && buttons.filter(({ quiet }) => !quiet).length === 1;

const Button: TerminalParts["Button"] = ({ button, tab, terminal, item }) => {
  const { label, style, quiet, icon, disabled, busy, press } = button;
  const look = quiet ? "quiet" : style ?? (!item && isAlone(tab, terminal.tabs.length) ? "primary" : "");
  return (
    <button type="button" className={`button ${item ? "small" : ""} ${look}`} disabled={disabled} aria-busy={busy} onClick={press}>
      {icon ? <Glyph name={icon} /> : null}
      {label}
    </button>
  );
};

const Card: TerminalParts["Card"] = ({ terminal, children }) => {
  const { title, prompt, state, layout, lang, busy } = terminal;
  return (
    <section className="terminal" data-state={state} data-layout={layout} lang={lang} aria-label={title} aria-busy={busy}>
      {title || prompt ? (
        <header className="terminal-head">
          {title ? <h2 dir="auto">{title}</h2> : null}
          {prompt ? <p dir="auto">{prompt}</p> : null}
        </header>
      ) : null}
      <div className="terminal-tabs">{children}</div>
    </section>
  );
};

const Loading: TerminalParts["Loading"] = ({ terminal }) => (
  <section className="terminal" data-state="loading" role="status">
    <span className="aside">{terminal.words.loading}</span>
    <i aria-hidden />
    <i aria-hidden />
  </section>
);

const Answer: TerminalParts["Answer"] = ({ answer: { label, by, given, action } }) => (
  <div className="terminal-answer" role="status">
    <Icon name="check" />
    <div>
      <p>
        <strong dir="auto">{label}</strong> <small suppressHydrationWarning>{by}</small>
      </p>
      {given.length ? (
        <dl>
          {given.map(({ name, value }) => (
            <div key={name}>
              <dt dir="auto">{name}</dt>
              <dd dir="auto">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {action ? <p data-state={action.state}>{action.text}</p> : null}
    </div>
  </div>
);

const Content: TerminalParts["Content"] = ({ content }) => <Markdown text={content} />;

/** The component that draws any terminal, read and answered with `terminals`. */
export const terminalView = (terminals: typeof fetch) => createTerminalView({ Icon: Glyph, Button, Card, Loading, Answer, Content }, { fetch: terminals, words: WORDS });
