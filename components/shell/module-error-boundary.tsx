"use client";

import React, { Component, type ErrorInfo, type ReactNode } from "react";

type ModuleErrorBoundaryProps = {
  children: ReactNode;
  moduleLabel: string;
  resetKey: string;
};

type ModuleErrorBoundaryState = {
  error: Error | null;
};

export class ModuleErrorBoundary extends Component<
  ModuleErrorBoundaryProps,
  ModuleErrorBoundaryState
> {
  state: ModuleErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ModuleErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`The ${this.props.moduleLabel} module failed to render.`, error, info);
  }

  componentDidUpdate(previousProps: ModuleErrorBoundaryProps): void {
    if (previousProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <section className="module-view" data-module-error={this.props.resetKey}>
        <article className="empty-state" role="alert">
          <strong>{this.props.moduleLabel} could not be displayed.</strong>
          <p>{this.state.error.message || "The module encountered an unexpected error."}</p>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => this.setState({ error: null })}
          >
            Retry module
          </button>
        </article>
      </section>
    );
  }
}
