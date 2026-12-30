"use client";

import { createTerminalView, type TerminalParts } from "glove-react/terminals";
import { isEmoji, type TabView, type TerminalWords } from "glove-terminals/client";
import { Markdown } from "../chat/Markdown";
import { Icon } from "../ui/Icon";
import { Picture } from "../ui/Picture";

/*
 * What Mitt's own cards, buttons and icons make of a terminal: something the
 * agent describes for the person to look at, choose from or fill in. Glove
 * reads it, keeps it as it is now and sends the answer; what isn't here are
 * its plain elements, which app/styles/terminals.css dresses.
 */

/** It stands in the conversation, not behind a link somebody sent. */
const WORDS: Partial<TerminalWords> = { nothing_more: "This isn't there any more." };

/** Beside another option its button is one of several, and alone it is the one to press. */
const isAlone = ({ buttons }: TabView, tabs: number): boolean => tabs === 1 && buttons.filter(({ quiet }) => !quiet).length === 1;

const Button: TerminalParts["Button"] = ({ button, tab, terminal, item }) => {
  const { label, style, quiet, icon, disabled, busy, press } = button;
  const look = quiet ? "quiet" : style ?? (!item && isAlone(tab, terminal.tabs.length) ? "primary" : "");
  return (
    <button type="button" className={`button ${item ? "small" : ""} ${look}`} disabled={disabled} aria-busy={busy} onClick={press}>
      {icon && isEmoji(icon) ? <span aria-hidden>{icon}</span> : null}
      {label}
    </button>
  );
};

const Card: TerminalParts["Card"] = ({ terminal, children }) => {
  const { title, prompt, state, layout, lang, busy } = terminal;
  return (
    <section className="opened" data-state={state} data-layout={layout} lang={lang} aria-label={title} aria-busy={busy}>
      {title || prompt ? (
        <header className="opened-head">
          {title ? <h2 dir="auto">{title}</h2> : null}
          {prompt ? <p dir="auto">{prompt}</p> : null}
        </header>
      ) : null}
      <div className="opened-tabs">{children}</div>
    </section>
  );
};

const Loading: TerminalParts["Loading"] = ({ terminal }) => (
  <section className="opened" data-state="loading" role="status">
    <span className="aside">{terminal.words.loading}</span>
    <i aria-hidden />
    <i aria-hidden />
  </section>
);

const Answer: TerminalParts["Answer"] = ({ answer: { label, by, given, action } }) => (
  <div className="opened-answer" role="status">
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

/** Whole, never cut to fit: what matters on a graph may be at its edge. */
const Images: TerminalParts["Images"] = ({ images }) => (
  <div className="opened-pictures" data-many={images.length > 1 ? "" : undefined}>
    {images.map(({ url, alt }) => (
      <Picture key={url} src={url} alt={alt || "Picture"} />
    ))}
  </div>
);

/** The component that draws any terminal, read and answered with `terminals`. */
export const terminalView = (terminals: typeof fetch) => createTerminalView({ Button, Card, Loading, Answer, Content, Images }, { fetch: terminals, words: WORDS });
