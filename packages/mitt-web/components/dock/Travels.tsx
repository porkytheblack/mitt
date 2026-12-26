"use client";

import { Component, createRef, type ReactNode } from "react";
import { travel } from "@/lib/motion";

interface Props {
  /** Names the place it is in: a change sends it over there. */
  readonly at: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Something that is in one place, then in another, and moves over instead of
 * jumping. A class, since only a class sees the page just before it changes.
 */
export class Travels extends Component<Props> {
  private readonly box = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(was: Props): DOMRect | null {
    return was.at !== this.props.at ? this.box.current?.getBoundingClientRect() ?? null : null;
  }

  override componentDidUpdate(_props: Props, _state: unknown, from: DOMRect | null): void {
    if (from && this.box.current) travel(this.box.current, from, { duration: 640 });
  }

  override render(): ReactNode {
    return (
      <div ref={this.box} className={this.props.className} data-at={this.props.at}>
        {this.props.children}
      </div>
    );
  }
}
